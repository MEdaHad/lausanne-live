"""GBFS v2.3 Swiss directory for Lime and v3 campus system licensed CC0."""

import asyncio
import time
from datetime import datetime
from email.utils import parsedate_to_datetime
from hashlib import sha256
from urllib.parse import urlparse

import httpx

DIRECTORY = "https://sharedmobility.ch/v2/gbfs"
CAMPUS = "https://stables.donkey.bike/api/public/gbfs/3.0/epfl_lausanne/gbfs.json"
PUBLIC = {"Authorization": "gbfs@sharedmobility.ch"}


async def read(client, url):
    p = urlparse(url)
    if p.scheme != "https" or p.netloc not in (
        "sharedmobility.ch",
        "stables.donkey.bike",
    ):
        raise ValueError("origin")
    r = await client.get(
        url,
        params=PUBLIC if p.netloc == "sharedmobility.ch" else None,
        follow_redirects=False,
    )
    r.raise_for_status()
    return r.json()


def stamp(value):
    """Accept GBFS 2 Unix seconds or GBFS 3 timestamps with an explicit offset."""
    try:
        if type(value) in (int, float):
            at = int(value)
        else:
            parsed = datetime.fromisoformat(value)
            if parsed.tzinfo is None:
                return None
            at = int(parsed.timestamp())
    except (TypeError, ValueError, OverflowError, OSError):
        return None
    return at if 0 < at <= time.time() + 60 else None


def count(x):
    return x if type(x) is int and x >= 0 else None


def local(p):
    x, y = p.get("lon"), p.get("lat")
    return (
        type(x) in (int, float)
        and type(y) in (int, float)
        and 6.52 <= x <= 6.73
        and 46.47 <= y <= 46.59
    )


def reported(row, published):
    """An invalid row time must not borrow a newer timestamp from its feed."""
    if not published:
        return None
    at = stamp(row.get("last_reported", published))
    return min(at, published) if at else None


def vehicle_points(feed, types, prefix, lime):
    published = stamp(feed.get("last_updated"))
    data = feed.get("data", {})
    points = {}
    for v in data.get("vehicles", data.get("bikes", [])):
        kind = types.get(v.get("vehicle_type_id"), {})
        key = v.get("vehicle_id") or v.get("bike_id")
        if (
            not key
            or not local(v)
            or kind.get("form_factor") != "bicycle"
            or v.get("station_id")
            or v.get("is_reserved") is not False
            or v.get("is_disabled") is not False
        ):
            continue
        at = reported(v, published)
        if not at:
            continue
        # Respect provider ID rotation and avoid exposing the raw bike identifier.
        token = sha256(str(key).encode()).hexdigest()[:16]
        electric = kind.get("propulsion_type")
        points[token] = {
            "id": f"{prefix}-v-{token}",
            "name": "Lime" if lime else "EPFL",
            "lon": v["lon"],
            "lat": v["lat"],
            "available": 1,
            "ebikes": int(electric.startswith("electric")) if electric else None,
            "returns": None,
            "virtual": None,
            "closed": False,
            "at": at,
        }
    return list(points.values()), published


def parse(feeds, lime):
    prefix = "bike-lime" if lime else "bike-epfl"
    types = {
        v["vehicle_type_id"]: v
        for v in feeds.get("vehicle_types", {}).get("data", {}).get("vehicle_types", [])
        if v.get("vehicle_type_id")
    }
    bicycles = {k for k, v in types.items() if v.get("form_factor") == "bicycle"}
    electric = {
        k
        for k in bicycles
        if (types[k].get("propulsion_type") or "").startswith("electric")
    }
    points = []
    status = feeds.get("station_status", {})
    published = stamp(status.get("last_updated"))
    info = feeds.get("station_information", {})
    byid = {
        s["station_id"]: s
        for s in status.get("data", {}).get("stations", [])
        if s.get("station_id")
    }
    for station in info.get("data", {}).get("stations", []):
        if not local(station) or not station.get("station_id"):
            continue
        key = station["station_id"]
        s = byid.get(key, {})
        at = reported(s, published) if s else None
        if not at:
            s = {}
        name = station.get("name") or key
        if isinstance(name, list):
            name = name[0].get("text") or key
        breakdown = s.get("vehicle_types_available") or []
        e = [
            count(v.get("count"))
            for v in breakdown
            if v.get("vehicle_type_id") in electric
        ]
        available = count(s.get("num_vehicles_available", s.get("num_bikes_available")))
        if len(bicycles) < len(types) and "num_vehicles_available" in s:
            # A mixed fleet's total may include scooters. Use the bicycle breakdown.
            counts = [
                count(v.get("count"))
                for v in breakdown
                if v.get("vehicle_type_id") in bicycles
            ]
            available = sum(counts) if counts and None not in counts else None
        removed = s.get("is_installed") is False
        points.append(
            {
                "id": f"{prefix}-s-{key}",
                "name": name,
                "lon": station["lon"],
                "lat": station["lat"],
                "available": available,
                "ebikes": sum(e) if e and None not in e else None,
                "returns": count(s.get("num_docks_available")),
                "virtual": station.get("is_virtual_station", True),
                "closed": removed or not s.get("is_renting", True) if s else None,
                "returning": False if removed else s.get("is_returning"),
                "at": at,
            }
        )
    # Never count station and vehicle reports together. Missing station status
    # should not hide usable, independently timestamped free-floating bikes.
    if not any(p["available"] is not None for p in points):
        for name in ("vehicle_status", "free_bike_status"):
            vehicles, updated = vehicle_points(feeds.get(name, {}), types, prefix, lime)
            if vehicles:
                points, published = vehicles, updated
                break
    observed = [p["at"] for p in points if p["at"] and p["available"] is not None]
    if not any(p["at"] for p in points):
        raise ValueError("coverage")
    now = time.time()
    # Newer metadata-only sites cannot extend the lifetime of measured counts.
    at = max(observed or [p["at"] or 0 for p in points])
    return {
        "items": points,
        "at": at,
        "published": published,
        "live": bool(observed) and -60 <= now - at <= 900,
        "ttl": max(count(v.get("ttl")) or 60 for v in feeds.values()),
        "network": "Lime" if lime else "Donkey Republic · EPFL",
        "lime": lime,
    }


async def system(client, url, lime):
    root = (await read(client, url))["data"]
    fs = root.get("feeds") or next(iter(root.values()))["feeds"]
    urls = {f["name"]: f["url"] for f in fs}
    if (
        not lime
        and (await read(client, urls["system_information"]))["data"].get("license_id")
        != "CC0-1.0"
    ):
        raise ValueError("license")
    names = [
        n
        for n in (
            "vehicle_types",
            "station_information",
            "station_status",
            "vehicle_status",
            "free_bike_status",
        )
        if n in urls
    ]
    values = await asyncio.gather(
        *(read(client, urls[n]) for n in names), return_exceptions=True
    )
    errors = [v for v in values if isinstance(v, httpx.HTTPError)]
    throttled = [
        e
        for e in errors
        if isinstance(e, httpx.HTTPStatusError) and e.response.status_code == 429
    ]
    try:
        result = parse(
            {n: v for n, v in zip(names, values) if isinstance(v, dict)}, lime
        )
    except ValueError:
        # Preserve upstream rate limits and outage details if no fallback worked.
        if errors:
            raise (throttled or errors)[0]
        raise
    # The station and vehicle feeds share a poller. Honor a missing endpoint's
    # retry window even when the other endpoint returned usable observations.
    for error in throttled:
        raw = error.response.headers.get("retry-after", "")
        try:
            delay = (
                int(raw)
                if raw.isdigit()
                else int(parsedate_to_datetime(raw).timestamp() - time.time()) + 1
            )
        except (TypeError, ValueError, OverflowError, OSError):
            continue
        result["ttl"] = max(result["ttl"], delay)
    return result


async def bikes(client):
    return await system(client, CAMPUS, False)


async def lime(client):
    directory = await read(client, DIRECTORY)
    source = next((s for s in directory["systems"] if s["id"] == "lime_lausanne"), None)
    if source is None:
        raise LookupError("coverage")
    return await system(client, source["url"], True)
