"""Regional Swiss timetable fallback and matching direct GTFS-RT updates."""

import asyncio
import json
import os
import sqlite3
import zlib
from contextlib import closing
from datetime import date, datetime, timedelta
from functools import lru_cache
from pathlib import Path
from zoneinfo import ZoneInfo

from google.protobuf.message import DecodeError
from google.transit import gtfs_realtime_pb2 as rt

URL = "https://api.opentransportdata.swiss/la/gtfs-rt"
CH = ZoneInfo("Europe/Zurich")

# Swiss timetable stops.txt, parent stations, release 20261210 (WGS84).
HUB_COORDS = {
    "8501075": (6.62760847, 46.50507755),
    "8501118": (6.57893775, 46.53704052),
    "8501120": (6.62909069, 46.51679310),
    "8501181": (6.63033935, 46.52079868),
    "1401730": (6.59478403, 46.40159300),
    "8530749": (6.57851554, 46.53762138),
    "8579239": (6.66154682, 46.54309598),
    "8579254": (6.63367210, 46.51938935),
    "8591818": (6.63057291, 46.52056998),
    "8592050": (6.62965663, 46.51760289),
    "8592086": (6.62663829, 46.50747032),
}


@lru_cache(maxsize=16)
def day_origin(day: date):
    """GTFS seconds count from local noon minus 12 elapsed hours, including DST."""
    return (
        int(datetime(day.year, day.month, day.day, 12, tzinfo=CH).timestamp()) - 43200
    )


def runs(db, service, day):
    stamp = day.strftime("%Y%m%d")
    exception = db.execute(
        "SELECT runs FROM exceptions WHERE service=? AND day=?", (service, stamp)
    ).fetchone()
    if exception is not None:
        return bool(exception[0])
    regular = db.execute(
        "SELECT days FROM calendar WHERE service=? AND ? BETWEEN first AND last",
        (service, stamp),
    ).fetchone()
    return bool(regular and regular[0][day.weekday()] == "1")


def _delay(event, scheduled, previous):
    if event.HasField("time"):
        return event.time - scheduled
    if event.HasField("delay"):
        return event.delay
    return previous


def _station(stop_id):
    # Swiss SLOID prefixes identify stations, trailing components identify platforms.
    return ":".join(stop_id.split(":")[:4])


def predicted_calls(stations, update, day):
    """Join ordered static calls to possibly sparse updates. Cut on skipped calls."""
    changes = {}
    for change in update.stop_time_update:
        if change.HasField("stop_sequence"):
            seq = change.stop_sequence
        elif change.stop_id:
            indices = [i for i, s, *_ in stations if s == change.stop_id]
            if len(indices) != 1:
                continue
            seq = indices[0]
        else:
            return []
        if seq in changes:
            return []
        changes[seq] = change
    base = day_origin(day)
    delay = update.delay if update.HasField("delay") else None
    calls = []
    previous = None
    for seq, stop_id, didok, name, arr, dep, *pickup in stations:
        if previous is not None and seq != previous + 1:
            calls.append({"arrival": None, "departure": None})
            delay = None
        previous = seq
        change = changes.get(seq)
        if change and change.stop_id and _station(change.stop_id) != _station(stop_id):
            return []
        if change and change.schedule_relationship != change.SCHEDULED:
            calls.append(
                {
                    "id": didok,
                    "arrival": None,
                    "departure": None,
                    "scheduledArrival": base + arr,
                    "scheduledDeparture": base + dep,
                    "noData": change.schedule_relationship == change.NO_DATA,
                }
            )
            delay = None
            continue
        arr += base
        dep += base
        arrival_delay = _delay(change.arrival, arr, delay) if change else delay
        delay = _delay(change.departure, dep, arrival_delay) if change else delay
        calls.append(
            {
                "id": didok,
                "name": name,
                "arrival": arr + (arrival_delay or 0),
                "departure": dep + (delay or 0),
                "scheduledArrival": arr,
                "scheduledDeparture": dep,
                "predArrival": arrival_delay is not None,
                "predDeparture": delay is not None,
                "explicitPrediction": bool(
                    change
                    and any(
                        event.HasField("time") or event.HasField("delay")
                        for event in (change.arrival, change.departure)
                    )
                ),
                "pickup": not pickup or pickup[0],
            }
        )
    return calls


def _scheduled(db, now, hubs):
    """Project service-day schedules, including overnight trips, without predictions."""
    version = db.execute("SELECT version FROM feed").fetchone()[0]
    today = datetime.fromtimestamp(now, CH).date()
    days = [today + timedelta(days=n) for n in (-1, 0, 1)]
    departures, trips = {}, {}
    regular = rt.TripUpdate()
    service_days = {}
    for trip_id, service, kind, ref, direction, raw in db.execute(
        "SELECT id,service,kind,ref,headsign,calls FROM trips"
    ):
        if service not in service_days:
            service_days[service] = [
                (day, day_origin(day)) for day in days if runs(db, service, day)
            ]
        if not service_days[service]:
            continue
        calls = json.loads(zlib.decompress(raw))
        for day, base in service_days[service]:
            if base + calls[-1][4] <= now or base + calls[0][5] > now + 86400:
                continue
            key = f"{day.isoformat()}/{trip_id}"
            name = {"boat": "CGN ", "bus": "tl "}.get(kind, "") + ref
            info = {"id": key, "kind": kind, "name": name, "direction": direction}
            if base + calls[0][5] <= now:
                trips[key] = {
                    **info,
                    "at": now,
                    "ref": ref,
                    "calls": predicted_calls(calls, regular, day),
                }
            # Omit the final call and non-boarding stops, including on-demand pickups.
            for _, _, station, label, _, dep, *pickup in calls[:-1]:
                if (
                    station not in hubs
                    or station not in HUB_COORDS
                    or (pickup and not pickup[0])
                    or not now <= base + dep <= now + 86400
                ):
                    continue
                if station not in departures:
                    x, y = HUB_COORDS[station]
                    departures[station] = {
                        "id": station,
                        "name": label,
                        "kind": hubs[station][0],
                        "lon": x,
                        "lat": y,
                        "at": now,
                        "departures": [],
                    }
                departures[station]["departures"].append(
                    {
                        **info,
                        "at": base + dep,
                        "status": "scheduled",
                        "delay": None,
                        "platform": None,
                        "cancelled": False,
                    }
                )
    for board in departures.values():
        board["departures"] = sorted(board["departures"], key=lambda d: d["at"])[:8]
    if not trips and not departures:
        raise ValueError("no local service in the timetable window")
    return version, [departures[k] for k in hubs if k in departures], trips


def scheduled(now, hubs):
    path = Path(os.getenv("GTFS_DB", "data/gtfs.sqlite")).resolve()
    if not path.is_file():
        raise ValueError("local GTFS unavailable")
    try:
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
            return _scheduled(db, now, hubs)
    except (sqlite3.Error, zlib.error, TypeError, IndexError) as ex:
        raise ValueError("invalid local timetable") from ex


def _join(db, feed, now):
    header = feed.header
    version = db.execute("SELECT version FROM feed").fetchone()[0]
    if not header.feed_version or header.feed_version != version:
        raise ValueError("GTFS feed_version mismatch")
    if (
        header.incrementality != rt.FeedHeader.FULL_DATASET
        or not -30 <= now - header.timestamp <= 130
    ):
        raise ValueError("expected current complete GTFS-RT snapshot")
    updates, cancelled, replaced = {}, set(), set()
    local = {r[0] for r in db.execute("SELECT id FROM trips")}
    for entity in feed.entity:
        if not entity.HasField("trip_update") or entity.is_deleted:
            continue
        u = entity.trip_update
        trip = u.trip
        if trip.trip_id not in local or len(trip.start_date) != 8:
            continue
        try:
            day = date.fromisoformat(trip.start_date)
        except ValueError:
            continue
        key = f"{day.isoformat()}/{trip.trip_id}"
        if trip.schedule_relationship == trip.CANCELED:
            cancelled.add(key)
            continue
        if trip.schedule_relationship != trip.SCHEDULED:
            replaced.add(key)
            continue
        at = u.timestamp or header.timestamp
        if not -30 <= now - at <= 130:
            continue
        route, service, kind, ref, direction, raw = db.execute(
            "SELECT route,service,kind,ref,headsign,calls FROM trips WHERE id=?",
            (trip.trip_id,),
        ).fetchone()
        if (trip.route_id and trip.route_id != route) or not runs(db, service, day):
            continue
        calls = predicted_calls(json.loads(zlib.decompress(raw)), u, day)
        if not calls or any(
            c.schedule_relationship == c.SKIPPED for c in u.stop_time_update
        ):
            replaced.add(key)
        if calls:
            operator = {"boat": "CGN ", "bus": "tl "}.get(kind, "")
            updates[key] = {
                "id": key,
                "name": operator + ref,
                "direction": direction,
                "kind": kind,
                "ref": ref,
                "at": at,
                "calls": calls,
            }
    return updates, cancelled, replaced


def decode(raw, db_path, now):
    try:
        feed = rt.FeedMessage.FromString(raw)
        with closing(
            sqlite3.connect(db_path.resolve().as_uri() + "?mode=ro", uri=True)
        ) as db:
            return _join(db, feed, now)
    except (DecodeError, sqlite3.Error, zlib.error, TypeError, IndexError) as ex:
        raise ValueError("invalid GTFS snapshot or index") from ex


async def direct_updates(client, token, now):
    path = Path(os.getenv("GTFS_DB", "data/gtfs.sqlite"))
    if not path.is_file():
        raise ValueError("local GTFS required")
    response = await client.get(
        URL,
        headers={
            "Authorization": f"Bearer {token}",
            "User-Agent": "LausanneLive/1.0",
            "Accept": "application/octet-stream",
        },
        follow_redirects=True,
        timeout=8,
    )
    response.raise_for_status()
    return await asyncio.to_thread(decode, response.content, path, now)
