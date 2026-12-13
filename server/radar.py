"""MeteoSwiss STAC products, cropped to a single WGS84 tile over Lac Léman."""

import asyncio
import base64
import csv
import hashlib
import io
import re
from collections import OrderedDict
from datetime import UTC, datetime, timedelta
from functools import lru_cache

import h5py
import httpx
import numpy as np
from fastapi import APIRouter, HTTPException, Response
from PIL import Image
from pyproj import Transformer

BASE = "https://data.geo.admin.ch"
RADAR = "ch.meteoschweiz.ogd-radar-precip"
CLOUDS = "ch.meteoschweiz.ogd-local-forecasting"
BOUNDS = (6.30, 46.32, 6.94, 46.72)
ANCHOR = (6.6323, 46.5197)

router = APIRouter()
_images: OrderedDict[str, bytes] = OrderedDict()
_frames: OrderedDict[str, dict] = OrderedDict()
_points: dict[int, tuple[float, float]] = {}
_point_date = None
_stac: OrderedDict[str, tuple[str, dict]] = OrderedDict()


@router.get("/api/weather/{token}.png")
async def overlay(token: str) -> Response:
    png = _images.get(token)
    if png is None:
        raise HTTPException(404)
    return Response(
        png,
        media_type="image/png",
        headers={
            "Cache-Control": "public, max-age=3600, immutable",
        },
    )


def _store(png: bytes) -> str:
    token = hashlib.sha256(png).hexdigest()[:24]
    _images[token] = png
    _images.move_to_end(token)
    while len(_images) > 48:
        _images.popitem(last=False)
    return f"/api/weather/{token}.png"


def portable(data):
    """Keep tiny image tiles with their metadata across serverless instances."""

    def embed(item):
        key = item["url"].removeprefix("/api/weather/").removesuffix(".png")
        payload = base64.b64encode(_images[key]).decode("ascii")
        return {**item, "url": f"data:image/png;base64,{payload}"}

    if "frames" in data:
        return {**data, "frames": [embed(item) for item in data["frames"]]}
    return embed(data)


def _png(rgba: np.ndarray) -> bytes:
    out = io.BytesIO()
    Image.fromarray(rgba).save(out, format="PNG")
    return out.getvalue()


async def _assets(client, collection, date):
    # Cache the last few daily catalogues. Do not trust remote hrefs.
    url = f"{BASE}/api/stac/v1/collections/{collection}/items/{date:%Y%m%d}-ch"
    etag, cached = _stac.get(url, ("", {}))
    response = await client.get(url, headers={"If-None-Match": etag} if etag else {})
    if response.status_code == 304 and etag:
        return cached
    assets = response.raise_for_status().json()["assets"]
    _stac[url] = (response.headers.get("etag", ""), assets)
    _stac.move_to_end(url)
    while len(_stac) > 5:
        _stac.popitem(last=False)
    return assets


def _asset(collection, date, name, info):
    url = f"{BASE}/{collection}/{date:%Y%m%d}-ch/{name}"
    if info["href"] != url:
        raise ValueError("Unexpected MeteoSwiss asset location")
    return url, info.get("file:checksum", "")


async def _download(client, url, checksum, limit):
    async with client.stream("GET", url) as response:
        response.raise_for_status()
        result = bytearray()
        async for chunk in response.aiter_bytes():
            result.extend(chunk)
            if len(result) > limit:
                raise ValueError("Oversized MeteoSwiss asset")
    if checksum and checksum != "1220" + hashlib.sha256(result).hexdigest():
        raise ValueError("MeteoSwiss checksum mismatch")
    return result


def _mesh(width, height):
    west, south, east, north = BOUNDS
    xs = west + (np.arange(width) + 0.5) * ((east - west) / width)
    ys = north - (np.arange(height) + 0.5) * ((north - south) / height)
    return np.meshgrid(xs, ys)


@lru_cache(maxsize=3)
def _index(ul_lon, ul_lat, xscale, yscale):
    # The RZC grid uses CH1903+/LV95 in metres. The corner metadata is
    # rounded WGS84 (a few metres of noise) on an exact Swiss km grid.
    transformer = Transformer.from_crs(4326, 2056, always_xy=True)
    x0, y0 = transformer.transform(ul_lon, ul_lat)
    if (
        abs(x0 - 2255000) > 20
        or abs(y0 - 1480000) > 20
        or xscale != 1000
        or yscale != 1000
    ):
        raise ValueError("Unexpected RZC registration")
    x0, y0 = round(x0, -3), round(y0, -3)
    x, y = transformer.transform(*_mesh(320, 290))
    col = np.floor((x - x0) / xscale).astype(int)
    row = np.floor((y0 - y) / yscale).astype(int)
    ax, ay = transformer.transform(*ANCHOR)
    return row, col, int((y0 - ay) // yscale), int((ax - x0) // xscale)


def decode_radar(raw):
    with h5py.File(io.BytesIO(raw), "r") as dataset:
        where = dataset["where"].attrs
        what = dataset["dataset1/what"].attrs
        meta = dataset["dataset1/data1/what"].attrs
        source = dataset["dataset1/data1/data"]
        if (
            what["prodname"] != b"CHRZC"
            or meta["quantity"] != b"RATE"
            or meta["unit"] != b"mm/h"
            or b"+proj=somerc" not in where["projdef"]
            or source.shape != (where["ysize"], where["xsize"])
            or source.shape != (640, 710)
            or source.dtype.kind not in "ufi"
        ):
            raise ValueError("Unsupported ODIM composite")
        end = (what["enddate"] + what["endtime"]).decode()
        at = int(datetime.strptime(end, "%Y%m%d%H%M%S").replace(tzinfo=UTC).timestamp())
        row, col, ar, ac = _index(
            *[float(where[k]) for k in ("UL_lon", "UL_lat", "xscale", "yscale")]
        )
        native = source[...].astype(float)
        # A pixel below detection has no detected precipitation. Missing
        # coverage is distinct, including the NaN sentinel in current files.
        missing = ~np.isfinite(native) | (native == meta["nodata"])
        values = native * meta["gain"] + meta["offset"]
        values[native == meta["undetect"]] = 0
        values[missing | (values < 0) | ~np.isfinite(values)] = np.nan
    rain = values[row, col]
    if not np.isfinite(rain).any():
        raise ValueError("No regional radar coverage")
    colors = np.array(
        [
            [116, 223, 241, 188],
            [36, 143, 222, 217],
            [84, 78, 227, 229],
            [179, 61, 216, 238],
            [255, 104, 47, 248],
        ],
        dtype=np.uint8,
    )
    rgba = colors[np.digitize(rain, [1, 3, 10, 30])]
    rgba[~np.isfinite(rain) | (rain <= 0)] = 0
    rate = round(float(values[ar, ac]), 2) if np.isfinite(values[ar, ac]) else None
    return at, rate, _png(rgba)


async def radar(client: httpx.AsyncClient) -> dict:
    now = datetime.now(UTC)
    cutoff = now - timedelta(minutes=75)
    candidates = {}
    for day in sorted({now.date(), cutoff.date()}, reverse=True):
        try:
            assets = await _assets(client, RADAR, day)
        except httpx.HTTPError as exc:
            if (
                not isinstance(exc, httpx.HTTPStatusError)
                or exc.response.status_code != 404
            ):
                raise
            continue
        for name, info in assets.items():
            match = re.fullmatch(r"rzc(\d{9})[a-z0-9]{2}\.\d01\.h5", name)
            if not match:
                continue
            date = datetime.strptime(match[1], "%y%j%H%M").replace(tzinfo=UTC)
            if cutoff <= date <= now:
                stamp = int(date.timestamp())
                if stamp not in candidates or info["updated"] > candidates[stamp][0]:
                    candidates[stamp] = (
                        info["updated"],
                        *_asset(RADAR, day, name, info),
                    )
    if not candidates:
        raise ValueError("No recent RZC composites")
    newest = max(candidates)
    limiter = asyncio.Semaphore(3)

    async def load_frame(stamp):
        _, url, checksum = candidates[stamp]
        key = checksum or url
        if key not in _frames:
            async with limiter:
                data = await _download(client, url, checksum, 5_000_000)
                at, rate, png = await asyncio.to_thread(decode_radar, data)
            if at != stamp:
                raise ValueError("Mismatched radar timestamp")
            _frames[key] = {"at": at, "rate": rate, "url": _store(png)}
        _frames.move_to_end(key)
        while len(_frames) > 20:
            _frames.popitem(last=False)
        return _frames[key]

    # A temporarily unavailable archive frame should not hide current rain.
    latest = await load_frame(newest)
    history = await asyncio.gather(
        *(load_frame(t) for t in sorted(candidates) if newest - 3600 <= t < newest),
        return_exceptions=True,
    )
    frames = [frame for frame in history if isinstance(frame, dict)] + [latest]
    return {"at": newest, "bounds": BOUNDS, "frames": frames}


def _parse_points(content):
    west, south, east, north = BOUNDS
    points = {}
    for row in csv.DictReader(io.StringIO(content.decode("latin1")), delimiter=";"):
        lon = float(row["point_coordinates_wgs84_lon"])
        lat = float(row["point_coordinates_wgs84_lat"])
        if west - 0.1 <= lon <= east + 0.1 and south - 0.08 <= lat <= north + 0.08:
            points[int(row["point_id"])] = (lon, lat)
    return points


def cloud_tile(raw, points, date):
    # Filter to one validity time without building a table of 1.3M rows.
    if not raw.startswith(b"point_id;point_type_id;Date;nprolohs"):
        raise ValueError("Invalid nprolohs header")
    pattern = (
        rb"^(\d+);\d+;" + date.strftime("%Y%m%d%H00").encode() + rb";([0-9.]+)\r?$"
    )
    records = {}
    for match in re.finditer(pattern, raw, re.MULTILINE):
        key = int(match[1])
        if key in points and 0 <= (value := float(match[2])) <= 1:
            records[key] = value
    if 100300 not in records or len(records) < 10:
        raise ValueError("Missing Lausanne low-cloud forecast")

    # Approximate a field from model points, masking areas more than 12 km
    # from the closest point. Alpha encodes model fraction without textures.
    xy = np.array([points[k] for k in records])
    fractions = np.array(list(records.values()))
    x, y = _mesh(112, 100)
    rgba = np.zeros((*x.shape, 4), dtype=np.uint8)
    for index in range(len(y)):
        d2 = ((xy[:, 0] - x[index, :, None]) * 76.7) ** 2 + (
            (xy[:, 1] - y[index, :, None]) * 111.2
        ) ** 2
        near = np.argpartition(d2, 3, axis=1)[:, :4]
        weights = 1 / np.maximum(np.take_along_axis(d2, near, axis=1), 0.01)
        cover = np.average(fractions[near], axis=1, weights=weights)
        rgba[index, :, :3] = [240, 247, 255]
        rgba[index, :, 3] = np.where(d2.min(axis=1) < 144, cover * 225, 0)
    return round(records[100300] * 100), _png(rgba)


async def clouds(client: httpx.AsyncClient) -> dict:
    global _points, _point_date
    now = datetime.now(UTC)
    for day in (now.date(), now.date() - timedelta(days=1)):
        assets = await _assets(client, CLOUDS, day)
        names = sorted(
            name
            for name in assets
            if re.fullmatch(r"vnut12\.lssw\.\d{12}\.nprolohs\.csv", name)
        )
        if names:
            break
    if not names:
        raise ValueError("Missing low-cloud model run")
    name = names[-1]
    run = datetime.strptime(name.split(".")[2], "%Y%m%d%H%M").replace(tzinfo=UTC)
    if _point_date != now.date():
        response = await client.get(
            f"{BASE}/{CLOUDS}/ogd-local-forecasting_meta_point.csv"
        )
        _points = await asyncio.to_thread(
            _parse_points, response.raise_for_status().content
        )
        _point_date = now.date()
    raw = await _download(client, *_asset(CLOUDS, day, name, assets[name]), 50_000_000)
    date = now.replace(minute=0, second=0, microsecond=0)
    cover, png = await asyncio.to_thread(cloud_tile, raw, _points, date)
    return {
        "at": int(run.timestamp()),
        "bounds": BOUNDS,
        "cover": cover,
        "validAt": int(date.timestamp()),
        "url": _store(png),
    }
