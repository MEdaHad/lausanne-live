"""Offline checks for regional service identity, times, predictions and map links."""

import json
import sqlite3
import zlib
from contextlib import closing
from datetime import date
from types import SimpleNamespace

import httpx
import pytest
from google.transit import gtfs_realtime_pb2 as rt

from server import journeys, main, transport
from server.transport_gtfs import day_origin, predicted_calls

KEY = "2026-12-13/.ojp-fixture"
BASE = day_origin(date(2026, 12, 13)) + 25 * 3600
ROWS = [
    [1, "a", "8592086", "Ouchy", 90000, 90000, True],
    [2, "b", "8592061", "Jordils", 90060, 90060, True],
    [3, "c", "8592028", "Délices", 90120, 90180, True],
]


@pytest.fixture(autouse=True)
def regional(tmp_path, monkeypatch):
    path = tmp_path / "regional.sqlite"
    with closing(sqlite3.connect(path)) as db:
        db.executescript("""
            CREATE TABLE feed(version);
            INSERT INTO feed VALUES('fixture');
            CREATE TABLE calendar(service, first, last, days);
            INSERT INTO calendar VALUES('A','20261213','20261215','1111111');
            CREATE TABLE exceptions(service, day, runs);
            INSERT INTO exceptions VALUES('A','20261214',0);
            CREATE TABLE trips(id, service, kind, ref, headsign, calls);
        """)
        db.execute(
            "INSERT INTO trips VALUES('.ojp-fixture','A','metro','m2','Croisettes',?)",
            (zlib.compress(json.dumps(ROWS).encode()),),
        )
        db.commit()
    monkeypatch.setenv("GTFS_DB", str(path))
    monkeypatch.setattr(journeys, "_snapshot", (0, {}, frozenset()))


def forecast(at, delay, station="8592086", scheduled=BASE):
    return {
        "at": at,
        "id": KEY,
        "calls": [
            {
                "id": station,
                "scheduledDeparture": scheduled,
                "departure": scheduled + delay,
                "predDeparture": True,
            }
        ],
    }


def test_departures_include_active_overnight_service_and_exceptions():
    now = BASE + 30
    listed = journeys.query(now, "off", {})
    assert listed["version"] == "fixture"
    assert [r["id"] for r in listed["items"]] == [KEY]
    assert journeys.query(BASE - 3601, "off", {})["items"] == []
    assert journeys.query(BASE - 3600, "off", {})["items"][0]["scheduled"] == BASE
    assert journeys.query(BASE + 86400, "off", {})["items"] == []
    assert journeys.query(now, "off", {}, KEY.replace("13/", "14/")) is None
    detail = journeys.query(now, "off", {}, KEY)
    assert detail["origin"] == "Ouchy" and detail["next"] == "Jordils"
    assert detail["status"] == "scheduled" and detail["delay"] is None
    a, b, c = detail["calls"]
    assert a["leg"][0] == [a["lon"], a["lat"]]
    assert b["leg"][0] == a["leg"][-1]
    assert b["arrival"] < b["departure"] == b["scheduledDeparture"] == BASE + 60
    assert b["smoothed"] and not b["predicted"]
    assert b["delay"] is None and b["predictedAt"] is None
    assert b["adjustedArrival"] == b["adjustedDeparture"] == BASE + 60
    assert detail["stops"] == detail["scheduledStops"]
    assert c["leg"] is None
    assert detail["stops"] == [
        ["Ouchy", BASE],
        ["Jordils", BASE + 60],
        ["Délices", BASE + 180],
    ]


def test_map_point_and_board_link_match_during_motion_and_dwell():
    board = {"departures": [{"id": KEY}, {"id": "absent"}]}
    for now in (BASE + 30, BASE + 53):
        markers = journeys.enrich(now, [board], [], "off", {})
        assert len(markers) == 1
        vehicle = markers[0]
        assert vehicle["matched"] and vehicle["id"] == KEY
        assert (
            board["departures"][0]["matched"] and not board["departures"][1]["matched"]
        )
        detail = journeys.query(now, "off", {}, KEY)
        assert [vehicle["lon"], vehicle["lat"]] == detail["point"]
        if now == BASE + 53:
            assert detail["point"] == detail["calls"][0]["leg"][-1]
            assert transport.interpolate(vehicle["path"], BASE + 58)[:2] == tuple(
                detail["point"]
            )
            assert transport.interpolate(vehicle["path"], BASE + 61)[:2] != tuple(
                detail["point"]
            )
    assert journeys.enrich(BASE + 121, [], [], "off", {}) == []


def test_forecasts_join_by_id_and_stop_time_then_expire():
    now = BASE + 25
    data = [forecast(now, 30), forecast(now, 400, "8592061", BASE + 61)]
    journeys.publish(now, data, {}, set(), set())
    run = journeys.query(now, "off", {}, KEY)
    assert run["source"] == "board" and run["delay"] == 30
    assert run["status"] == "estimated" and run["departure"] == BASE + 30
    assert run["arrival"] == BASE + 150 and run["calls"][0]["predicted"]
    second = run["calls"][1]
    assert not second["predicted"] and second["delay"] == 30
    assert second["predictedAt"] == now
    assert second["adjustedArrival"] == second["adjustedDeparture"] == BASE + 90
    assert second["arrival"] < second["adjustedArrival"]
    listing = journeys.query(now, "off", {})["items"][0]
    assert listing["scheduledStops"] == run["scheduledStops"]
    assert listing["scheduledStops"][1] == ["Jordils", BASE + 60]
    assert listing["stops"][1] == ["Jordils", BASE + 90]
    journeys.publish(now, data, {KEY: forecast(now, 60)}, set(), set())
    direct = journeys.query(now, "off", {}, KEY)
    assert direct["source"] == "gtfs-rt" and direct["departure"] == BASE + 60
    assert journeys.query(now + 130, "off", {}, KEY)["delay"] == 60
    stale = journeys.query(now + 131, "off", {}, KEY)
    assert stale["status"] == "scheduled" and stale["departure"] == BASE
    assert all(c["predictedAt"] is None and c["delay"] is None for c in stale["calls"])


def test_gtfs_direct_and_carried_forecasts_are_distinct():
    update = rt.TripUpdate()
    update.stop_time_update.add(stop_sequence=1).departure.delay = 45
    calls = predicted_calls(ROWS, update, date(2026, 12, 13))
    now = BASE + 60
    journeys.publish(now, [], {KEY: {"calls": calls, "at": now}}, set(), set())
    run = journeys.query(now, "off", {}, KEY)
    assert run["source"] == "gtfs-rt"
    assert [c["predicted"] for c in run["calls"]] == [True, False, False]
    assert all(c["delay"] == 45 and c["predictedAt"] == now for c in run["calls"])


def test_direct_no_data_stops_delay_propagation():
    update = rt.TripUpdate()
    update.stop_time_update.add(stop_sequence=1).departure.delay = 30
    update.stop_time_update.add(
        stop_sequence=2,
        schedule_relationship=rt.TripUpdate.StopTimeUpdate.NO_DATA,
    )
    calls = predicted_calls(ROWS, update, date(2026, 12, 13))
    now = BASE + 50
    journeys.publish(now, [], {KEY: {"calls": calls, "at": now}}, set(), set())
    run = journeys.query(now, "off", {}, KEY)
    assert run["departure"] == BASE + 30
    assert run["calls"][1]["departure"] == BASE + 60
    assert run["calls"][1]["delay"] is None
    assert run["arrival"] == BASE + 120
    assert run["status"] == "scheduled"


def test_gps_requires_exact_service_day_and_expires():
    now = BASE + 30
    fix = {"at": now, "lon": 6.625, "lat": 46.51, "stopped": True}
    run = journeys.query(now, "ok", {KEY: fix}, KEY)
    assert run["gps"] == fix and run["point"] == [fix["lon"], fix["lat"]]
    assert run["status"] == "measured" and run["delay"] is None
    assert journeys.enrich(now, [], [], "ok", {KEY: fix})[0]["status"] == "measured"
    assert "gps" not in journeys.query(now + 46, "stale", {KEY: fix}, KEY)
    assert "gps" not in journeys.query(now, "ok", {"other": fix}, KEY)
    late = {**fix, "at": BASE + 130}
    assert (
        journeys.query(BASE + 135, "ok", {KEY: late})["items"][0]["status"]
        == "measured"
    )


@pytest.mark.parametrize("replaced", [False, True])
def test_cancellation_overrides_forecast_and_gps(replaced):
    now = BASE + 20
    fixes = {KEY: {"at": now, "lon": 6.627, "lat": 46.51}}
    journeys.publish(
        now,
        [forecast(now, 20)],
        {},
        set() if replaced else {KEY},
        {KEY} if replaced else set(),
    )
    run = journeys.query(now, "ok", fixes, KEY)
    assert run["cancelled"] and "gps" not in run and "point" not in run
    assert not journeys.enrich(now, [], [{"id": KEY}], "ok", fixes)


def test_sequence_gap_is_not_joined_to_a_nonexistent_road():
    rows = [ROWS[0], [3, *ROWS[1][1:]]]
    run = journeys._run(
        KEY,
        ("metro", "m2", "Croisettes", BASE - 90000, rows),
        BASE + 10,
        journeys._snapshot,
        {},
        True,
    )
    assert run["calls"][0]["leg"] is None
    assert "point" not in run


def test_dwelling_at_end_of_mapped_fragment_expires_on_departure():
    rows = [*ROWS[:2], [4, *ROWS[2][1:]]]
    service = ("metro", "m2", "Croisettes", BASE - 90000, rows)
    stopped = journeys._run(KEY, service, BASE + 53, journeys._snapshot, {}, True)
    assert stopped["point"] == stopped["calls"][0]["leg"][-1]
    left = journeys._run(KEY, service, BASE + 60, journeys._snapshot, {}, True)
    assert "point" not in left


@pytest.mark.asyncio
async def test_api_read_only_no_store_and_missing_index(monkeypatch, tmp_path):
    async def off():
        return "off", {}

    monkeypatch.setattr(main.positions, "snapshot", off)
    monkeypatch.setattr(main, "time", SimpleNamespace(time=lambda: BASE + 15))
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=main.app), base_url="http://test"
    ) as client:
        board = await client.get("/api/departures")
        assert board.status_code == 200 and board.headers["cache-control"] == "no-store"
        key = board.json()["items"][0]["id"]
        result = await client.get("/api/journey", params={"id": key})
        assert result.status_code == 200 and result.json()["id"] == KEY
        assert (
            await client.get("/api/journey", params={"id": "bad"})
        ).status_code == 404
        monkeypatch.setenv("GTFS_DB", str(tmp_path / "absent"))
        assert (await client.get("/api/departures")).status_code == 503
        assert not (tmp_path / "absent").exists()


@pytest.mark.parametrize("kind", ["bus", "metro", "train"])
def test_equal_minute_stops_include_a_halt_and_keep_published_values(kind):
    published = [0, 60, 60, 120, 240]
    calls = [{"arrival": t, "departure": t, "scheduledDeparture": t} for t in published]
    journeys._motion(calls, kind)
    assert [c["scheduledDeparture"] for c in calls] == published
    assert calls[0]["departure"] == 0 and calls[-1]["arrival"] == 240
    for i in range(1, len(calls) - 1):
        assert calls[i - 1]["departure"] < calls[i]["arrival"] < calls[i]["departure"]
        assert calls[i]["departure"] < calls[i + 1]["arrival"]
    assert calls[2]["smoothed"]
