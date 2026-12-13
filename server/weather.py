"""Public, attributed Swiss measurements. Times are always Unix UTC seconds."""

import asyncio
import csv
import io
from datetime import UTC, datetime, timedelta

import httpx

from .radar import clouds, radar, router

__all__ = ["clouds", "lake", "lexplore", "radar", "router", "station"]

PUY = "https://data.geo.admin.ch/ch.meteoschweiz.ogd-smn/puy/ogd-smn_puy_t_now.csv"
FOEN = "https://data.bafu.admin.ch/api"
LEXPLORE = "https://api.datalakes-eawag.ch/data/448/y1"
LEXPLORE_FILE = "https://api.datalakes-eawag.ch/files/recent/448"

# 'data_live' currently exposes about 12 hours, with provisional samples.
# Ten-minute means fill the older half of the sparkline on a cold start.
LEVEL_QUERY = """
query Levels($since: AWSDateTime!) {
  water { observations {
    stations(where:{no:{_eq:"2027"}}) {no name latitude longitude}
    data_live(where:{stationNo:{_eq:"2027"},parameterName:{_eq:"W"}}) {
      stationNo parameterName value timestamp
    }
    data_10min_mean(where:{station:{no:{_eq:"2027"}}, parameterName:{_eq:"W"},
                    timestamp:{_gte:$since}}) {timestamp value}
  } }
}
"""
_live_levels: dict[int, float] = {}


def _number(value, lower, upper):
    try:
        n = float(value)
        if lower <= n <= upper and not isinstance(value, bool):
            return n
    except (ValueError, TypeError):
        pass
    return None


def parse_station(body: bytes) -> dict:
    rows = csv.DictReader(io.StringIO(body.decode("utf-8-sig")), delimiter=";")
    latest = None
    for row in rows:
        temperature = _number(row.get("tre200s0"), -55, 55)
        if row.get("station_abbr") != "PUY" or temperature is None:
            continue
        try:
            stamp = datetime.strptime(row["reference_timestamp"], "%d.%m.%Y %H:%M")
        except (ValueError, TypeError, KeyError):
            continue
        at = int(stamp.replace(tzinfo=UTC).timestamp())
        if not latest or latest["at"] < at:
            latest = {
                "at": at,
                "station": "Pully",
                "lat": 46.512283,
                "lon": 6.667517,
                "temperature": temperature,
                "wind": _number(row.get("fu3010z0"), 0, 300),
                "direction": _number(row.get("dkl010z0"), 0, 360),
                "humidity": _number(row.get("ure200s0"), 0, 100),
                "rain": _number(row.get("rre150z0"), 0, 200),
            }
    if latest is None:
        raise ValueError("No PUY temperature")
    return latest


async def station(client: httpx.AsyncClient) -> dict:
    response = await client.get(PUY)
    return parse_station(response.raise_for_status().content)


async def lexplore(client: httpx.AsyncClient) -> dict:
    """Provider's Level 2 surface channel (shallowest sensor in the current chain)."""
    observation, metadata = await asyncio.gather(
        client.get(LEXPLORE), client.get(LEXPLORE_FILE)
    )
    body = observation.raise_for_status().json()
    file = metadata.raise_for_status().json()
    temperature = _number(body.get("value"), -2, 40)
    depth = _number(file.get("mindepth"), 0, 1)
    timestamp = datetime.fromisoformat(body["time"])
    if (
        file.get("datasets_id") != 448
        or depth is None
        or temperature is None
        or timestamp.tzinfo is None
        or not datetime.fromisoformat(file["mindatetime"])
        <= timestamp
        <= datetime.fromisoformat(file["maxdatetime"])
    ):
        raise ValueError("Invalid LéXPLORE temperature or depth")
    return {
        "at": int(timestamp.timestamp()),
        "temperature": temperature,
        "depth": depth,
        "station": "LéXPLORE",
        "lat": 46.5002275,
        "lon": 6.6608353,
    }


def parse_levels(data: dict, recent: dict[int, float]) -> dict:
    observations = data["data"]["water"]["observations"]
    gauge = next(x for x in observations["stations"] if x["no"] == "2027")
    # The station sheet's LV95 (2524982, 1148505) converted to EPSG:4326.
    if (
        abs(gauge["longitude"] - 6.461675) > 0.001
        or abs(gauge["latitude"] - 46.483650) > 0.001
    ):
        raise ValueError("Unexpected gauge coordinates")
    history: dict[int, float] = {}
    live: dict[int, float] = {}
    for key, target in (("data_10min_mean", history), ("data_live", live)):
        for row in observations.get(key) or ():
            if key == "data_live" and (
                row.get("parameterName"),
                row.get("stationNo"),
            ) != ("W", "2027"):
                continue
            value = _number(row.get("value"), 365, 380)
            try:
                dt = datetime.fromisoformat(row["timestamp"])
            except (KeyError, ValueError, TypeError):
                continue
            if value is not None and dt.tzinfo is not None:
                target[int(dt.timestamp())] = value

    if not live:
        raise ValueError("No St-Prex level")
    latest = max(live)
    day_ago = latest - 86_400
    recent.update(live)
    for t in list(recent):
        if t < day_ago or t > latest:
            del recent[t]
    history.update(recent)
    times = sorted(t for t in history if day_ago <= t <= latest)
    change = (
        round((live[latest] - history[day_ago]) * 100, 1)
        if day_ago in history
        else None
    )
    return {
        "station": "St-Prex",
        "lat": gauge["latitude"],
        "lon": gauge["longitude"],
        "at": latest,
        "level": live[latest],
        "change": change,
        "changeReference": ("live" if day_ago in recent else "mean10min")
        if change is not None
        else None,
        "history": [history[t] for t in times],
        "times": times,
    }


async def lake(client: httpx.AsyncClient) -> dict:
    since = datetime.now(UTC) - timedelta(hours=28)
    response = await client.post(
        FOEN,
        json={
            "query": LEVEL_QUERY,
            "variables": {"since": since.strftime("%Y-%m-%dT%H:%M:%SZ")},
        },
    )
    return parse_levels(response.raise_for_status().json(), _live_levels)
