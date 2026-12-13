"""Sample only the contracted TomTom segments. Never extrapolate road coverage."""

import asyncio
import os
import time

URL = "https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/16/json"
PROBES = {
    "A1": (46.5480747, 6.5686331),
    "A9": (46.5425089, 6.6491435),
    "Maladière": (46.5170965, 6.6044),
    "Avenue de Rhodanie": (46.5103146, 6.6192624),
    "Avenue d’Ouchy": (46.5108393, 6.6288126),
    "Chauderon": (46.52338, 6.6254162),
    "Saint-François": (46.5195509, 6.6326174),
}


def parse(segment, name, at):
    points = [
        [v["longitude"], v["latitude"]] for v in segment["coordinates"]["coordinate"]
    ]
    free = segment.get("freeFlowSpeed")
    speed = segment.get("currentSpeed")
    closed = segment.get("roadClosure", False)
    if len(points) < 2 or not all(6.4 < x < 6.9 and 46.4 < y < 46.7 for x, y in points):
        raise ValueError("coverage")
    if not closed and (not free or free < 0 or speed is None or speed < 0):
        raise ValueError("speed")
    ratio = 0 if closed else speed / free
    lon, lat = points[len(points) // 2]
    return {
        "id": "flow-" + name,
        "name": name,
        "lon": lon,
        "lat": lat,
        "at": at,
        "points": points,
        "free": free,
        "speed": speed,
        "ratio": ratio,
        "closed": closed,
        "confidence": segment.get("confidence"),
    }


async def traffic(client):
    async def get(name, point):
        response = await client.get(
            URL,
            params={
                "point": ",".join(map(str, point)),
                "unit": "KMPH",
                "key": os.environ["TOMTOM_KEY"],
            },
            follow_redirects=False,
        )
        response.raise_for_status()
        return parse(response.json()["flowSegmentData"], name, int(time.time()))

    results = await asyncio.gather(
        *(get(n, p) for n, p in PROBES.items()), return_exceptions=True
    )
    items = [s for s in results if isinstance(s, dict)]
    if not items:
        raise next(e for e in results if isinstance(e, Exception))
    return {
        "at": max(s["at"] for s in items),
        "items": items,
        "missing": len(PROBES) - len(items),
    }
