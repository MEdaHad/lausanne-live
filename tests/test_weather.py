"""All calibration data in this file are synthetic test fixtures."""

import io
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import h5py
import httpx
import numpy as np
import pytest
from fastapi import FastAPI
from PIL import Image
from pyproj import Transformer

from server import radar
from server.weather import lake, lexplore, parse_levels, parse_station, station


def test_pully_uses_latest_valid_utc_not_local_time():
    csv = (
        b"station_abbr;reference_timestamp;tre200s0;fu3010z0;rre150z0\n"
        b"PUY;25.10.2026 01:20;0;;0\n"
        b"PUY;25.10.2026 01:30;NaN;10;0\n"
        b"PUY;25.10.2026 00:20;1;8;1\n"
        b"BER;25.10.2026 03:00;2;1;0\n"
    )
    result = parse_station(csv)
    assert result["temperature"] == 0
    assert result["wind"] is None
    assert result["rain"] == 0
    local = datetime.fromtimestamp(result["at"], ZoneInfo("Europe/Zurich"))
    assert local.hour == 2 and local.fold == 1
    with pytest.raises(ValueError, match="PUY"):
        parse_station(b"station_abbr;tre200s0\nPUY;\n")


@pytest.mark.asyncio
async def test_lexplore_matches_depth_to_sample_file():
    observation = {"time": "2026-12-13T10:00:00Z", "value": 10.5}
    metadata = {
        "datasets_id": 448,
        "mindepth": "0.25",
        "mindatetime": "2026-12-13T00:00:00Z",
        "maxdatetime": "2026-12-13T10:00:00Z",
    }

    def provider(request):
        return httpx.Response(
            200, json=observation if request.url.path.endswith("/y1") else metadata
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        result = await lexplore(client)
        assert result["temperature"] == 10.5 and result["depth"] == 0.25
        metadata["mindepth"] = "-9999"
        with pytest.raises(ValueError):
            await lexplore(client)


def levels():
    sample = {
        "parameterName": "W",
        "stationNo": "2027",
        "timestamp": "2026-03-29T09:00:00Z",
        "value": 372.015,
    }
    obs = {
        "stations": [{"no": "2027", "latitude": 46.483650, "longitude": 6.461675}],
        "data_live": [
            sample,
            {**sample, "value": None, "timestamp": "2026-03-29T09:10:00Z"},
            {**sample, "value": 373.25, "stationNo": "2029"},
        ],
        "data_10min_mean": [{"timestamp": "2026-03-28T09:00:00Z", "value": 372.035}],
    }
    return {"data": {"water": {"observations": obs}}}


def test_same_24h_interval_across_dst_and_skip_gaps():
    sample = levels()
    result = parse_levels(sample, {})
    assert result["change"] == -2.0
    assert result["changeReference"] == "mean10min"
    assert result["times"][1] - result["times"][0] == 86400
    assert result["history"] == [372.035, 372.015]
    sample["data"]["water"]["observations"]["data_10min_mean"] = []
    assert parse_levels(sample, {})["change"] is None
    recent = {result["at"] - 86400: 372.01}
    fresh = parse_levels(sample, recent)
    assert fresh["change"] == 0.5 and fresh["changeReference"] == "live"


def test_level_datum_station_and_units():
    sample = levels()
    result = parse_levels(sample, {})
    latlon = Transformer.from_crs(2056, 4326, always_xy=True).transform(
        2524982, 1148505
    )
    assert (result["lon"], result["lat"]) == pytest.approx(latlon, abs=0.000001)
    # Reject centimetres or an ellipsoidal height passed in place of metres ASL.
    sample["data"]["water"]["observations"]["data_live"][0]["value"] = 37201
    with pytest.raises(ValueError, match="St-Prex"):
        parse_levels(sample, {})


@pytest.mark.asyncio
async def test_rate_limit_does_not_affect_independent_gauge():
    def provider(request):
        if request.method == "POST":
            return httpx.Response(200, json=levels())
        return httpx.Response(429, headers={"Retry-After": "60"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        with pytest.raises(httpx.HTTPStatusError) as error:
            await station(client)
        assert error.value.response.status_code == 429
        assert (await lake(client))["level"] == 372.015


def hdf(when, anchor=6, *, unit=b"mm/h", upper_left=2.68942):
    buffer = io.BytesIO()
    with h5py.File(buffer, "w") as src:
        src.create_group("where").attrs.update(
            {
                "projdef": np.bytes_(b"+proj=somerc"),
                "UL_lon": upper_left,
                "UL_lat": 49.374401,
                "xsize": 710,
                "ysize": 640,
                "xscale": 1000,
                "yscale": 1000,
            }
        )
        src.create_group("dataset1/what").attrs.update(
            {
                "prodname": np.bytes_(b"CHRZC"),
                "enddate": np.bytes_(when.strftime("%Y%m%d")),
                "endtime": np.bytes_(when.strftime("%H%M%S")),
            }
        )
        src.create_group("dataset1/data1/what").attrs.update(
            {
                "unit": np.bytes_(unit),
                "quantity": np.bytes_(b"RATE"),
                "gain": 0.5,
                "offset": 0.5,
                "nodata": -1,
                "undetect": 0,
            }
        )
        array = np.zeros((640, 710), dtype=np.float32)
        array[327, 283] = anchor
        src.create_dataset("dataset1/data1/data", data=array, compression="gzip")
    return buffer.getvalue()


def test_odim_registration_masks_and_units():
    when = datetime(2026, 12, 13, 12, 55, tzinfo=UTC)
    stamp, rate, png = radar.decode_radar(hdf(when))
    assert stamp == when.timestamp() and rate == 3.5
    rgba = np.asarray(Image.open(io.BytesIO(png)))
    assert rgba[145, 166].tolist() == [84, 78, 227, 229]
    assert rgba[10, 10, 3] == 0
    assert radar.decode_radar(hdf(when, np.nan))[1] is None
    assert radar.decode_radar(hdf(when, -1))[1] is None
    assert radar.decode_radar(hdf(when, 0))[1] == 0
    with pytest.raises(ValueError, match="ODIM"):
        radar.decode_radar(hdf(when, unit=b"mm"))
    with pytest.raises(ValueError, match="registration"):
        radar.decode_radar(hdf(when, upper_left=3.0))


@pytest.mark.asyncio
async def test_last_hour_rollover_and_missing_archive_frame(monkeypatch):
    now = datetime(2027, 1, 1, 0, 11, tzinfo=UTC)

    class Clock(datetime):
        @classmethod
        def now(cls, tz=UTC):
            return now.astimezone(tz)

    monkeypatch.setattr(radar, "datetime", Clock)
    by_day = {}
    downloads = {}
    for minutes in (1, 6, 16, 61, 66):
        date = now - timedelta(minutes=minutes)
        day = f"{date:%Y%m%d}-ch"
        name = f"rzc{date:%y%j%H%M}vl.001.h5"
        url = f"{radar.BASE}/{radar.RADAR}/{day}/{name}"
        by_day.setdefault(day, {})[name] = {"href": url, "updated": date.isoformat()}
        if minutes != 6:
            downloads[url] = hdf(date)

    def provider(request):
        if "/items/" in request.url.path:
            day = request.url.path.rsplit("/", 1)[-1]
            return httpx.Response(200, json={"assets": by_day[day]})
        content = downloads.get(str(request.url))
        return httpx.Response(200, content=content) if content else httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        snapshot = await radar.radar(client)
    assert [snapshot["at"] - frame["at"] for frame in snapshot["frames"]] == [
        3600,
        900,
        0,
    ]
    app = FastAPI()
    app.include_router(radar.router)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://local"
    ) as client:
        image = await client.get(snapshot["frames"][-1]["url"])
        assert image.headers["content-type"] == "image/png"
        assert (await client.get("/api/weather/unknown.png")).status_code == 404


def test_model_cloud_cover_validity_and_mask():
    points = {100300 + i: (6.63 + i * 0.001, 46.52) for i in range(15)}
    raw = (
        "point_id;point_type_id;Date;nprolohs\n100300;2;202612130900;0.00\n"
        + "".join(f"{key};2;202612131000;0.95\n" for key in points)
    ).encode()
    cover, png = radar.cloud_tile(raw, points, datetime(2026, 12, 13, 10, tzinfo=UTC))
    image = np.asarray(Image.open(io.BytesIO(png)))
    assert cover == 95
    assert image[50, 57, 3] > 200 and image[0, 0, 3] == 0
    with pytest.raises(ValueError, match="forecast"):
        radar.cloud_tile(raw, points, datetime(2026, 12, 13, 12, tzinfo=UTC))
