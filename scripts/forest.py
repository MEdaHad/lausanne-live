# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = ["numpy==2.5.5", "scipy==1.18.1", "pyproj==3.8.0", "laspy[lazrs,requests]==2.7.0", "scikit-image==0.26.0", "pillow==13.0.0"]
# ///
"""Offline canopy extraction from © swisstopo swissSURFACE3D, second cycle.

Run from the project root. Kilometre coordinates identify southwest tile corners.
Only inferred crowns are exported. No individual-stem survey is implied.
"""

import argparse
import json
import time
from functools import lru_cache
from pathlib import Path

import numpy as np
from pyproj import Transformer

if __package__:
    from .forest_model import write_glb
else:
    from forest_model import write_glb

YEAR = 2025
SIZE = 1000
HALO = 24
CACHE = Path(".scratch/forest/grids")
OUT = Path("public/forest")
TO_WORLD = Transformer.from_crs(2056, 4326, always_xy=True)
# Ouchy to Sauvabelin and the Blécherette airfield, plus EPFL.
TILES = [
    (x, y)
    for x in range(2536, 2540)
    for y in range(1150, 1155)
    if (x, y) != (2536, 1150)
]
TILES += [(x, 1155) for x in range(2536, 2539)] + [(x, 1152) for x in range(2532, 2536)]


def source_url(x, y):
    name = f"swisssurface3d_{YEAR}_{x}-{y}"
    return f"https://data.geo.admin.ch/ch.swisstopo.swisssurface3d/{name}/{name}_2056_5728.copc.laz"


def rasterize(east, north, z, classes, size=SIZE):
    """Build south-first 1 m grids of min ground, max vegetation and exclusions."""
    i = np.floor(north).astype(np.int32)
    j = np.floor(east).astype(np.int32)
    keep = (i >= 0) & (i < size) & (j >= 0) & (j < size) & np.isfinite(z)
    ground = np.full((size, size), np.inf, dtype=np.float32)
    treetop = np.zeros_like(ground)
    exclude = np.zeros_like(ground, dtype=bool)
    for category, grid, aggregate in (
        (2, ground, np.minimum),
        (3, treetop, np.maximum),
    ):
        mask = keep & (classes == category)
        aggregate.at(grid, (i[mask], j[mask]), z[mask])
    mask = keep & np.isin(classes, (6, 9, 14, 15, 17, 26, 27))
    exclude[i[mask], j[mask]] = True
    return ground, treetop, exclude


def download(x, y):
    from laspy import CopcReader

    target = CACHE / f"{x}-{y}.npz"
    if target.exists():
        return
    for attempt in range(3):
        try:
            with CopcReader.open(source_url(x, y), http_num_threads=2) as reader:
                if reader.header.parse_crs().to_epsg() != 2056:
                    raise ValueError("Unexpected horizontal CRS")
                # Levels 0–2 give bounded sampling without pulling a full raw tile.
                points = reader.query(level=range(3))
                break
        except OSError:
            if attempt == 2:
                raise
            time.sleep(2**attempt)
    cls = np.asarray(points.classification)
    ground, treetop, exclude = rasterize(
        np.asarray(points.x) - x * SIZE,
        np.asarray(points.y) - y * SIZE,
        np.asarray(points.z),
        cls,
    )
    counts = np.bincount(cls, minlength=28)
    tmp = target.with_suffix(".part.npz")
    np.savez_compressed(
        tmp, ground=ground, treetop=treetop, exclude=exclude, counts=counts
    )
    tmp.replace(target)
    print(
        target.name,
        "points",
        len(points),
        "ground",
        counts[2],
        "vegetation",
        counts[3],
        flush=True,
    )


@lru_cache(maxsize=14)
def grids(x, y):
    with np.load(CACHE / f"{x}-{y}.npz") as file:
        return file["ground"], file["treetop"], file["exclude"]


def neighborhood(x, y, tiles):
    """Let segmentation see neighboring crowns before applying half-open ownership."""
    shape = (SIZE + 2 * HALO,) * 2
    arrays = [
        np.full(shape, np.inf, np.float32),
        np.zeros(shape, np.float32),
        np.zeros(shape, bool),
    ]
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            if (x + dx, y + dy) not in tiles:
                continue
            src, dst = [], []
            for delta in (dy, dx):
                start = HALO + delta * SIZE
                src.append(slice(max(-start, 0), min(SIZE, shape[0] - start)))
                dst.append(slice(max(start, 0), min(start + SIZE, shape[0])))
            for array, grid in zip(arrays, grids(x + dx, y + dy)):
                array[tuple(dst)] = grid[tuple(src)]
    return arrays


def crowns(ground, vegetation, exclude):
    """Return x/y cell centers, ground LN02, relative height and equivalent radius."""
    from scipy import ndimage as ndi
    from skimage.segmentation import watershed

    distance, nearest = ndi.distance_transform_edt(
        ~np.isfinite(ground), return_indices=True
    )
    terrain = ndi.median_filter(ground[tuple(nearest)], size=3)
    blocked = ndi.binary_dilation(exclude) | (distance > 8)
    heights = vegetation - terrain
    valid = ~blocked & (heights >= 3) & (heights < 55)
    heights[~valid] = 0
    # Suppress isolated hits and close small gaps in a leaf-off survey.
    density = ndi.uniform_filter(valid.astype(np.float32), size=3)
    support = (density > 0.30) & ~blocked
    smooth = ndi.gaussian_filter(heights, sigma=1.1)
    maxima = (smooth == ndi.maximum_filter(smooth, size=7)) & support & (smooth > 2.1)
    seeds, count = ndi.label(maxima)
    if not count:
        return np.empty((0, 5))
    labels = watershed(-smooth, seeds, mask=support, connectivity=2)
    areas = np.bincount(labels.ravel(), minlength=count + 1)
    # Keep only one seed for a level plateau. Ground and height must refer to
    # a local peak, even if the segmented region is irregular or elongated.
    ids, idx = np.unique(seeds.ravel(), return_index=True)
    iy, ix = np.unravel_index(idx[ids != 0], seeds.shape)
    h = ndi.maximum_filter(heights, size=3)[iy, ix]
    radius = np.sqrt(areas[1:] / np.pi)
    keep = (h >= 4) & (areas[1:] >= 8)
    return np.column_stack(
        (ix + 0.5, iy + 0.5, terrain[iy, ix], h, np.minimum(radius, 12))
    )[keep]


def owned(candidates, x, y):
    pts = candidates[
        ((candidates[:, :2] >= HALO) & (candidates[:, :2] < SIZE + HALO)).all(axis=1)
    ]
    pts[:, :2] += (x * SIZE - HALO, y * SIZE - HALO)
    return pts


def export(tiles):
    OUT.mkdir(parents=True, exist_ok=True)
    index = {
        "count": 0,
        "year": YEAR,
        "source": "©swisstopo swissSURFACE3D",
        "kind": "inferred_crowns",
        "tiles": [],
    }
    for x, y in tiles:
        pts = owned(crowns(*neighborhood(x, y, tiles)), x, y)
        if not len(pts):
            continue
        pts[:, 0], pts[:, 1] = TO_WORLD.transform(pts[:, 0], pts[:, 1])
        pts[:, :2] = np.round(pts[:, :2], 6)
        pts[:, 2:] = np.round(pts[:, 2:], 1)
        trees = pts[np.argsort(-pts[:, 4], kind="stable")].tolist()
        bbox = TO_WORLD.transform_bounds(
            x * SIZE, y * SIZE, (x + 1) * SIZE, (y + 1) * SIZE
        )
        filename = f"{x}-{y}.json"
        (OUT / filename).write_text(
            json.dumps(trees, allow_nan=False, separators=(",", ":"))
        )
        center = [
            *TO_WORLD.transform((x + 0.5) * SIZE, (y + 0.5) * SIZE),
            float(np.median(pts[:, 2])),
        ]
        model = f"{x}-{y}.glb"
        write_glb(OUT / model, np.asarray(trees), center)
        index["count"] += len(trees)
        index["tiles"].append(
            {
                "url": f"/forest/{filename}",
                "bbox": [round(n, 7) for n in bbox],
                "count": len(trees),
                "model": f"/forest/{model}",
                "origin": center,
            }
        )
        print(filename, len(trees), flush=True)
    (OUT / "index.json").write_text(json.dumps(index, indent=2))
    print("Inferred crowns:", index["count"])


def spot_check():
    """Compare 6 m footprints against the current ©swisstopo orthophoto in memory."""
    from io import BytesIO

    import requests
    from PIL import Image

    locations = {
        "Ouchy": (2537600, 1150850),
        "Mon Repos": (2538750, 1152400),
        "Sauvabelin": (2538671, 1154058),
        "Avenue d'Ouchy": (2537783, 1151288),
    }
    index = json.loads((OUT / "index.json").read_text())
    trees = np.concatenate(
        [json.loads((OUT / Path(t["url"]).name).read_text()) for t in index["tiles"]]
    )
    to_grid = Transformer.from_crs(4326, 2056, always_xy=True)
    xy = np.column_stack(to_grid.transform(*trees[:, :2].T))
    for name, (x, y) in locations.items():
        response = requests.get(
            "https://wms.geo.admin.ch/",
            params={
                "SERVICE": "WMS",
                "REQUEST": "GetMap",
                "VERSION": "1.3.0",
                "LAYERS": "ch.swisstopo.swissimage-product",
                "STYLES": "default",
                "CRS": "EPSG:2056",
                "BBOX": f"{x - 128},{y - 128},{x + 128},{y + 128}",
                "WIDTH": 512,
                "HEIGHT": 512,
                "FORMAT": "image/jpeg",
            },
            timeout=15,
        )
        response.raise_for_status()
        with Image.open(BytesIO(response.content)) as image:
            r, g, b = np.asarray(image, dtype=float).transpose(2, 0, 1)
        green = (g > r * 1.04) & (g > b * 1.08)
        offsets = xy - (x, y)
        selected = offsets[np.abs(offsets).max(axis=1) < 124]
        pixels = np.round(selected * [2, -2] + 256).astype(int)
        around = [green[j - 6 : j + 6, i - 6 : i + 6].mean() for i, j in pixels]
        print(
            f"{name} ({len(pixels)} centers)  {np.mean(around):.1%} green near peaks  {green.mean():.1%} overall"
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--cached", action="store_true", help="Read existing local LiDAR grids only"
    )
    parser.add_argument(
        "--spot-check",
        action="store_true",
        help="Check shipped crowns against four current SWISSIMAGE views",
    )
    args = parser.parse_args()
    if args.spot_check:
        spot_check()
        raise SystemExit
    CACHE.mkdir(parents=True, exist_ok=True)
    if not args.cached:
        for tile in TILES:
            download(*tile)
    export(TILES)
