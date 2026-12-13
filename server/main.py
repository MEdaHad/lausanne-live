"""One ASGI worker owns polling and broadcasts independent snapshots."""

import asyncio
import json
import logging
import os
import time
from collections.abc import Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass
from email.utils import parsedate_to_datetime
from pathlib import Path

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

load_dotenv()
from . import bikes, cameras, journeys, positions, traffic, transport, weather

log = logging.getLogger("uvicorn.error")
logging.getLogger("httpx").setLevel(logging.WARNING)
BASE = "https://opendatadocs.meteoswiss.ch/"
DATA = "https://data.geo.admin.ch/api/stac/v1/collections/ch.meteoschweiz.ogd-"
MOBILITY = "https://data.opentransportdata.swiss/en/dataset/sharedmobility"


@dataclass(frozen=True)
class Feed:
    fetch: Callable
    provider: str
    docs: str
    endpoint: str
    interval: int
    limit: int
    area: str
    license: str
    parser: str
    auth: str = "open"
    enabled: bool = True
    kind: str = "measured"
    uses: str = "display"


def registry():
    return {
        "lexplore": Feed(
            weather.lexplore,
            "LéXPLORE · Pully",
            "https://github.com/LeXPLORE-Platform/thermister-chain#data",
            weather.LEXPLORE,
            600,
            5400,
            "Pully",
            "Bouffard et al. · CC BY 4.0",
            "Datalakes L2 JSON",
        ),
        "station": Feed(
            weather.station,
            "MétéoSuisse · Pully",
            BASE + "a-data-groundbased/a1-automatic-weather-stations",
            weather.PUY,
            600,
            1800,
            "Pully",
            "OGD · MeteoSwiss",
            "SMN CSV",
        ),
        "lake": Feed(
            weather.lake,
            "OFEV · St-Prex 2027",
            "https://data.bafu.admin.ch/en/dataproduct-water-observations",
            weather.FOEN,
            600,
            2400,
            "Léman",
            "OFEV / FOEN · BY",
            "GraphQL W",
        ),
        "transit": Feed(
            transport.transit,
            "opentransportdata.swiss",
            "https://transport.opendata.ch/docs.html",
            transport.BOARD_URL,
            60,
            130,
            "Lausanne · CGN",
            "SKI · BY / OSM ODbL",
            "Stationboard + GTFS-RT",
            "optional",
            kind="estimated",
        ),
        "radar": Feed(
            weather.radar,
            "MétéoSuisse · PRECIP",
            BASE + "d-radar-data/d1-precipitation-radar-products",
            DATA + "radar-precip",
            300,
            1200,
            "Léman",
            "OGD · MeteoSwiss",
            "ODIM HDF5",
        ),
        "clouds": Feed(
            weather.clouds,
            "MétéoSuisse · NPROLOHS",
            BASE + "e-forecast-data/e4-local-forecast-data",
            DATA + "local-forecasting",
            3600,
            9000,
            "Léman",
            "OGD · MeteoSwiss",
            "STAC CSV",
            kind="forecast",
        ),
        "air": Feed(
            transport.aircraft,
            "adsb.lol",
            "https://www.adsb.lol/docs/open-data/api",
            transport.AIR_URL,
            transport.AIR_INTERVAL,
            45,
            "Lausanne ± 20 NM",
            "ODbL 1.0",
            "ADS-B JSON",
            "optional",
        ),
        "bikes": Feed(
            bikes.bikes,
            "Donkey Republic · EPFL",
            bikes.CAMPUS,
            bikes.CAMPUS,
            120,
            900,
            "EPFL",
            "CC0 1.0",
            "GBFS 3",
        ),
        "lime": Feed(
            bikes.lime,
            "Lime · Lausanne Région",
            MOBILITY,
            bikes.DIRECTORY,
            600,
            900,
            "Lausanne Région",
            "SKI · BY",
            "GBFS 2.3",
        ),
        "traffic": Feed(
            traffic.traffic,
            "TomTom",
            "https://developer.tomtom.com/traffic-api/documentation/tomtom-maps/v1/traffic-flow/flow-segment-data",
            traffic.URL,
            300,
            360,
            "A1 / A9 · Lausanne",
            "© TomTom",
            "Flow v4",
            "key",
            bool(os.getenv("TOMTOM_KEY"))
            and os.getenv("TOMTOM_DISPLAY_ALLOWED") == "true",
            uses="licensed",
        ),
    }


def failure(exc):
    # Never expose query credentials, error response text or stack traces.
    if isinstance(exc, httpx.HTTPStatusError):
        return f"HTTP {exc.response.status_code}"
    if isinstance(exc, (TimeoutError, httpx.TimeoutException)):
        return "timeout"
    if isinstance(exc, httpx.HTTPError):
        return "network"
    if type(exc) is LookupError:
        return "coverage"
    return "invalid"


def retry(feed, n, exc):
    delay = min(7200, feed.interval * 2 ** min(6, n - 1))
    if isinstance(exc, httpx.HTTPStatusError):
        raw = exc.response.headers.get("retry-after", "")
        if raw.isdigit():
            delay = max(delay, int(raw))
        elif raw:
            try:
                delay = max(
                    delay, int(parsedate_to_datetime(raw).timestamp() - time.time()) + 1
                )
            except (TypeError, ValueError, OverflowError):
                pass
    return delay


class Hub:
    def __init__(self, feeds):
        self.feeds = feeds
        self.state = {
            key: {
                "info": {k: v for k, v in vars(feed).items() if k != "fetch"},
                "success": None,
                "error": None if feed.enabled else "key",
                "data": None,
            }
            for key, feed in feeds.items()
        }
        self.events = set()

    def snapshot(self, now):
        result = {}
        for key, s in self.state.items():
            data = s["data"]
            feed = self.feeds[key]
            stale = bool(data and now - data["at"] > feed.limit)
            status = s["error"] or (
                "loading" if data is None else "stale" if stale else "ok"
            )
            if status == "ok" and data.get("outage") and not data.get("live"):
                status = data["outage"]
            live = (
                status == "ok"
                and feed.kind != "forecast"
                and bool(data.get("live", True))
            )
            result[key] = {**s, "stale": stale, "status": status, "live": live}
        return {
            "now": now,
            "active": sum(s["live"] for s in result.values()),
            "sources": result,
        }

    async def poll(self, client, key):
        feed = self.feeds[key]
        n = 0
        board_attempt = 0
        board_retry_at = 0
        while True:
            try:
                offline = key == "transit" and time.time() < board_retry_at
                async with asyncio.timeout(70):
                    if offline:
                        data = await transport.transit(
                            client, self.state[key]["data"]["outage"]
                        )
                    else:
                        data = await feed.fetch(client)
                if not 0 < data["at"] < time.time() + 120:
                    raise ValueError("timestamp")
                json.dumps(data, allow_nan=False)
                ttl = data.get("ttl", 0)
                if type(ttl) not in (int, float) or not 0 <= ttl <= 604800:
                    raise ValueError("ttl")
                delay = max(feed.interval, ttl)
                if key == "transit" and data.get("outage"):
                    # Refresh timetable projections every minute even while backing off boards.
                    if not offline:
                        board_attempt = min(board_attempt + 1, 5)
                        board_retry_at = time.time() + max(
                            delay, min(600, 60 * 2 ** (board_attempt - 1))
                        )
                    delay = feed.interval
                elif key == "transit":
                    board_attempt = 0
                if not data.get("static"):
                    self.state[key]["success"] = int(time.time())
                self.state[key].update(data=data, error=None)
                n = 0
            except Exception as exc:  # noqa: BLE001 - isolate each provider's parser and redact secrets
                n += 1
                reason = failure(exc)
                log.warning("%s %s", key, reason)
                self.state[key]["error"] = reason
                delay = retry(feed, n, exc)
            for event in self.events:
                event.set()
            await asyncio.sleep(delay)


hub = Hub(registry())


@asynccontextmanager
async def lifespan(app):
    async with httpx.AsyncClient(
        timeout=httpx.Timeout(18, connect=6),
        follow_redirects=True,
        headers={"User-Agent": "LausanneLive/1.0 (regional public data viewer)"},
    ) as client:
        tasks = [
            asyncio.create_task(hub.poll(client, k))
            for k, f in hub.feeds.items()
            if f.enabled
        ]
        try:
            yield
        finally:
            for t in tasks:
                t.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(weather.router)


@app.middleware("http")
async def headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    response.headers["Content-Security-Policy"] = (
        "frame-ancestors 'self'; object-src 'none'; base-uri 'self'; frame-src "
        + (" ".join(sorted(cameras.APPROVED_ORIGINS)) or "'none'")
    )
    if request.url.path in (
        "/api/snapshot",
        "/api/cameras",
        "/api/stream",
        "/api/departures",
        "/api/journey",
    ):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/api/snapshot")
def snapshot():
    return hub.snapshot(int(time.time()))


@app.get("/api/health")
def health():
    data = snapshot()
    return {
        "active": data["active"],
        "now": data["now"],
        "sources": {
            k: {x: v[x] for x in ["status", "live", "success"]}
            for k, v in data["sources"].items()
        },
    }


def _journey_response(status, fixes, key):
    try:
        result = journeys.query(int(time.time()), status, fixes, key)
    except ValueError as exc:
        raise HTTPException(503, "Regional timetable unavailable") from exc
    if result is None:
        raise HTTPException(404, "Unknown service")
    return JSONResponse(result)


@app.get("/api/departures")
async def departures():
    status, fixes = await positions.snapshot()
    return await asyncio.to_thread(_journey_response, status, fixes, None)


@app.get("/api/journey")
async def journey(id: str):
    status, fixes = await positions.snapshot()
    return await asyncio.to_thread(_journey_response, status, fixes, id)


@app.get("/api/routes")
def routes():
    return FileResponse(transport.ROUTE_FILE, media_type="application/json")


@app.get("/api/cameras")
def webcam_list():
    return cameras.listings()


@app.get("/api/stream")
async def stream():
    async def send():
        event = asyncio.Event()
        hub.events.add(event)
        last = {}
        try:
            while True:
                event.clear()
                data = snapshot()
                changes = {k: v for k, v in data["sources"].items() if v != last.get(k)}
                last = data["sources"]
                data["sources"] = changes
                yield f"data: {json.dumps(data, separators=(',', ':'))}\n\n"
                try:
                    await asyncio.wait_for(event.wait(), timeout=10)
                except TimeoutError:
                    pass
        finally:
            hub.events.discard(event)

    return StreamingResponse(
        send(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no"}
    )


if Path("dist/index.html").exists():
    app.mount("/", StaticFiles(directory="dist", html=True), name="viewer")
