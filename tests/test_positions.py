"""All coordinates and responses below are local test fixtures."""

import asyncio
import sqlite3
from contextlib import closing
from datetime import UTC, datetime
from types import SimpleNamespace

import httpx
import pytest
from google.transit import gtfs_realtime_pb2 as rt

from server import positions

NOW = int(datetime(2026, 12, 13, 0, 5, tzinfo=UTC).timestamp())
URL = "https://operator.example/positions"
KEY = "2026-12-13/trip-2"


@pytest.fixture
def database(tmp_path):
    path = tmp_path / "timetable.sqlite"
    with closing(sqlite3.connect(path)) as db:
        db.executescript("""
            CREATE TABLE feed(version);
            INSERT INTO feed VALUES ('release');
            CREATE TABLE trips(id,route,service);
            INSERT INTO trips VALUES ('trip-2','tl-2','daily');
            CREATE TABLE calendar(service,first,last,days);
            INSERT INTO calendar VALUES ('daily','20261201','20261231','1111111');
            CREATE TABLE exceptions(service,day,runs);
        """)
    return path


@pytest.fixture
def feed():
    message = rt.FeedMessage()
    message.header.gtfs_realtime_version = "2.0"
    message.header.feed_version = "release"
    message.header.timestamp = NOW
    v = message.entity.add(id="one").vehicle
    v.trip.trip_id = "trip-2"
    v.trip.start_date = "20261213"
    v.trip.route_id = "tl-2"
    v.timestamp = NOW - 3
    v.position.latitude = 46.517
    v.position.longitude = 6.63
    v.position.speed = 0
    v.position.bearing = 275
    v.current_stop_sequence = 3
    v.current_status = rt.VehiclePosition.STOPPED_AT
    return message


def decode(feed, database):
    return positions._decode(feed.SerializeToString(), database, NOW)


def test_exact_service_day_and_overnight(database, feed):
    v = feed.entity[0].vehicle
    status, fixes = decode(feed, database)
    assert status == "ok"
    assert fixes == {
        KEY: {
            "lon": pytest.approx(6.63),
            "lat": pytest.approx(46.517),
            "at": NOW - 3,
            "heading": 275,
            "speed": 0,
            "stopped": True,
        }
    }
    v.trip.start_date = "20261212"
    v.position.ClearField("speed")
    v.ClearField("current_status")
    v.position.bearing = float("inf")
    _, fixes = decode(feed, database)
    assert set(fixes) == {"2026-12-12/trip-2"}
    assert set(next(iter(fixes.values()))) == {"lon", "lat", "at"}
    with closing(sqlite3.connect(database)) as db:
        db.execute("INSERT INTO exceptions VALUES ('daily','20261212',0)")
        db.commit()
    assert not decode(feed, database)[1]


@pytest.mark.parametrize(
    "field,value",
    [
        ("vehicle.trip.trip_id", "other"),
        ("vehicle.trip.route_id", "tl-1"),
        ("vehicle.trip.start_date", ""),
        ("vehicle.trip.start_date", "20261211"),
        ("vehicle.trip.start_date", "20261214"),
        ("vehicle.trip.start_date", "20261232"),
        ("vehicle.trip.schedule_relationship", rt.TripDescriptor.CANCELED),
        ("vehicle.position.latitude", float("nan")),
        ("vehicle.position.longitude", 0),
        ("vehicle.timestamp", NOW + 1),
        ("vehicle.timestamp", NOW - 46),
        ("is_deleted", True),
    ],
)
def test_invalid_fix_omitted(database, feed, field, value):
    obj = feed.entity[0]
    *parents, name = field.split(".")
    for parent in parents:
        obj = getattr(obj, parent)
    setattr(obj, name, value)
    assert not decode(feed, database)[1]


def test_no_time_substitution_or_ambiguous_match(database, feed):
    feed.entity[0].vehicle.ClearField("timestamp")
    assert not decode(feed, database)[1]
    feed.entity[0].vehicle.timestamp = NOW
    feed.entity.add(id="two").vehicle.CopyFrom(feed.entity[0].vehicle)
    assert not decode(feed, database)[1]


def test_invalid_snapshots(database, feed):
    feed.header.timestamp = NOW - 46
    assert decode(feed, database) == ("stale", {})
    feed.header.timestamp = NOW
    feed.header.feed_version = "another"
    with pytest.raises(ValueError):
        decode(feed, database)
    feed.header.feed_version = "release"
    feed.header.incrementality = rt.FeedHeader.DIFFERENTIAL
    with pytest.raises(ValueError):
        decode(feed, database)


def test_no_trip_updates_as_position_feed(database, feed):
    feed.entity[0].ClearField("vehicle")
    feed.entity[0].trip_update.trip.trip_id = "trip-2"
    with pytest.raises(ValueError):
        decode(feed, database)


@pytest.fixture
def clock(monkeypatch):
    instant = [NOW]
    monkeypatch.setattr(
        positions,
        "time",
        SimpleNamespace(time=lambda: instant[0], monotonic=lambda: instant[0]),
    )
    return instant


@pytest.mark.asyncio
async def test_throttling_cache_expiry_and_error_recovery(clock, database, feed):
    requests = []
    feed.entity[0].vehicle.timestamp = NOW - 44

    async def get(request):
        requests.append(request)
        if len(requests) == 2:
            return httpx.Response(429, headers={"Retry-After": "60"})
        if len(requests) == 3:
            feed.header.timestamp = clock[0]
            feed.entity[0].vehicle.timestamp = clock[0]
        return httpx.Response(200, content=feed.SerializeToString())

    source = positions.PositionFeed(
        URL, "position-key", database, transport=httpx.MockTransport(get)
    )
    results = await asyncio.gather(*(source.snapshot() for _ in range(8)))
    assert len(requests) == 1
    assert requests[0].headers["authorization"] == "Bearer position-key"
    assert all(status == "ok" and KEY in data for status, data in results)
    clock[0] += 2
    assert await source.snapshot() == ("stale", {})
    clock[0] += 13
    assert await source.snapshot() == ("unavailable", {})
    clock[0] += 59
    assert await source.snapshot() == ("unavailable", {})
    assert len(requests) == 2
    clock[0] += 1
    assert KEY in (await source.snapshot())[1]


@pytest.mark.asyncio
async def test_safe_configuration_and_redirects(clock, database):
    requests = []

    def get(request):
        requests.append(request)
        if len(requests) == 1:
            return httpx.Response(307, headers={"Location": "https://other.example/"})
        return httpx.Response(200, content=b"bad payload")

    def source(url):
        return positions.PositionFeed(
            url, "", database, transport=httpx.MockTransport(get)
        )

    assert await source("").snapshot() == ("off", {})
    for url in (
        "http://insecure.example/",
        URL + "?key=test",
        "https://user:key@host/",
    ):
        assert await source(url).snapshot() == ("unavailable", {})
    assert not requests
    assert await source(URL).snapshot() == ("unavailable", {})
    assert len(requests) == 1
    assert "authorization" not in requests[0].headers
    assert await source(URL).snapshot() == ("unavailable", {})
