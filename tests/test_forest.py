"""Check shipped spatial data, class masks and the runtime instance transforms offline."""

import json
import struct
from pathlib import Path

import numpy as np
from pyproj import Transformer

from scripts.forest import HALO, SIZE, TILES, owned, rasterize
from scripts.forest_model import translations

PUBLIC = Path(__file__).resolve().parents[1] / "public"


def test_swiss_lidar_classification_and_bounds():
    ground, canopy, mask = rasterize(
        np.array([0, 0, 0, 0, 1, 2, 1, 3, -1]),
        np.array([0, 0, 0, 0, 1, 1, 2, 0, 0]),
        np.array([375, 374, 388, 387, 410, 390, 372, 410, 420]),
        np.array([2, 2, 3, 3, 6, 26, 9, 3, 3]),
        size=3,
    )
    assert ground[0, 0] == 374 and canopy[0, 0] == 388
    assert canopy.sum() == 388
    assert mask.sum() == 3 and mask[1, 1] and mask[1, 2] and mask[2, 1]
    assert np.isinf(ground[1, 1])


def test_no_double_ownership_across_grid_edge():
    a = np.array(
        [
            [HALO + SIZE - 0.5, HALO + 3.5, 400, 15, 4],
            [HALO + SIZE + 0.5, HALO + 4.5, 400, 15, 4],
        ]
    )
    b = a.copy()
    b[:, 0] -= SIZE
    assert owned(a, 2537, 1150)[:, 0].tolist() == [2537999.5]
    assert owned(b, 2538, 1150)[:, 0].tolist() == [2538000.5]


def test_manifest_and_packed_instances():
    index = json.loads((PUBLIC / "forest/index.json").read_text())
    assert index["year"] == 2025
    assert index["kind"] == "inferred_crowns"
    assert len(index["tiles"]) == len(TILES)
    assert len({t["url"] for t in index["tiles"]}) == len(TILES)
    seen = set()
    lv95 = Transformer.from_crs(4326, 2056, always_xy=True)
    for record in index["tiles"]:
        trees = np.array(json.loads((PUBLIC / record["url"].lstrip("/")).read_text()))
        assert trees.shape == (record["count"], 5)
        assert np.isfinite(trees).all()
        west, south, east, north = record["bbox"]
        assert west <= trees[:, 0].min() <= trees[:, 0].max() <= east
        assert south <= trees[:, 1].min() <= trees[:, 1].max() <= north
        assert np.all((trees[:, 2] > 350) & (trees[:, 2] < 900))
        assert np.all((trees[:, 3] >= 4) & (trees[:, 3] < 55))
        assert np.all((trees[:, 4] >= 1.5) & (trees[:, 4] <= 12))
        assert np.all(np.diff(trees[:, 4]) <= 0)
        x, y = lv95.transform(*trees[:, :2].T)
        cells = set(zip(np.floor(x), np.floor(y)))
        assert len(cells) == len(trees) and seen.isdisjoint(cells)
        seen.update(cells)
        # Verify actual shipped GLB accessors, including reduced distant LOD.
        binary = (PUBLIC / record["model"].lstrip("/")).read_bytes()
        magic, version, size, n, kind = struct.unpack_from("<4sIII4s", binary)
        assert (magic, version, size, kind) == (b"glTF", 2, len(binary), b"JSON")
        gltf = json.loads(binary[20 : 20 + n])
        assert len(gltf["nodes"]) == 3
        for lod, node in enumerate(gltf["nodes"]):
            attrs = node["extensions"]["EXT_mesh_gpu_instancing"]["attributes"]
            assert node["name"] == f"canopy{lod}"
            count = len(trees) if lod < 2 else max(1, int((trees[:, 4] >= 5).sum()))
            for key in ("TRANSLATION", "SCALE"):
                accessor = gltf["accessors"][attrs[key]]
                assert accessor["count"] == count
                view = gltf["bufferViews"][accessor["bufferView"]]
                start = 28 + n + view["byteOffset"]
                values = np.frombuffer(
                    binary, dtype="<f4", count=count * 3, offset=start
                ).reshape(-1, 3)
                expected = (
                    translations(trees[:count], record["origin"])
                    if key == "TRANSLATION"
                    else trees[:count, [4, 3, 4]]
                )
                np.testing.assert_allclose(values, expected, rtol=0, atol=0.001)
    assert index["count"] == len(seen)


def test_local_gltf_axes():
    origin = [6.6267, 46.505, 380]
    points = np.array([[6.6267, 46.505, 383], [6.6277, 46.506, 380]])
    offsets = translations(points, origin)
    np.testing.assert_allclose(offsets[0], [0, 3, 0], atol=1e-5)
    assert 76 < offsets[1, 0] < 78
    assert -112 < offsets[1, 2] < -110
