"""Selectable Swiss services. Keep published times separate from animation times."""

import itertools
import json
import os
import sqlite3
import zlib
from collections import defaultdict
from contextlib import closing
from datetime import date, datetime, timedelta
from functools import lru_cache
from pathlib import Path
from threading import Lock

from .positions import MAX_AGE
from .transport import _routes, moving
from .transport_gtfs import CH, HUB_COORDS, day_origin, runs

# The transit poller publishes one snapshot. Readers in worker threads never mutate it.
_snapshot = (0, {}, frozenset())
_catalog_lock = Lock()
QUERY = "SELECT id, service, kind, ref, headsign, calls FROM trips WHERE kind IN ('bus','metro','train')"


def publish(at, boards, updates, cancelled, replaced):
    """Keep overlapping station pass lists. A single station sees only part of a trip."""
    global _snapshot
    grouped = defaultdict(list)
    for trip in boards:
        grouped[trip["id"]].append(("board", trip))
    for key, trip in updates.items():
        grouped[key].append(("gtfs-rt", trip))
    # Replacements/skipped calls cannot safely run on the original alignment.
    _snapshot = (at, dict(grouped), frozenset(cancelled | replaced))


def _predictions(records, now):
    """Match both stop and scheduled time (some trips call at one station twice)."""
    changes = {}
    for source, trip in sorted(records, key=lambda r: (r[0] == "gtfs-rt", r[1]["at"])):
        if not -30 <= now - trip["at"] <= 130:
            continue
        for call in trip["calls"]:
            if call.get("noData"):
                changes[call["id"], "NoData", call["scheduledArrival"]] = True
                continue
            for event in ("Arrival", "Departure"):
                if not call.get("pred" + event):
                    continue
                planned = call["scheduled" + event]
                actual = call[event.lower()]
                if planned and actual:
                    changes[call["id"], event, planned] = (
                        actual - planned,
                        trip["at"],
                        source,
                        call.get("explicitPrediction", True),
                    )
    return changes


@lru_cache(maxsize=1)
def _catalog(path, revision, slot):
    """Cache a short time window. Each regional trip is decompressed once per half-hour."""
    today = datetime.fromtimestamp(slot, CH).date()
    days = [today + timedelta(days=i) for i in (-1, 0, 1)]
    calendar, services = {}, {}
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        version = db.execute("SELECT version FROM feed").fetchone()[0]
        for trip, service, kind, ref, direction, blob in db.execute(QUERY):
            if service not in calendar:
                calendar[service] = [
                    (d, day_origin(d)) for d in days if runs(db, service, d)
                ]
            if not calendar[service]:
                continue
            rows = json.loads(zlib.decompress(blob))
            if len(rows) < 2:
                continue
            for day, origin in calendar[service]:
                if (
                    origin + rows[-1][4] < slot - 3600
                    or origin + rows[0][5] > slot + 7200
                ):
                    continue
                services[f"{day}/{trip}"] = kind, ref, direction, origin, rows
    return version, services


def _lookup(path, key):
    """Allow a selection from the station board outside the listing window."""
    stamp, _, trip = key.partition("/")
    try:
        day = date.fromisoformat(stamp)
    except ValueError:
        return None
    if not trip or day.isoformat() != stamp or day.year < 1970 or day.year > 2100:
        return None
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        row = db.execute(QUERY + " AND id=?", (trip,)).fetchone()
        if not row or not runs(db, row[1], day):
            return None
        rows = json.loads(zlib.decompress(row[5]))
        if len(rows) >= 2:
            return row[2], row[3], row[4], day_origin(day), rows


@lru_cache(maxsize=1)
def _stations():
    points = {}
    for (kind, ref, a, b), (route, lo, hi) in _routes().items():
        for station, index in ((a, lo), (b, hi)):
            point = route["line"][index]
            points.setdefault((kind, ref, station), point)
            points.setdefault((kind, station), point)
    return points


def _geometry(calls, rows, kind, ref):
    stations = _stations()
    for i, call in enumerate(calls):
        stop = call["id"]
        fallback = stations.get((kind, stop), HUB_COORDS.get(stop, (None, None)))
        call["lon"], call["lat"] = stations.get((kind, ref, stop), fallback)
        call["leg"] = None
        if i + 1 == len(calls) or rows[i + 1][0] != rows[i][0] + 1:
            continue
        match = _routes().get((kind, ref, stop, calls[i + 1]["id"]))
        if match:
            route, lo, hi = match
            if hi > lo:
                call["leg"] = route["line"][lo : hi + 1]
                call["lon"], call["lat"] = call["leg"][0]
    for prev, call in itertools.pairwise(calls):
        if prev["leg"] and not call["leg"]:
            call["lon"], call["lat"] = prev["leg"][-1]


def _motion(calls, kind):
    """Resolve minute-rounded ties without changing the published stop times."""
    min_leg, dwell = {"bus": (18, 6), "metro": (24, 12), "train": (30, 20)}[kind]
    # Keep the first departure and final arrival anchored when there is room.
    end = calls[-1]["arrival"]
    previous = calls[0]["departure"]
    steps = len(calls) - 1
    # Budget both running time and a halt before every intermediate departure.
    # Equal-minute calls must still stop, even after the first tie is resolved.
    available = max(0, end - previous)
    if steps > 1 and available < min_leg * steps + dwell * (steps - 1):
        dwell = min(dwell, max(1, available // (5 * steps)))
        min_leg = min(min_leg, max(1, (available - dwell * (steps - 1)) // steps))
    for i, call in enumerate(calls):
        arrival, departure = call["arrival"], call["departure"]
        if i:
            remaining = steps - i
            latest = end - min_leg * remaining - dwell * max(0, remaining - 1)
            earliest = previous + min_leg
            hold = min(dwell, departure - arrival or dwell) if remaining else 0
            # Use a shorter halt if that preserves an attainable published time.
            if departure > earliest:
                hold = min(hold, departure - earliest)
            call["departure"] = (
                max(earliest + hold, min(departure, latest))
                if remaining
                else max(earliest, departure)
            )
            target = min(arrival, call["departure"] - hold)
            if remaining and arrival == departure:
                target = call["departure"] - hold
            call["arrival"] = max(earliest, min(target, latest))
        call["smoothed"] = arrival != call["arrival"] or departure != call["departure"]
        previous = call["departure"]


def _marker(run, calls, rows, now):
    """Reuse the map's speed and route checks for the departure picker's point."""
    kind, ref = run["kind"], run["ref"]
    prefix = "tl " if kind == "bus" else "LEB " if ref == "R20" else ""
    item = {k: run[k] for k in ("id", "kind", "direction", "at", "status", "next")}
    item.update(name=prefix + ref, ref=ref)
    if fix := run.get("gps"):
        item.update(
            gps=fix, lon=fix["lon"], lat=fix["lat"], heading=fix.get("heading", 0)
        )
        item["calls"] = [[c["arrival"], c["name"]] for c in calls if c["arrival"] > now]
        return item
    segments = []
    for i, call in enumerate(calls):
        if i and rows[i][0] != rows[i - 1][0] + 1:
            segments.append({"arrival": None, "departure": None})
        segments.append(
            {
                **call,
                "predDeparture": call["predicted"],
                "predArrival": call["predicted"],
            }
        )
    item["calls"] = segments
    point = moving(item, now)
    if point:
        point["status"] = run["status"]
        point["next"] = run["next"]
    else:
        # A route fragment can end exactly at the current platform. Retain the
        # arrival point only for the dwell, never across an unmapped departure.
        for i, call in enumerate(calls):
            if not call["arrival"] <= now < call["departure"]:
                continue
            _geometry(calls, rows, kind, ref)
            previous = calls[i - 1]["leg"] if i else None
            following = call["leg"]
            if previous or following:
                xy = following[0] if following else previous[-1]
                item.update(
                    lon=xy[0],
                    lat=xy[1],
                    heading=0,
                    path=[[call["arrival"], *xy], [call["departure"], *xy]],
                    calls=[[c["arrival"], c["name"]] for c in calls[i + 1 :]],
                )
                return item
            break
    return point


def _run(key, service, now, snapshot, fixes, detail, markers=None):
    kind, ref, direction, origin, rows = service
    stamp, records, blocked = snapshot
    cancelled = key in blocked and -30 <= now - stamp <= 130
    changes = _predictions(records.get(key, ()), now) if not cancelled else {}
    calls, stops, scheduled_stops, forecasts = [], [], [], []
    carry = None
    for _, _, station, name, arr, dep, *_ in rows:
        arr += origin
        dep += origin
        if changes.get((station, "NoData", arr)):
            # The previous stop's delay must not propagate across GTFS-RT NO_DATA.
            carry = None
        arrival = changes.get((station, "Arrival", arr))
        departure = changes.get((station, "Departure", dep))
        forecast = departure or arrival
        carry = forecast or carry
        forecasts.append(carry[:3] if carry else None)
        a = arr + ((arrival or carry)[0] if carry else 0)
        d = max(a, dep + (carry[0] if carry else 0))
        calls.append(
            {
                "id": station,
                "name": name,
                "arrival": a,
                "departure": d,
                "scheduledArrival": arr,
                "scheduledDeparture": dep,
                "predicted": bool(forecast and forecast[3]),
                "delay": carry[0] if carry else None,
                "predictedAt": carry[1] if carry else None,
                "adjustedArrival": a,
                "adjustedDeparture": d,
            }
        )
        stops.append([name, d])
        scheduled_stops.append([name, dep])
    first, last = calls[0], calls[-1]
    fix = fixes.get(key)
    fresh = fix and not cancelled and 0 <= now - fix["at"] <= MAX_AGE
    if (
        not detail
        and not fresh
        and (first["departure"] > now + 3600 or last["arrival"] <= now)
    ):
        return None
    _motion(calls, kind)
    index = next(
        (i for i, c in enumerate(calls) if c["departure"] > now), len(calls) - 1
    )
    forecast = forecasts[index]
    delay, at, source = forecast or (None, stamp if cancelled else now, "gtfs")
    run = {
        "id": key,
        "kind": kind,
        "ref": ref,
        "direction": direction or last["name"],
        "origin": first["name"],
        "next": calls[index]["name"],
        "departure": first["departure"],
        "arrival": last["arrival"],
        "scheduled": first["scheduledDeparture"],
        "delay": delay,
        "at": at,
        "source": source,
        "status": "estimated" if forecast else "scheduled",
        "cancelled": cancelled,
        "stops": stops,
        "scheduledStops": scheduled_stops,
    }
    if fresh:
        run.update(gps=fix, status="measured", at=fix["at"])
    if (
        not cancelled
        and (run["departure"] <= now < run["arrival"] or "gps" in run)
        and (marker := _marker(run, calls, rows, now))
    ):
        run["point"] = [marker["lon"], marker["lat"]]
        if markers is not None:
            markers[key] = {**marker, "matched": True}
    if detail:
        _geometry(calls, rows, kind, ref)
        run["calls"] = calls
    return run


def query(now, positions, fixes, key=None, markers=None):
    """Run SQLite, joins and geometry extraction off the ASGI event loop."""
    path = Path(os.getenv("GTFS_DB", "data/gtfs.sqlite")).resolve()
    try:
        with _catalog_lock:
            version, services = _catalog(
                path, path.stat().st_mtime_ns, now // 1800 * 1800
            )
        meta = {"now": now, "version": version, "positions": positions}
        snapshot = _snapshot
        if key is not None:
            service = services.get(key) or _lookup(path, key)
            if not service:
                return None
            return {**meta, **_run(key, service, now, snapshot, fixes, True)}
        items = []
        for identifier, service in services.items():
            *_, origin, rows = service
            if (
                origin + rows[-1][4] <= now
                and identifier not in snapshot[1]
                and identifier not in fixes
            ):
                continue
            if run := _run(identifier, service, now, snapshot, fixes, False, markers):
                items.append(run)
        items.sort(key=lambda r: (r["departure"], r["id"]))
        return {**meta, "items": items}
    except (
        sqlite3.Error,
        OSError,
        TypeError,
        IndexError,
        zlib.error,
        ValueError,
    ) as exc:
        raise ValueError("regional timetable unavailable") from exc


def enrich(now, boards, items, positions, fixes):
    """Replace overlapping board segments with complete regional runs by stable ID."""
    markers = {}
    try:
        result = query(now, positions, fixes, markers=markers)
    except ValueError:
        return items
    indexed = {r["id"]: r for r in result["items"]}
    for board in boards:
        for row in board["departures"]:
            run = indexed.get(row["id"])
            row["matched"] = bool(run)
            if run and run["cancelled"]:
                row["cancelled"] = True
    merged = {}
    for item in items:
        key = item["id"]
        run = indexed.get(key)
        if not run or not run["cancelled"]:
            merged[key] = {**item, "matched": bool(run)}
    merged.update(markers)
    return list(merged.values())
