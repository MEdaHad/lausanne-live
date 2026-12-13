"""Deterministic tests. Network fixtures here never reach the live server."""

import json
import sqlite3
from contextlib import closing
from datetime import UTC, date, datetime
from email.utils import formatdate
from itertools import pairwise
from pathlib import Path
from types import SimpleNamespace
from zipfile import ZipFile

import httpx
import pytest
from google.transit import gtfs_realtime_pb2 as rt

from scripts.gtfs_import import prepare, seconds
from server import transport as t
from server.transport_gtfs import day_origin, decode


def test_optional_regional_database_is_usable_when_installed():
    path = Path("data/gtfs.sqlite")
    if not path.is_file():
        pytest.skip("Local direct GTFS index not installed")
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        assert db.execute("PRAGMA quick_check").fetchone() == ("ok",)
        assert db.execute("SELECT version FROM feed").fetchone()[0]
        modes = {v[0] for v in db.execute("SELECT DISTINCT kind FROM trips")}
        assert modes == {"train", "metro", "bus", "boat"}


def test_surveyed_routes_match_named_stops():
    routes = json.loads(t.ROUTE_FILE.read_text(encoding="utf8"))["routes"]
    line = next(r for r in routes if r["relation"] == 79743)
    points = {s["id"]: line["line"][s["index"]] for s in line["stops"]}
    assert len(points) == 14
    assert t.distance(points["8592086"], [6.626638, 46.50747]) < 35
    assert t.distance(points["8592050"], [6.629657, 46.517603]) < 110
    assert t.distance(points["8591818"], [6.630573, 46.52057]) < 110
    for kind, ref, a, b in [
        ("bus", "2", "8592086", "8591986"),
        ("boat", "N1", "8501075", "1401730"),
        ("train", "R20", "8501181", "8501160"),
        ("metro", "m1", "8501213", "8501214"),
    ]:
        assert (kind, ref, a, b) in t._routes()


def test_known_alignment_interpolates_by_distance_and_rejects_bad_pairs():
    a = {"id": "8592086", "departure": 100}
    b = {"id": "8592061", "arrival": 160}
    path = t.segment("metro", "m2", a, b)
    assert len(path) > 2 and all(p[0] < q[0] for p, q in pairwise(path))
    x, y, h = t.interpolate(path, 130)
    assert 46.507 < y < 46.51 and 6.626 < x < 6.628 and 0 <= h < 360
    with pytest.raises(ValueError):
        t.interpolate(path, 161)
    assert t.segment("metro", "m2", a, {**b, "arrival": 104}) is None
    assert t.segment("metro", "m2", a, {**b, "id": "8501120"}) is None
    assert t.segment("metro", "m1", a, b) is None


def test_next_stops_keep_their_arrival_times_through_a_dwell():
    def call(key, arrival, departure):
        return {
            "id": key,
            "name": key,
            "arrival": arrival,
            "departure": departure,
            "predArrival": True,
            "predDeparture": True,
        }

    trip = {
        "calls": [
            call("8592086", None, 100),
            call("8592061", 160, 180),
            call("8592028", 240, None),
        ],
        "kind": "metro",
        "ref": "m2",
        "id": "m2-test",
        "name": "m2",
        "direction": "Croisettes",
        "at": 110,
    }
    obj = t.moving(trip, 110)
    assert obj["calls"] == [[160, "8592061"], [240, "8592028"]]
    assert t.interpolate(obj["path"], 165)[:2] == t.interpolate(obj["path"], 174)[:2]


def journey(at, cancelled=False, predicted=True):
    station = {
        "id": "8592086",
        "name": "Ouchy",
        "coordinate": {"x": 46.50747, "y": 6.626638},
    }
    stop = {
        "station": station,
        "departureTimestamp": at - 60,
        "prognosis": {
            "departure": datetime.fromtimestamp(at, UTC).isoformat()
            if predicted
            else None
        },
    }
    end = {
        "station": {"id": "8592061", "name": "Jordils"},
        "arrivalTimestamp": at,
        "prognosis": {
            "arrival": datetime.fromtimestamp(at + 60, UTC).isoformat()
            if predicted
            else None
        },
    }
    return {
        "station": station,
        "stationboard": [
            {
                "stop": stop,
                "passList": [stop, end],
                "category": "M",
                "categoryCode": 9,
                "number": "2",
                "operator": "TL",
                "to": "Croisettes",
                "trip": {"id": "a", "date": "2026-12-13"},
                "cancelled": cancelled,
            }
        ],
    }


def test_skips_cancelled_and_does_not_fabricate_predictions():
    at = 1797175600
    _, trip, removed = t.parse_board(journey(at, cancelled=True), at + 12, "8592086")
    assert not trip and "2026-12-13/a" in removed
    board, _, _ = t.parse_board(journey(at), at - 5, "8592086")
    assert board["departures"][0]["delay"] == 1
    for predicted, label in ((False, "scheduled"), (True, "estimated")):
        stamp = at + 15 if predicted else at - 45
        _, trips, _ = t.parse_board(journey(at, predicted=predicted), stamp, "8592086")
        assert t.moving(trips[0], stamp)["status"] == label
        assert t.moving(trips[0], at + 61) is None


@pytest.mark.asyncio
async def test_shared_station_fetch_survives_partial_outages_and_backs_off(monkeypatch):
    monkeypatch.delenv("SWISS_GTFS_TOKEN", raising=False)

    def fake(request):
        now = int(t.time.time())
        key = request.url.params["id"]
        if key == "8592086":
            return httpx.Response(
                200,
                headers={"date": formatdate(now, usegmt=True)},
                json=journey(now - 5),
            )
        if key == "8501120":
            return httpx.Response(429, headers={"retry-after": "420"})
        return httpx.Response(502)

    async with httpx.AsyncClient(transport=httpx.MockTransport(fake)) as client:
        snapshot = await t.transit(client)
    assert snapshot["live"] and snapshot["items"][0]["name"] == "m2"
    assert "8501120" in snapshot["missing"]
    assert snapshot["ttl"] == 420 and len(snapshot["boards"]) == 1
    assert "static" not in snapshot and "outage" not in snapshot


def test_air_uses_geometric_height_time_and_never_exposes_raw_ids():
    ac = {
        "hex": "xyz",
        "type": "adsb_icao",
        "category": "A3",
        "flight": "ABC123",
        "alt_geom": 10000,
        "alt_baro": 9000,
        "seen_pos": 1.5,
        "lat": 46.5,
        "lon": 6.64,
        "track": 120,
        "true_heading": 125,
        "gs": 360,
    }
    stamp = 1797175662
    rejected = [
        {"dbFlags": 8},
        {"dbFlags": 4},
        {"dbFlags": 1},
        {"alt_geom": None},
        {"alt_geom": 0},
        {"lon": 13},
        {"seen_pos": 150},
        {"category": "A1"},
    ]
    sample = {"now": stamp * 1000, "ac": [ac, *[{**ac, **bad} for bad in rejected]]}
    items = t.parse_air(sample, stamp)["items"]
    assert (
        len(items) == 1 and items[0]["altitude"] == 3048 and items[0]["at"] == stamp - 2
    )
    assert items[0]["heading"] == 125 and items[0]["track"] == 120
    assert all(secret not in json.dumps(items) for secret in ("ABC123", "xyz"))
    with pytest.raises(ValueError, match="outdated"):
        t.parse_air(sample, stamp + 72)


def test_gtfs_service_date_beyond_midnight_and_dst():
    assert seconds("25:01:02") == 90062
    start = day_origin(date(2026, 12, 13))
    assert (
        datetime.fromtimestamp(start + seconds("25:01:02"), t.CH).isoformat()
        == "2026-12-14T01:01:02+01:00"
    )
    for day, offset in ((date(2026, 3, 29), "+02:00"), (date(2026, 10, 25), "+01:00")):
        local = datetime.fromtimestamp(day_origin(day) + seconds("05:00:00"), t.CH)
        assert local.isoformat() == day.isoformat() + "T05:00:00" + offset


@pytest.fixture
def feed(tmp_path):
    path = tmp_path / "gtfs.zip"
    with ZipFile(path, "w") as z:
        z.writestr("feed_info.txt", "feed_version\n20261210\n")
        z.writestr(
            "calendar.txt",
            "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nA,1,1,1,1,1,1,1,20261213,20271211\n",
        )
        z.writestr(
            "calendar_dates.txt", "service_id,date,exception_type\nA,20261214,2\n"
        )
        z.writestr(
            "routes.txt", "route_id,agency_id,route_short_name,route_desc\nr,151,M2,M\n"
        )
        z.writestr(
            "stops.txt", "stop_id,stop_name,didok\ns,Ouchy,8592086\ne,Jordils,8592061\n"
        )
        z.writestr(
            "trips.txt", "trip_id,route_id,service_id,trip_headsign\na,r,A,Croisettes\n"
        )
        z.writestr(
            "stop_times.txt",
            "trip_id,arrival_time,departure_time,stop_id,stop_sequence\na,25:00:00,25:00:00,s,1\na,25:01:00,25:01:00,e,2\n",
        )
    db = tmp_path / "region.sqlite"
    prepare(path, db)
    now = day_origin(date(2026, 12, 13)) + seconds("25:00:40")
    message = rt.FeedMessage()
    message.header.gtfs_realtime_version = "2.0"
    message.header.feed_version = "20261210"
    message.header.timestamp = now
    update = message.entity.add(id="sample").trip_update
    update.trip.trip_id = "a"
    update.trip.start_date = "20261213"
    update.stop_time_update.add(stop_sequence=1, stop_id="s").departure.delay = 30
    return now, db, message, update


def test_direct_join_propagation_cancellation_and_calendar(feed):
    now, db, message, update = feed
    trips, _, _ = decode(message.SerializeToString(), db, now)
    trip = trips["2026-12-13/a"]
    assert trip["calls"][0]["departure"] == now - 10
    assert trip["calls"][1]["arrival"] == now + 50
    assert t.moving(trip, now)["status"] == "estimated"
    update.trip.start_date = "20261214"
    assert not decode(message.SerializeToString(), db, now)[0]
    update.trip.start_date = "20261213"
    update.trip.schedule_relationship = rt.TripDescriptor.CANCELED
    assert decode(message.SerializeToString(), db, now)[1] == {"2026-12-13/a"}


def test_direct_feed_skipped_stop_mismatch_and_age(feed):
    now, db, message, update = feed
    update.stop_time_update.add(
        stop_sequence=2,
        stop_id="e",
        schedule_relationship=rt.TripUpdate.StopTimeUpdate.SKIPPED,
    )
    trips, _, _ = decode(message.SerializeToString(), db, now)
    assert t.moving(trips["2026-12-13/a"], now) is None
    update.stop_time_update[0].stop_id = "bad"
    assert not decode(message.SerializeToString(), db, now)[0]
    with pytest.raises(ValueError, match="current"):
        decode(message.SerializeToString(), db, now + 3600)
    message.header.feed_version = "other"
    with pytest.raises(ValueError, match="mismatch"):
        decode(message.SerializeToString(), db, now)


@pytest.mark.asyncio
async def test_full_board_outage_never_counts_local_timetable_as_live(
    feed, monkeypatch
):
    now, db, _, _ = feed
    monkeypatch.delenv("SWISS_GTFS_TOKEN", raising=False)
    monkeypatch.setenv("GTFS_DB", str(db))
    clock = SimpleNamespace(time=lambda: now)
    monkeypatch.setattr(t, "time", clock)
    async with httpx.AsyncClient(
        transport=httpx.MockTransport(lambda request: httpx.Response(504))
    ) as client:
        snapshot = await t.transit(client)
        assert snapshot["static"] and not snapshot["live"]
        assert (
            snapshot["outage"] == "HTTP 504" and snapshot["feedVersion"] == "20261210"
        )
        assert snapshot["items"][0]["id"] == "2026-12-13/a"
        assert snapshot["items"][0]["status"] == "scheduled"
        clock.time = lambda: now - 100
        departure = (await t.transit(client))["boards"][0]["departures"][0]
        assert departure["status"] == "scheduled" and departure["delay"] is None
        assert departure["at"] == now - 40
        clock.time = lambda: now + 86400
        # Next service day is excluded by calendar_dates. Never recycle yesterday.
        skipped = await t.transit(client)
        assert not skipped["items"]
        assert skipped["boards"][0]["departures"][0]["id"] == "2026-12-15/a"
        clock.time = lambda: now + 370 * 86400
        with pytest.raises(httpx.HTTPStatusError):
            await t.transit(client)
        monkeypatch.setenv("GTFS_DB", str(db.with_name("absent.sqlite")))
        with pytest.raises(httpx.HTTPStatusError):
            await t.transit(client)


@pytest.mark.asyncio
async def test_direct_feed_can_replace_scheduled_position_during_board_outage(
    feed, monkeypatch
):
    now, db, message, update = feed
    monkeypatch.setenv("GTFS_DB", str(db))
    monkeypatch.setenv("SWISS_GTFS_TOKEN", "fixture")
    monkeypatch.setattr(t, "time", SimpleNamespace(time=lambda: now))

    def dispatch(request):
        if request.url.host == "api.opentransportdata.swiss":
            return httpx.Response(200, content=message.SerializeToString())
        raise httpx.ConnectError("not exposed")

    async with httpx.AsyncClient(transport=httpx.MockTransport(dispatch)) as client:
        snapshot = await t.transit(client)
        assert snapshot["outage"] == "network" and snapshot["direct"] == "ok"
        assert snapshot["live"] and not snapshot["static"]
        assert [r["status"] for r in snapshot["items"]] == ["estimated"]
        update.trip.schedule_relationship = rt.TripDescriptor.CANCELED
        snapshot = await t.transit(client)
        assert not snapshot["items"] and not snapshot["live"]
