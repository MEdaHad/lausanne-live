"""Optional operator-provided GTFS-RT positions for scheduled Lausanne trips."""

import asyncio
import os
import sqlite3
import time
from contextlib import closing
from datetime import date, datetime
from email.utils import parsedate_to_datetime
from pathlib import Path

import httpx
from google.protobuf.message import DecodeError
from google.transit import gtfs_realtime_pb2 as rt

from .transport_gtfs import CH, runs

MAX_AGE = 45
POLL_SECONDS = 15
MAX_BYTES = 12 * 1024 * 1024


def _read_fix(vehicle):
    point = vehicle.position
    if not (
        6.52 <= point.longitude <= 6.73
        and 46.47 <= point.latitude <= 46.59
        and vehicle.HasField("timestamp")
    ):
        return None
    fix = {"lon": point.longitude, "lat": point.latitude, "at": vehicle.timestamp}
    if point.HasField("bearing") and 0 <= point.bearing < 360:
        fix["heading"] = point.bearing
    if point.HasField("speed") and 0 <= point.speed <= 120:
        fix["speed"] = point.speed
    if vehicle.HasField("current_status") and vehicle.HasField("current_stop_sequence"):
        fix["stopped"] = vehicle.current_status == vehicle.STOPPED_AT
    return fix


def _decode(raw, db_path, now):
    feed = rt.FeedMessage.FromString(raw)
    header = feed.header
    if not feed.IsInitialized() or header.incrementality != rt.FeedHeader.FULL_DATASET:
        raise ValueError("Expected a full GTFS-RT snapshot")
    if not 0 <= now - header.timestamp <= MAX_AGE:
        return "stale", {}
    if feed.entity and not any(e.HasField("vehicle") for e in feed.entity):
        raise ValueError("Expected VehiclePositions")
    today = datetime.fromtimestamp(now, CH).date()
    fixes, seen = {}, set()
    expired = False
    with closing(sqlite3.connect(db_path.as_uri() + "?mode=ro", uri=True)) as db:
        if header.feed_version and db.execute(
            "SELECT version FROM feed"
        ).fetchone() != (header.feed_version,):
            raise ValueError("Different timetable release")
        for entity in feed.entity:
            if not entity.HasField("vehicle"):
                continue
            vehicle = entity.vehicle
            trip = vehicle.trip
            if (
                not trip.trip_id
                or len(trip.start_date) != 8
                or not trip.start_date.isdigit()
            ):
                continue
            try:
                day = date.fromisoformat(trip.start_date)
            except ValueError:
                continue
            # The service day of an overnight trip can be yesterday.
            if (today - day).days not in (0, 1):
                continue
            key = f"{day.isoformat()}/{trip.trip_id}"
            if key in seen:
                fixes.pop(key, None)
                continue
            seen.add(key)
            if entity.is_deleted or trip.schedule_relationship != trip.SCHEDULED:
                continue
            fix = _read_fix(vehicle)
            if not fix:
                continue
            row = db.execute(
                "SELECT route,service FROM trips WHERE id=?", (trip.trip_id,)
            ).fetchone()
            if (
                not row
                or (trip.route_id and row[0] != trip.route_id)
                or not runs(db, row[1], day)
            ):
                continue
            if not 0 <= now - fix["at"] <= MAX_AGE:
                expired = True
                continue
            fixes[key] = fix
    return ("stale" if expired and not fixes else "ok"), fixes


def _backoff(value):
    try:
        seconds = (
            int(value)
            if value.isdecimal()
            else parsedate_to_datetime(value).timestamp() - time.time()
        )
        return max(POLL_SECONDS, seconds)
    except (TypeError, ValueError, OverflowError, OSError):
        return POLL_SECONDS


class PositionFeed:
    def __init__(self, url, token, db_path, *, transport=None):
        self.url = url
        self.token = token
        self.db_path = db_path
        self.transport = transport
        self.lock = asyncio.Lock()
        self.next_poll = 0.0
        self.status = "off"
        self.fixes = {}

    async def _poll(self):
        url = httpx.URL(self.url)
        if (
            url.scheme != "https"
            or not url.host
            or url.userinfo
            or url.query
            or url.fragment
            or not self.token.isascii()
            or not self.token.isprintable()
            or not self.db_path.is_file()
        ):
            return "unavailable", {}
        headers = {"Accept": "application/x-protobuf, application/octet-stream"}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        async with (
            httpx.AsyncClient(
                transport=self.transport,
                follow_redirects=False,
                trust_env=False,
                timeout=4,
            ) as client,
            client.stream("GET", url, headers=headers) as response,
        ):
            if response.status_code in {429, 503}:
                delay = _backoff(response.headers.get("Retry-After", ""))
                self.next_poll = time.monotonic() + delay
            response.raise_for_status()
            raw = bytearray()
            async for part in response.aiter_bytes(chunk_size=65536):
                if len(raw) + len(part) > MAX_BYTES:
                    return "unavailable", {}
                raw.extend(part)
        return await asyncio.to_thread(
            _decode, bytes(raw), self.db_path, int(time.time())
        )

    async def snapshot(self):
        if not self.url:
            return "off", {}
        async with self.lock:
            if time.monotonic() >= self.next_poll:
                self.next_poll = time.monotonic() + POLL_SECONDS
                try:
                    async with asyncio.timeout(6):
                        self.status, self.fixes = await self._poll()
                except (
                    httpx.HTTPError,
                    httpx.InvalidURL,
                    TimeoutError,
                    DecodeError,
                    ValueError,
                    OSError,
                    sqlite3.Error,
                    IndexError,
                    TypeError,
                    OverflowError,
                ):
                    self.status, self.fixes = "unavailable", {}
            now = int(time.time())
            fresh = {
                key: fix.copy()
                for key, fix in self.fixes.items()
                if 0 <= now - fix["at"] <= MAX_AGE
            }
            if self.fixes and not fresh:
                return "stale", {}
            return self.status, fresh


_feed = PositionFeed(
    os.getenv("SWISS_VEHICLE_POSITIONS_URL", "").strip(),
    os.getenv("SWISS_VEHICLE_POSITIONS_TOKEN", "").strip(),
    Path(os.getenv("GTFS_DB", "data/gtfs.sqlite")).resolve(),
)


async def snapshot():
    """Return feed health and fixes keyed by ISO service day and exact trip ID."""
    return await _feed.snapshot()
