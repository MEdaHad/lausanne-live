"""Swiss departures and route-constrained estimates, plus regional ADS-B."""

import asyncio
import hashlib
import json
import math
import os
import re
import secrets
import time
from datetime import datetime
from email.utils import parsedate_to_datetime
from functools import lru_cache
from itertools import pairwise
from pathlib import Path
from zoneinfo import ZoneInfo

import httpx

CH = ZoneInfo("Europe/Zurich")
BOARD_URL = "https://transport.opendata.ch/v1/stationboard"
AIR_URL = "https://api.adsb.lol/v2/point/46.5197/6.6323/20"
AIR_INTERVAL = (
    15
    if os.getenv("ADSB_LOL_KEY") and os.getenv("ADSB_LOL_FEEDER", "").lower() == "true"
    else 190
)
_AIR_SALT = secrets.token_bytes(16)
ROUTE_FILE = Path(__file__).with_name("transport_routes.json")
# Didok id, principal mode, lookback (minutes), number of departures.
HUBS = {
    "8501120": ("train", 9, 22),  # Lausanne Gare
    "8592086": ("metro", 15, 22),  # Ouchy-Olympique and buses 2, 24
    "8501075": ("boat", 40, 7),  # Ouchy pier
    "8591818": ("metro", 21, 25),  # Flon m1, m2
    "8501181": ("train", 12, 5),  # Flon LEB
    "8579254": ("bus", 9, 28),  # St-François
    "8592050": ("bus", 9, 23),  # gare tl
    "8501118": ("train", 7, 15),  # Renens CFF
    "8530749": ("metro", 20, 28),  # Renens m1
    "8579239": ("metro", 17, 25),  # Croisettes
    "1401730": ("boat", 40, 5),  # Évian
}
MAX_MPS = {"train": 65, "bus": 24, "metro": 23, "boat": 16}


@lru_cache(maxsize=1)
def _routes():
    """Index directed stop pairs. Never connect disjoint fragments."""
    index = {}
    for route in json.loads(ROUTE_FILE.read_text(encoding="utf-8"))["routes"]:
        kind, ref, stops = route["kind"], route["ref"], route["stops"]
        for i, a in enumerate(stops):
            for b in stops[i + 1 :]:
                key = (kind, ref, a["id"], b["id"])
                index.setdefault(key, (route, a["index"], b["index"]))
                if kind != "train":
                    break
    return index


def distance(a, b):
    return math.hypot((b[0] - a[0]) * 76600, (b[1] - a[1]) * 111170)


def segment(kind, ref, start, end):
    """Map a known pair to the OSM way coordinates with a time at each vertex."""
    key = (kind, ref, start["id"], end["id"])
    if key not in _routes():
        return None
    route, lo, hi = _routes()[key]
    points = route["line"][lo : hi + 1]
    departed, arrive = start["departure"], end["arrival"]
    if not departed or not arrive or arrive <= departed:
        return None
    lengths = [0.0]
    for a, b in pairwise(points):
        lengths.append(lengths[-1] + distance(a, b))
    if not 0 < lengths[-1] <= MAX_MPS[kind] * (arrive - departed):
        return None
    result = []
    for d, xy in zip(lengths, points):
        stamp = round(departed + (arrive - departed) * d / lengths[-1], 4)
        if not result or result[-1][0] < stamp:
            result.append([stamp, *xy])
    return result


def interpolate(path, now):
    for (t, x, y), (u, a, b) in pairwise(path):
        if t <= now < u:
            ratio = (now - t) / (u - t)
            bearing = math.degrees(math.atan2((a - x) * 76600, (b - y) * 111170)) % 360
            return x + ratio * (a - x), y + ratio * (b - y), round(bearing, 1)
    raise ValueError("outside route interval")


def moving(trip, now):
    """One bounded portion of a trip. Conflicting/minute-rounded calls leave gaps."""
    calls, kind, ref = trip["calls"], trip["kind"], trip["ref"]
    path = []
    confidence = None
    upcoming = []
    for start, end in pairwise(calls):
        dep, arr = start["departure"], end["arrival"]
        if not dep or not arr or arr <= now:
            if path:
                break
            continue
        predicted = start["predDeparture"] and end["predArrival"]
        status = "estimated" if predicted else "scheduled"
        dwelling = not path and (start["arrival"] or dep) <= now < dep
        if not path and not dwelling and not dep <= now < arr:
            continue
        if path and (dep < path[-1][0] or dep > now + 130 or status != confidence):
            break
        leg = segment(kind, ref, start, end)
        if not leg:
            break
        if not path:
            confidence = status
            if dwelling:
                path.append([start["arrival"], *leg[0][1:]])
            path.extend(leg)
        else:
            if path[-1][1:] != leg[0][1:]:
                break
            path.extend(leg if dep > path[-1][0] else leg[1:])
        upcoming.append([arr, end["name"]])
    if not path:
        return None
    x, y, heading = interpolate(path, now)
    if kind != "boat" and not (6.52 <= x <= 6.73 and 46.47 <= y <= 46.59):
        return None
    return {
        "id": trip["id"],
        "name": trip["name"],
        "kind": kind,
        "at": trip["at"],
        "status": confidence,
        "direction": trip["direction"],
        "next": upcoming[0][1],
        "calls": upcoming,
        "path": path,
        "lon": x,
        "lat": y,
        "heading": heading,
    }


def _when(stop, field):
    scheduled = stop.get(field + "Timestamp")
    if not isinstance(scheduled, int) or scheduled <= 0:
        return None, False
    prediction = (stop.get("prognosis") or {}).get(field)
    if prediction:
        dt = datetime.fromisoformat(prediction)
        if dt.tzinfo and abs(dt.timestamp() - scheduled) <= 6 * 3600:
            return int(dt.timestamp()), True
    return scheduled, False


def _call(stop):
    departure, pred_dep = _when(stop, "departure")
    arrival, pred_arr = _when(stop, "arrival")
    station = stop["station"]
    return {
        "id": station["id"],
        "name": station["name"],
        "arrival": arrival,
        "departure": departure,
        "predArrival": pred_arr,
        "predDeparture": pred_dep,
        "scheduledArrival": stop.get("arrivalTimestamp"),
        "scheduledDeparture": stop.get("departureTimestamp"),
    }


def parse_board(data, at, station_id):
    station = data["station"]
    xy = station["coordinate"]
    if station["id"] != station_id or not (
        6.46 < xy["y"] < 6.8 and 46.35 < xy["x"] < 46.61
    ):
        raise ValueError("station mismatch")
    kind = HUBS[station_id][0]
    board = {
        "id": station_id,
        "name": station["name"],
        "kind": kind,
        "at": at,
        "lon": xy["y"],
        "lat": xy["x"],
        "departures": [],
    }
    trips, cancelled = [], set()
    for row in data["stationboard"]:
        try:
            stop = row["stop"]
            departure, predicted = _when(stop, "departure")
            if not departure or stop["station"]["id"] != station_id:
                continue
            category, number = row["category"], str(row.get("number") or "")
            mode = {4: "boat", 6: "bus", 9: "metro"}.get(row["categoryCode"], "train")
            ref = (
                number
                if mode in ("boat", "bus")
                else ("m" if category == "M" else category) + number
            )
            operator = row.get("operator") or ""
            prefix = {"TL": "tl", "CGN": "CGN", "LEB": "LEB"}.get(operator, operator)
            name = (
                f"{prefix} {ref}".strip()
                if mode in ("bus", "boat") or operator == "LEB"
                else ref
            )
            delay = (departure - stop["departureTimestamp"]) / 60 if predicted else None
            identifier = row.get("trip") or {}
            key = (
                f"{identifier['date']}/{identifier['id']}"
                if identifier.get("id") and identifier.get("date")
                else f"{station_id}/{name}/{departure}/{row['to']}"
            )
            if row.get("cancelled"):
                cancelled.add(key)
            if departure >= at:
                board["departures"].append(
                    {
                        "name": name,
                        "direction": row["to"],
                        "platform": stop.get("platform") or None,
                        "at": departure,
                        "delay": delay,
                        "status": "estimated" if predicted else "scheduled",
                        "cancelled": bool(row.get("cancelled")),
                        "kind": mode,
                        "id": key,
                    }
                )
            if (
                not identifier.get("id")
                or not identifier.get("date")
                or key in cancelled
                or category == "T"
                or (mode in ("bus", "metro") and operator != "TL")
                or (mode == "boat" and operator != "CGN")
                or (mode == "train" and operator not in ("SBB", "LEB"))
            ):
                continue
            calls = [_call(s) for s in row["passList"]]
            if any(s.get("cancelled") for s in row["passList"]):
                cancelled.add(key)
                continue
            if not calls or calls[0]["id"] != station_id:
                continue
            if predicted and not calls[0]["predDeparture"]:
                calls[0].update(
                    departure=departure,
                    predDeparture=True,
                    scheduledDeparture=stop["departureTimestamp"],
                )
            trips.append(
                {
                    "id": key,
                    "ref": ref,
                    "kind": mode,
                    "name": name,
                    "direction": row["to"],
                    "at": at,
                    "calls": calls,
                }
            )
        except (KeyError, TypeError, ValueError, AttributeError):
            continue
    board["departures"] = sorted(board["departures"], key=lambda d: d["at"])[:8]
    return board, trips, cancelled


async def _fetch_board(client, gate, station_id, now):
    _, back, limit = HUBS[station_id]
    params = {
        "id": station_id,
        "limit": limit,
        "showCancelled": 1,
        "datetime": datetime.fromtimestamp(now - back * 60, CH).strftime(
            "%Y-%m-%d %H:%M"
        ),
    }
    async with gate:
        response = await client.get(BOARD_URL, params=params, timeout=5)
        response.raise_for_status()
    at = int(parsedate_to_datetime(response.headers["Date"]).timestamp())
    if not -30 <= time.time() - at <= 130:
        raise ValueError("stale station response")
    return parse_board(response.json(), at, station_id)


async def transit(client: httpx.AsyncClient, outage: str | None = None):
    now = int(time.time())
    gate = asyncio.Semaphore(3)
    results = (
        [RuntimeError("backoff")] * len(HUBS)
        if outage
        else await asyncio.gather(
            *(_fetch_board(client, gate, key, now) for key in HUBS),
            return_exceptions=True,
        )
    )
    boards, trips, cancelled, missing = [], {}, set(), []
    estimates, updates, replaced = [], {}, set()
    retry_after = 0
    for station_id, result in zip(HUBS, results):
        if isinstance(result, Exception):
            if (
                isinstance(result, httpx.HTTPStatusError)
                and result.response.status_code == 429
            ):
                delay = result.response.headers.get("retry-after", "")
                retry_after = max(retry_after, int(delay) if delay.isdigit() else 120)
            missing.append(station_id)
            continue
        board, journeys, suppressed = result
        boards.append(board)
        cancelled.update(suppressed)
        for trip in journeys:
            estimates.append(trip)
            if (trip["calls"][0]["departure"] or 0) > trip["at"]:
                continue
            previous = trips.get(trip["id"])
            if not previous or previous["at"] < trip["at"]:
                trips[trip["id"]] = trip
    fallback = {}
    at = max((b["at"] for b in boards), default=int(time.time()))
    if not boards:
        from .transport_gtfs import scheduled

        failure = next(
            (
                r
                for r in results
                if isinstance(r, httpx.HTTPStatusError)
                and r.response.status_code == 429
            ),
            results[0],
        )
        try:
            version, boards, trips = await asyncio.to_thread(scheduled, at, HUBS)
        except (ValueError, OSError):
            raise failure from None
        reason = (
            f"HTTP {failure.response.status_code}"
            if isinstance(failure, httpx.HTTPStatusError)
            else "network"
        )
        fallback = {"static": True, "outage": outage or reason, "feedVersion": version}
    direct = "disabled"
    if token := os.getenv("SWISS_GTFS_TOKEN"):
        from .transport_gtfs import direct_updates

        try:
            updates, stops, replaced = await direct_updates(
                client, token, int(time.time())
            )
            cancelled.update(stops)
            for key in replaced:
                trips.pop(key, None)
            trips.update(updates)
            direct = "ok"
        except (httpx.HTTPError, ValueError, OSError):
            direct = "unavailable"
    from . import positions
    from .journeys import enrich, publish

    publish(at, estimates, updates, cancelled, replaced)
    for board in boards:
        for row in board["departures"]:
            if row["id"] in cancelled:
                row["cancelled"] = True
    items = [
        v for key, t in trips.items() if key not in cancelled and (v := moving(t, at))
    ]
    health, fixes = await positions.snapshot()
    items = await asyncio.to_thread(
        enrich, int(time.time()), boards, items, health, fixes
    )
    live = any(
        d["status"] == "estimated" and not d["cancelled"] and d["at"] - at <= 3600
        for b in boards
        for d in b["departures"]
    ) or any(i["status"] in ("estimated", "measured") for i in items)
    if fallback and live:
        # A separately authorised direct feed can still supply current estimates.
        fallback["static"] = False
    return {
        "at": at,
        "live": live,
        "boards": boards,
        "items": items,
        "missing": missing,
        "ttl": retry_after,
        "direct": direct,
        "positions": health,
        **fallback,
    }


def parse_air(data, now):
    stamp = float(data["now"])
    if stamp > 10**12:
        stamp /= 1000
    if not -5 <= now - stamp <= 45 or not isinstance(data["ac"], list):
        raise ValueError("outdated ADS-B response")
    items = []
    for ac in data["ac"]:
        try:
            # Restrict display to medium and large commercial-style ADS-B traffic.
            # Never expose personal registrations, addresses, callsigns or routes.
            if (
                ac["type"] != "adsb_icao"
                or ac.get("dbFlags", 0) & 13
                or ac.get("category") not in ("A3", "A4", "A5")
                or ac.get("alt_baro") == "ground"
                or ac.get("mlat")
                or ac.get("tisb")
                or not re.fullmatch(r"[A-Z]{3}\d[A-Z0-9]{0,4}", ac["flight"].strip())
            ):
                continue
            lon, lat, altitude = ac["lon"], ac["lat"], ac["alt_geom"] * 0.3048
            age, track = ac["seen_pos"], ac["track"]
            if not (
                6.13 < lon < 7.13
                and 46.17 < lat < 46.86
                and 410 < altitude < 19000
                and 0 <= age < 20
                and 0 <= track < 360
                and 0 <= ac["gs"] < 740
            ):
                continue
            code = (
                hashlib.blake2s(
                    f"{int(stamp // 3600)}{ac['hex']}".encode(),
                    key=_AIR_SALT,
                    digest_size=4,
                )
                .hexdigest()
                .upper()
            )
            item = {
                "id": f"adsb-{code}",
                "name": f"ADS-B {code[:4]}",
                "kind": "air",
                "status": "measured",
                "lon": lon,
                "lat": lat,
                "altitude": round(altitude),
                "at": int(stamp - age),
                "track": track,
                "speed": round(ac["gs"] * 0.514444, 1),
            }
            if 0 <= ac.get("true_heading", -1) < 360:
                item["heading"] = ac["true_heading"]
            items.append(item)
        except (KeyError, ValueError, TypeError, AttributeError):
            continue
    return {
        "at": max((item["at"] for item in items), default=int(stamp)),
        "live": bool(items),
        "items": items,
    }


async def aircraft(client: httpx.AsyncClient):
    key = os.getenv("ADSB_LOL_KEY")
    response = await client.get(
        AIR_URL, headers={"x-api-key": key} if key else {}, follow_redirects=False
    )
    response.raise_for_status()
    return parse_air(response.json(), time.time())
