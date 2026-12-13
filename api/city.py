"""Short, cacheable requests for the hosted viewer. Docker keeps its SSE worker."""

import asyncio
import time
from collections import defaultdict

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse

from server import main, radar

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
locks = defaultdict(asyncio.Lock)
refresh_at = {}
attempts = defaultdict(int)
WEATHER_MAPS = {"radar", "clouds"}


async def refresh(key, client):
    """Coalesce concurrent readers. Honour per-source TTLs and provider backoff."""
    feed = main.hub.feeds[key]
    if not feed.enabled:
        return
    async with locks[key]:
        if time.monotonic() < refresh_at.get(key, 0):
            return
        state = main.hub.state[key]
        try:
            async with asyncio.timeout(15 if key in WEATHER_MAPS else 7):
                data = await feed.fetch(client)
            if not 0 < data["at"] < time.time() + 120:
                raise ValueError("timestamp")
            ttl = data.get("ttl", 0)
            if type(ttl) not in (int, float) or not 0 <= ttl <= 604800:
                raise ValueError("ttl")
            delay = max(feed.interval, ttl)
            if key in WEATHER_MAPS:
                data = radar.portable(data)
            if not data.get("static"):
                state["success"] = int(time.time())
            state.update(data=data, error=None)
            attempts[key] = 0
        except Exception as exc:  # noqa: BLE001 - isolate and redact provider failures
            attempts[key] += 1
            delay = main.retry(feed, attempts[key], exc)
            state["error"] = main.failure(exc)
        refresh_at[key] = time.monotonic() + delay


async def update(keys):
    due = [
        k
        for k in keys
        if time.monotonic() >= refresh_at.get(k, 0) and main.hub.feeds[k].enabled
    ]
    if not due:
        return
    async with httpx.AsyncClient(
        follow_redirects=True,
        timeout=httpx.Timeout(8, connect=4),
        headers={"User-Agent": "LausanneLive/3.2 (regional public data viewer)"},
    ) as client:
        await asyncio.gather(*(refresh(key, client) for key in due))


def cache(response, seconds):
    response.headers["Cache-Control"] = "public, max-age=0, must-revalidate"
    response.headers["Vercel-CDN-Cache-Control"] = f"public, max-age={seconds}"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@app.get("/api/{operation}")
async def handle(request: Request, operation: str):
    # The proxy can preserve the original path or expose the function path.
    if operation == "city":
        operation = request.query_params.get("op", "")
    if operation == "routes":
        return cache(main.routes(), 3600)
    if operation == "cameras":
        return cache(JSONResponse(main.webcam_list()), 300)
    if operation in ("snapshot", "weather", "health"):
        keys = main.hub.feeds.keys()
        if operation == "snapshot":
            keys = keys - WEATHER_MAPS
        elif operation == "weather":
            keys = WEATHER_MAPS
        await update(keys)
        if operation == "health":
            return cache(JSONResponse(main.health()), 20)
        result = main.snapshot()
        result["sources"] = {k: v for k, v in result["sources"].items() if k in keys}
        result["active"] = sum(s["live"] for s in result["sources"].values())
        return cache(JSONResponse(result), 240 if operation == "weather" else 25)
    if operation in ("departures", "journey"):
        key = request.query_params.get("id", "")
        if operation == "journey" and not 0 < len(key) <= 220:
            raise HTTPException(422, "Missing service identifier")
        await update(["transit"])
        service = (
            await main.journey(key)
            if operation == "journey"
            else await main.departures()
        )
        return cache(service, 8 if operation == "journey" else 15)
    raise HTTPException(404)
