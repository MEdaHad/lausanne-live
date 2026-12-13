"""Offline source, GBFS and traffic checks. All HTTP calls use in-process transports."""

import asyncio
import json
from dataclasses import replace
from datetime import UTC, datetime
from email.utils import formatdate
from types import SimpleNamespace

import httpx
import pytest

from server import bikes, main, traffic

NOW = 1_797_171_600
SECRET = "fictional-token-for-an-offline-test"


@pytest.fixture(autouse=True)
def frozen_clock(monkeypatch):
    for module in (main, bikes, traffic):
        monkeypatch.setattr(module, "time", SimpleNamespace(time=lambda: NOW))


def feed(fetch=None, **options):
    return replace(
        main.registry()["station"], fetch=fetch, interval=30, limit=90, **options
    )


async def poll(monkeypatch, hub, key, client=None, rounds=1):
    """Collect the delays of actual polling rounds without sleeping or changing asyncio globally."""
    delays = []
    changed = asyncio.Event()
    hub.events.add(changed)

    async def sleep(seconds):
        assert changed.is_set()
        changed.clear()
        delays.append(seconds)
        if len(delays) == rounds:
            raise asyncio.CancelledError

    with monkeypatch.context() as local:
        local.setattr(
            main, "asyncio", SimpleNamespace(timeout=asyncio.timeout, sleep=sleep)
        )
        with pytest.raises(asyncio.CancelledError):
            await hub.poll(client, key)
    hub.events.remove(changed)
    return delays


def test_snapshot_counts_independent_current_observations():
    hub = main.Hub(
        {
            "observed": feed(),
            "estimate": feed(kind="estimated"),
            "forecast": feed(kind="forecast"),
            "schedule": feed(),
            "waiting": feed(),
            "disabled": feed(enabled=False),
        }
    )
    for key in ("observed", "estimate", "forecast", "schedule"):
        hub.state[key]["data"] = {
            "at": NOW,
            "items": [1, 2, 3],
            "live": key != "schedule",
        }
    current = hub.snapshot(NOW + 90)
    assert current["active"] == 2
    assert current["sources"]["waiting"]["status"] == "loading"
    assert current["sources"]["disabled"]["status"] == "key"
    assert current["sources"]["forecast"]["status"] == "ok"
    assert "fetch" not in current["sources"]["observed"]["info"]
    expired = hub.snapshot(NOW + 91)
    assert expired["active"] == 0
    assert expired["sources"]["observed"]["status"] == "stale"
    assert expired["sources"]["observed"]["data"]["at"] == NOW


@pytest.mark.asyncio
async def test_partial_outage_keeps_last_success_and_recovers(monkeypatch):
    values = iter(
        [
            {"at": NOW - 5, "ttl": 180},
            httpx.ReadTimeout("upstream"),
            TimeoutError("deadline"),
            {"at": NOW, "ttl": 2},
            httpx.ConnectError("network"),
        ]
    )

    async def fetch(client):
        value = next(values)
        if isinstance(value, Exception):
            raise value
        return value

    hub = main.Hub({"weather": feed(fetch), "lake": feed()})
    hub.state["lake"]["data"] = {"at": NOW}
    assert await poll(monkeypatch, hub, "weather", rounds=3) == [180, 30, 60]
    snapshot = hub.snapshot(NOW)
    failed = snapshot["sources"]["weather"]
    assert failed["status"] == "timeout" and not failed["live"]
    assert failed["success"] == NOW and failed["data"]["at"] == NOW - 5
    assert snapshot["active"] == 1 and snapshot["sources"]["lake"]["live"]
    assert hub.snapshot(NOW + 86)["sources"]["weather"]["stale"]
    assert await poll(monkeypatch, hub, "weather", rounds=2) == [30, 30]
    assert hub.state["weather"]["error"] == "network"
    assert hub.state["weather"]["data"]["at"] == NOW


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "invalid",
    [
        {"at": 0},
        {"at": NOW + 600},
        {"at": NOW, "value": float("nan")},
        {},
        {"at": NOW, "ttl": None},
        {"at": NOW, "ttl": -1},
        {"at": NOW, "ttl": True},
        {"at": NOW, "ttl": 2**32},
    ],
)
async def test_invalid_sample_never_replaces_good_data(monkeypatch, invalid):
    async def fetch(client):
        return invalid

    hub = main.Hub({"test": feed(fetch)})
    prior = {"at": NOW - 20}
    hub.state["test"]["data"] = prior
    await poll(monkeypatch, hub, "test")
    assert hub.state["test"]["data"] == prior
    assert hub.snapshot(NOW)["active"] == 0


def test_rate_limit_honors_longer_retry_after_and_caps_exponential_backoff():
    request = httpx.Request("GET", "https://fixture.invalid")
    response = httpx.Response(429, request=request, headers={"Retry-After": "450"})
    with pytest.raises(httpx.HTTPStatusError) as error:
        response.raise_for_status()
    assert main.failure(error.value) == "HTTP 429"
    assert main.retry(feed(), 1, error.value) == 450
    assert main.retry(feed(), 6, error.value) == 960
    assert main.retry(replace(feed(), interval=600), 99, TimeoutError()) == 7200
    response.headers["Retry-After"] = formatdate(NOW + 750, usegmt=True)
    assert 750 <= main.retry(feed(), 1, error.value) <= 751
    response.headers["Retry-After"] = "malformed"
    assert main.retry(feed(), 2, error.value) == 60


@pytest.mark.asyncio
async def test_tomtom_requires_permission_and_never_exposes_key(monkeypatch, caplog):
    monkeypatch.delenv("TOMTOM_KEY", raising=False)
    monkeypatch.setenv("TOMTOM_DISPLAY_ALLOWED", "true")
    assert not main.registry()["traffic"].enabled
    monkeypatch.setenv("TOMTOM_KEY", SECRET)
    monkeypatch.delenv("TOMTOM_DISPLAY_ALLOWED")
    assert not main.registry()["traffic"].enabled
    monkeypatch.setenv("TOMTOM_DISPLAY_ALLOWED", "true")
    enabled = main.registry()["traffic"]
    assert enabled.enabled
    hub = main.Hub({"traffic": enabled})
    monkeypatch.setattr(main, "hub", hub)

    def throttled(request):
        assert request.url.host == "api.tomtom.com"
        assert request.url.params["key"] == SECRET
        return httpx.Response(429, text=SECRET, headers={"Retry-After": "900"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(throttled)) as client:
        assert await poll(monkeypatch, hub, "traffic", client) == [900]
    assert hub.state["traffic"]["error"] == "HTTP 429"
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=main.app), base_url="http://local.test"
    ) as local:
        for path in ("/api/snapshot", "/api/health"):
            response = await local.get(path)
            assert response.status_code == 200 and response.json()["active"] == 0
            assert SECRET not in response.text
    assert SECRET not in caplog.text


@pytest.mark.asyncio
async def test_event_stream_only_republishes_changed_feeds_and_cleans_up(monkeypatch):
    hub = main.Hub({"first": feed(), "second": feed()})
    monkeypatch.setattr(main, "hub", hub)
    stream = await main.stream()
    iterator = stream.body_iterator
    try:
        initial = json.loads((await anext(iterator)).removeprefix("data: "))
        assert set(initial["sources"]) == {"first", "second"}
        hub.state["first"]["data"] = {"at": NOW}
        for event in hub.events:
            event.set()
        next_event = await asyncio.wait_for(anext(iterator), timeout=1)
        changed = json.loads(next_event.removeprefix("data: "))
        assert changed["active"] == 1 and set(changed["sources"]) == {"first"}
    finally:
        await iterator.aclose()
    assert not hub.events


def gbfs(**fields):
    return {"last_updated": NOW, "ttl": 90, "data": fields}


def location(**fields):
    return {"lon": 6.5685, "lat": 46.52, **fields}


def test_station_join_retains_missing_and_zero_counts_and_flags_closures():
    observed = datetime.fromtimestamp(NOW - 120, UTC).isoformat()
    feeds = {
        "vehicle_types": gbfs(
            vehicle_types=[
                {
                    "vehicle_type_id": "e",
                    "form_factor": "bicycle",
                    "propulsion_type": "electric_assist",
                },
            ]
        ),
        "station_information": gbfs(
            stations=[
                location(
                    station_id="alpha",
                    name=[{"text": "Campus"}],
                    is_virtual_station=False,
                ),
                location(station_id="beta", name="West", is_virtual_station=True),
                location(station_id="gamma", name="Park"),
                location(station_id="delta", name="Missing"),
                location(station_id="remote", lat=47),
            ]
        ),
        "station_status": gbfs(
            stations=[
                {
                    "station_id": "beta",
                    "num_bikes_available": 0,
                    "num_docks_available": 0,
                    "is_installed": False,
                    "is_renting": False,
                    "is_returning": False,
                },
                {
                    "station_id": "gamma",
                    "is_installed": True,
                    "is_renting": False,
                    "num_vehicles_available": None,
                },
                {
                    "station_id": "alpha",
                    "num_vehicles_available": 4,
                    "last_reported": observed,
                    "is_installed": True,
                    "is_renting": True,
                    "vehicle_types_available": [{"vehicle_type_id": "e", "count": 2}],
                },
            ]
        ),
    }
    result = bikes.parse(feeds, False)
    assert result["live"] and not result["lime"]
    rows = {row["name"]: row for row in result["items"]}
    assert set(rows) == {"Campus", "West", "Park", "Missing"}
    campus = rows["Campus"]
    assert (campus["available"], campus["ebikes"], campus["returns"]) == (4, 2, None)
    assert campus["at"] == NOW - 120 and not campus["virtual"] and not campus["closed"]
    west = rows["West"]
    assert west["available"] == west["returns"] == 0 and west["virtual"]
    assert west["closed"] and not west["returning"]
    assert rows["Park"]["closed"] and rows["Park"]["available"] is None
    assert all(
        rows["Missing"][k] is None
        for k in ("available", "returns", "closed", "at", "ebikes")
    )


@pytest.mark.parametrize("bad", [None, False, True, -1, 1.2, "0"])
def test_invalid_inventory_never_becomes_available(bad):
    assert bikes.count(bad) is None


def test_fresh_feed_cannot_refresh_an_old_station_observation():
    result = bikes.parse(
        {
            "station_information": gbfs(
                stations=[location(station_id="p"), location(station_id="metadata")]
            ),
            "station_status": gbfs(
                stations=[
                    {
                        "station_id": "p",
                        "last_reported": NOW - 901,
                        "num_vehicles_available": 2,
                    },
                    {"station_id": "metadata", "last_reported": NOW},
                ]
            ),
        },
        False,
    )
    assert not result["live"] and result["at"] == NOW - 901
    assert result["published"] == NOW


def test_bad_row_times_and_coordinates_do_not_poison_current_observations():
    reports = [
        {
            "station_id": "closed",
            "is_installed": False,
            "is_returning": True,
            "num_bikes_available": 0,
        },
        {"station_id": "ahead", "last_reported": NOW + 9000, "num_bikes_available": 7},
        {"station_id": "bad", "last_reported": "invalid", "num_bikes_available": 8},
        {
            "station_id": "unknown",
            "last_reported": "2026-12-12T14:22:00",
            "num_bikes_available": 9,
        },
    ]
    feeds = {
        "station_information": gbfs(
            stations=[location(station_id=s["station_id"]) for s in reports]
            + [location(station_id="skip", lon=None)]
        ),
        "station_status": gbfs(stations=reports),
    }
    result = bikes.parse(feeds, True)
    assert result["at"] == NOW and result["live"]
    closed, *invalid = result["items"]
    assert closed["closed"] and closed["returning"] is False
    assert len(invalid) == 3 and all(
        row["at"] is None and row["available"] is None for row in invalid
    )
    assert closed["id"] != bikes.parse(feeds, False)["items"][0]["id"]


def test_mixed_fleet_does_not_count_scooters_as_bicycles():
    feeds = {
        "vehicle_types": gbfs(
            vehicle_types=[
                {"vehicle_type_id": "s", "form_factor": "scooter_standing"},
                {
                    "vehicle_type_id": "b",
                    "form_factor": "bicycle",
                    "propulsion_type": "electric",
                },
            ]
        ),
        "station_information": gbfs(
            stations=[location(station_id="mixed"), location(station_id="unknown")]
        ),
        "station_status": gbfs(
            stations=[
                {
                    "station_id": "mixed",
                    "num_vehicles_available": 8,
                    "vehicle_types_available": [
                        {"vehicle_type_id": "s", "count": 5},
                        {"vehicle_type_id": "b", "count": 3},
                    ],
                },
                {"station_id": "unknown", "num_vehicles_available": 2},
            ]
        ),
    }
    mixed, unknown = bikes.parse(feeds, True)["items"]
    assert mixed["available"] == mixed["ebikes"] == 3
    assert unknown["available"] is None and unknown["ebikes"] is None


@pytest.mark.asyncio
async def test_station_outage_falls_back_to_free_bikes_with_stable_ids():
    root = "https://stables.donkey.bike"
    bike = location(vehicle_type_id="b", is_reserved=False, is_disabled=False)
    vehicles = [
        dict(bike, vehicle_id="raw-one"),
        dict(bike, vehicle_id="raw-two", lon=6.57),
        dict(bike, vehicle_id="docked", station_id="p"),
        dict(bike, vehicle_id="future", last_reported=NOW + 600),
    ]
    feeds = {
        "system_information": gbfs(license_id="CC0-1.0"),
        "vehicle_types": gbfs(
            vehicle_types=[{"vehicle_type_id": "b", "form_factor": "bicycle"}]
        ),
        "station_information": gbfs(stations=[location(station_id="p")]),
        "station_status": None,
        "vehicle_status": gbfs(vehicles=vehicles),
    }

    def get(request):
        name = request.url.path.split("/")[-1]
        if name == "gbfs.json":
            return httpx.Response(
                200,
                json=gbfs(feeds=[{"name": k, "url": root + "/" + k} for k in feeds]),
            )
        if name == "station_status":
            return httpx.Response(429, headers={"Retry-After": "300"})
        return httpx.Response(200, json=feeds[name])

    async with httpx.AsyncClient(transport=httpx.MockTransport(get)) as client:
        result = await bikes.bikes(client)
        vehicles.reverse()
        reordered = await bikes.bikes(client)
        vehicles.clear()
        with pytest.raises(httpx.HTTPStatusError) as error:
            await bikes.bikes(client)
    assert error.value.response.status_code == 429
    assert result["ttl"] == 300
    assert len(result["items"]) == 2 and result["live"]
    assert all(
        item["virtual"] is None and item["ebikes"] is None for item in result["items"]
    )
    assert "raw-one" not in json.dumps(result)
    assert {p["lon"]: p["id"] for p in result["items"]} == {
        p["lon"]: p["id"] for p in reordered["items"]
    }


@pytest.mark.asyncio
async def test_lime_discovery_and_free_bikes_filter_ineligible_vehicles():
    root = "https://sharedmobility.ch"
    directory = {"systems": [{"id": "lime_lausanne", "url": root + "/lime"}]}
    vehicle = location(vehicle_type_id="electric", is_reserved=False, is_disabled=False)
    documents = {
        "/v2/gbfs": directory,
        "/lime": gbfs(
            fr={
                "feeds": [
                    {"name": "vehicle_types", "url": root + "/types"},
                    {"name": "free_bike_status", "url": root + "/free"},
                ]
            }
        ),
        "/types": gbfs(
            vehicle_types=[
                {
                    "vehicle_type_id": "electric",
                    "form_factor": "bicycle",
                    "propulsion_type": "electric_assist",
                },
                {
                    "vehicle_type_id": "escooter",
                    "form_factor": "scooter_standing",
                    "propulsion_type": "electric",
                },
            ]
        ),
        "/free": gbfs(
            bikes=[
                dict(vehicle, bike_id=str(i), **options)
                for i, options in enumerate(
                    [
                        {},
                        {"is_reserved": True},
                        {"is_disabled": True},
                        {"vehicle_type_id": "escooter"},
                        {"lon": 7.1},
                    ]
                )
            ]
        ),
    }

    def get(request):
        assert request.url.host == "sharedmobility.ch"
        assert request.url.params.get("Authorization") == bikes.PUBLIC["Authorization"]
        return httpx.Response(200, json=documents[request.url.path])

    async with httpx.AsyncClient(transport=httpx.MockTransport(get)) as client:
        result = await bikes.lime(client)
        directory["systems"] = [{"id": "lime_zurich", "url": root + "/lime"}]
        with pytest.raises(LookupError):
            await bikes.lime(client)
    assert result["live"] and result["lime"]
    (item,) = result["items"]
    assert item["available"] == item["ebikes"] == 1
    assert item["returns"] is None and item["virtual"] is None


@pytest.mark.asyncio
async def test_epfl_license_gate_and_untrusted_discovery_url():
    visited = []

    def get(request):
        visited.append(request.url.path)
        assert "Authorization" not in request.url.params
        if request.url.path.endswith("/gbfs.json"):
            return httpx.Response(
                200,
                json=gbfs(
                    feeds=[
                        {
                            "name": "system_information",
                            "url": "https://stables.donkey.bike/license",
                        }
                    ]
                ),
            )
        return httpx.Response(200, json=gbfs(license_id="unknown"))

    async with httpx.AsyncClient(transport=httpx.MockTransport(get)) as client:
        with pytest.raises(ValueError, match="license"):
            await bikes.bikes(client)
        for url in (
            "http://sharedmobility.ch/feed",
            "https://sharedmobility.ch.other.invalid/feed",
        ):
            with pytest.raises(ValueError, match="origin"):
                await bikes.read(client, url)
    assert len(visited) == 2


def road(**fields):
    return {
        "coordinates": {
            "coordinate": [
                {"longitude": 6.62, "latitude": 46.514},
                {"longitude": 6.621, "latitude": 46.515},
            ]
        },
        **fields,
    }


def test_flow_preserves_direction_and_distinguishes_closure_from_stop():
    parsed = traffic.parse(
        road(currentSpeed=30, freeFlowSpeed=50, confidence=0.8), "Central", NOW
    )
    assert parsed["points"] == [[6.62, 46.514], [6.621, 46.515]]
    assert parsed["ratio"] == 0.6 and parsed["confidence"] == 0.8
    stopped = traffic.parse(road(currentSpeed=0, freeFlowSpeed=50), "South", NOW)
    assert stopped["ratio"] == 0 and not stopped["closed"]
    closed = traffic.parse(road(roadClosure=True), "North", NOW)
    assert closed["closed"] and closed["speed"] is None and closed["free"] is None


@pytest.mark.parametrize(
    "segment",
    [
        road(),
        road(currentSpeed=-1, freeFlowSpeed=30),
        road(currentSpeed=20, freeFlowSpeed=0),
        road(coordinates={"coordinate": []}, roadClosure=True),
        road(
            coordinates={"coordinate": [{"longitude": 7, "latitude": 47}] * 2},
            roadClosure=True,
        ),
    ],
)
def test_flow_rejects_missing_speeds_and_bad_geometry(segment):
    with pytest.raises(ValueError):
        traffic.parse(segment, "A9", NOW)


@pytest.mark.asyncio
async def test_traffic_partial_outage_keeps_only_measured_segments(monkeypatch):
    monkeypatch.setenv("TOMTOM_KEY", SECRET)
    monkeypatch.setenv("TOMTOM_DISPLAY_ALLOWED", "true")
    probes = {"Central": (46.514, 6.62), "West": (46.518, 6.58), "East": (46.518, 6.65)}
    monkeypatch.setattr(traffic, "PROBES", probes)

    def get(request):
        assert request.url.params["unit"] == "KMPH"
        point = request.url.params["point"]
        if point == "46.518,6.58":
            raise httpx.ConnectTimeout("offline")
        if point == "46.518,6.65":
            return httpx.Response(503)
        return httpx.Response(
            200, json={"flowSegmentData": road(currentSpeed=32, freeFlowSpeed=40)}
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(get)) as client:
        result = await traffic.traffic(client)
    assert result["at"] == NOW and result["missing"] == 2
    (segment,) = result["items"]
    assert segment["name"] == "Central" and segment["ratio"] == 0.8
    assert SECRET not in json.dumps(result)
