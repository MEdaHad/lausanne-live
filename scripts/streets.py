# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy", "scipy", "pyproj", "osmium==4.4.0"]
# ///
"""Build grade-aware street geometry from BBBike OSM and the Swiss LiDAR grids.

Road centerlines, directions, crossings and signals are OSM derivatives (ODbL).
Height samples are from swisstopo swissSURFACE3D. Keep their LN02 numbers to
match the native terrain tiles, as in forest.py. These are not GPS altitudes.
"""

import argparse
import json
import math
import re
from collections import Counter, defaultdict
from itertools import pairwise
from pathlib import Path

import numpy as np
import osmium
from pyproj import Transformer
from scipy.ndimage import distance_transform_edt, gaussian_filter1d, median_filter
from scipy.spatial import cKDTree


def correct_rail(output):
    """Ignore local underpass ground samples on station approaches.

    Sample along each continuous track, not across a Euclidean disk that may
    include the other side of a viaduct. Adjust only nearby rails.
    """
    routes = json.loads(
        Path("server/transport_routes.json").read_text(encoding="utf8")
    )["routes"]
    points = [p for w in output if w["kind"] == "rail" for p in w["points"]]
    xy = np.array([76720, 111170])
    xyz = np.array(points)
    index = cKDTree(xyz[:, :2] * xy)
    for r in routes:
        if r["relation"] not in (1412079, 402831):
            continue
        origin = next(s["index"] for s in r["stops"] if s["name"] == "Lausanne")
        path = np.array(r["line"][origin:]) * xy
        dist = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
        samples = np.arange(0, dist[-1], 2)
        line = np.array([np.interp(samples, dist, c) for c in path.T]).T
        separation, ids = index.query(line)
        limit = next((i for i, s in enumerate(separation) if s > 4), len(ids))
        line = line[:limit]
        heights = xyz[ids[:limit], 2]
        filtered = gaussian_filter1d(median_filter(heights, size=95, mode="nearest"), 8)
        delta, i = cKDTree(line).query(xyz[:, :2] * xy)
        for j in np.flatnonzero(delta < 13):
            points[j][2] = round(float(filtered[i[j]]), 2)


def add_boundaries(pbf, output):
    """OSM platform outlines and quay edges within the LiDAR study area."""
    rails = np.asarray(
        [p for w in output if w["kind"] in ("rail", "light_rail") for p in w["points"]]
    )
    scale = [76720, 111170]
    tracks = cKDTree(rails[:, :2] * scale)
    details = []
    for way in (
        osmium.FileProcessor(pbf)
        .with_locations()
        .with_filter(osmium.filter.EntityFilter(osmium.osm.WAY))
    ):
        platform = way.tags.get("railway") == "platform"
        if not platform and way.tags.get("man_made") != "pier":
            continue
        if way.tags.get("location") == "underground" or way.tags.get(
            "layer", ""
        ).startswith("-"):
            continue
        pts = [(n.lon, n.lat) for n in way.nodes if n.location.valid()]
        if len(pts) < 2 or not (6.59 < pts[0][0] < 6.652 and 46.49 < pts[0][1] < 46.53):
            continue
        points = []
        for a, b in pairwise(np.asarray(pts)):
            n = max(1, math.ceil(np.linalg.norm((b - a) * scale) / 4))
            points.extend(np.linspace(a, b, n, endpoint=False))
        points = np.asarray([*points, pts[-1]])
        distances, i = tracks.query(points * scale)
        if platform and np.median(distances) > 11:
            continue
        if not platform and np.max(points[:, 1]) > 46.514:
            continue
        z = (
            gaussian_filter1d(rails[i, 2], 2) + 0.48
            if platform
            else np.full(len(points), 373.23)
        )
        details.append(
            {
                "id": way.id,
                "kind": "platform" if platform else "pier",
                "width": 0.55 if platform else 1.4,
                "name": way.tags.get("name", ""),
                "points": np.column_stack([points.round(7), z.round(2)]).tolist(),
                "signals": [],
                "crossings": [],
                "junctions": [],
                "one": False,
                "bridge": False,
            }
        )
    Path("public/street-edges.json").write_text(
        json.dumps(details, ensure_ascii=False, separators=(",", ":")), encoding="utf8"
    )
    print(Counter(w["kind"] for w in details))


def main(folder):
    grid = {}
    for path in (folder / "forest/grids").glob("*.npz"):
        a, b = map(int, path.stem.split("-"))
        g = np.load(path)["ground"]
        missing = ~np.isfinite(g)
        _, indexes = distance_transform_edt(missing, return_indices=True)
        grid[a, b] = median_filter(g[tuple(indexes)], size=3)
    if not grid:
        raise ValueError("Rebuild LiDAR grids first with scripts/forest.py")
    to_map = Transformer.from_crs(4326, 2056, always_xy=True)
    to_world = Transformer.from_crs(2056, 4326, always_xy=True)
    pbf = folder / "transport/Lausanne.osm.pbf"
    tagged = {}
    for n in osmium.FileProcessor(pbf, osmium.osm.NODE):
        if (
            n.tags.get("highway") == "traffic_signals"
            or n.tags.get("crossing") == "traffic_signals"
        ):
            tagged[n.id] = "signal"
        elif n.tags.get("highway") == "crossing" and n.tags.get("crossing") not in {
            "unmarked",
            "no",
        }:
            tagged[n.id] = "crossing"
    output = []
    lengths = Counter()
    roads = {
        "primary",
        "secondary",
        "tertiary",
        "residential",
        "unclassified",
        "living_street",
        "busway",
        "trunk",
        "motorway",
    }
    edges = defaultdict(set)

    def emit(way, points, kind, rail, one):
        if len(points) < 2:
            return
        tags = way.tags
        name = tags.get("name", "")
        bridge = tags.get("bridge", "no") != "no"
        lanes = tags.get("lanes", "")
        if lanes.isnumeric():
            lanes = max(1, min(5, int(lanes)))
        else:
            lanes = 1 if one or kind == "living_street" else 2
        width = tags.get("width", "")
        if re.fullmatch(r"\d+(\.\d+)?", width):
            width = max(2.8, min(16, float(width)))
        else:
            width = max(
                3.65, lanes * (3 if kind in ("residential", "unclassified") else 3.35)
            )
        if rail:
            width = 3.4
        xyz, ids, signals, crossings = [], [], [], []
        for (x, y, u), (xx, yy, _) in pairwise(points + [points[-1]]):
            if tagged.get(u) == "signal":
                signals.append(len(xyz))
            if u in tagged:
                crossings.append(len(xyz))
            steps = max(1, math.ceil(math.hypot(xx - x, yy - y) / 4))
            for step in range(steps):
                i = x + (xx - x) * step / steps
                j = y + (yy - y) * step / steps
                tile = grid.get((int(i // 1000), int(j // 1000)))
                if tile is None:
                    return
                h = float(tile[int(j % 1000), int(i % 1000)])
                xyz.append((i, j, h))
                ids.append(u if step == 0 else None)
        a = np.array(xyz)
        d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(a[:, :2], axis=0), axis=1))]
        length = d[-1]
        if length < 0.25:
            return
        h = a[:, 2]
        if len(h) > 3:
            h[1:-1] = gaussian_filter1d(median_filter(h, 3, mode="nearest"), 0.68)[1:-1]
        if bridge:
            h[:] = np.interp(d, [0, length], [h[0], h[-1]])
        # Deck profiles span multiple ways. Measurements on either approach,
        # never at the midpoint, determine the elevation over the lower street.
        if "Bessi" in name:
            h[:] = np.maximum(
                h,
                np.interp(
                    a[:, 0],
                    [2538413, 2538420, 2538477, 2538486],
                    [515.3, 515.6, 515.42, 515.1],
                ),
            )
        if "Grand-Pont" in name:
            h[:] = np.maximum(h, 492.32)
        # The Grancy opening climbs roughly 7% from the southern portal.
        # Ignore the portal roof and the lower street beneath the short span.
        if kind == "subway":
            h[:] = np.interp(
                a[:, 1],
                [1151564, 1151745, 1151765, 1151816],
                [408.25, 421.08, 422.28, 424.64],
            )
        if kind == "narrow_gauge" and way.id in {316290717, 380770399, 316290702}:
            h[:] = np.interp(
                a[:, 1],
                [1155153, 1155264, 1155312, 1155372],
                [540.1, 543.75, 545.0, 545.38],
            )
        if kind == "narrow_gauge" and way.id == 820438277:
            h[:6] = np.interp(d[:6], [0, d[6]], [494.94, h[6]])
        lons, lats = to_world.transform(a[:, 0], a[:, 1])
        line = np.column_stack(
            (
                np.round(lons, 7),
                np.round(lats, 7),
                np.round(h + (0.40 if rail else 0.39), 2),
            )
        ).tolist()
        for u, v in pairwise([v for v in ids if v]):
            edges[u].add(v)
            edges[v].add(u)
        data = {
            "id": way.id,
            "kind": kind,
            "points": line,
            "width": round(width, 2),
            "one": one,
            "bridge": bridge,
            "name": name,
            "signals": signals,
            "crossings": crossings,
            "ids": ids,
        }
        if (
            tags.get("trolley_wire") == "yes"
            or rail
            and tags.get("electrified") == "contact_line"
        ):
            data["wire"] = True
        if (
            tags.get("bus:lanes")
            or tags.get("bus:lanes:forward")
            or tags.get("bus:lanes:backward")
            or kind == "busway"
        ):
            data["bus"] = True
        output.append(data)
        lengths[kind] += length

    for w in (
        osmium.FileProcessor(pbf)
        .with_locations()
        .with_filter(osmium.filter.EntityFilter(osmium.osm.WAY))
    ):
        tags = w.tags
        rail = tags.get("railway") in {
            "rail",
            "light_rail",
            "tram",
            "subway",
            "narrow_gauge",
        }
        kind = tags.get("railway") if rail else tags.get("highway", "")
        if kind == "subway" and w.id not in {
            32114112,
            32114113,
            48012902,
            315756160,
            315756161,
            315756162,
        }:
            # Only the Grancy opening is long enough with valid deck approaches.
            continue
        if not rail and kind.removesuffix("_link") not in roads:
            continue
        if (
            tags.get("tunnel", "no") != "no"
            or tags.get("area") == "yes"
            or tags.get("location") == "underground"
            or tags.get("covered") == "yes"
        ):
            continue
        one = (
            tags.get("oneway") in {"yes", "true", "1", "-1"}
            or tags.get("junction") == "roundabout"
        )
        pts = []
        for u in list(w.nodes)[:: -1 if tags.get("oneway") == "-1" else 1]:
            if u.location.valid():
                x, y = to_map.transform(u.lon, u.lat)
                if (int(x // 1000), int(y // 1000)) in grid:
                    if not pts or math.hypot(pts[-1][0] - x, pts[-1][1] - y) > 0.18:
                        pts.append((x, y, u.ref))
                    continue
            emit(w, pts, kind, rail, one)
            pts = []
        emit(w, pts, kind, rail, one)
    for way in output:
        way["junctions"] = [
            i for i, node in enumerate(way.pop("ids")) if node and len(edges[node]) > 2
        ]
    prilly = {w["id"]: w for w in output if w["kind"] == "narrow_gauge"}
    if 820438277 in prilly and 820438278 in prilly:
        # One side of the embankment includes lower pavement returns. Use
        # the adjacent track's measured longitudinal profile on this stretch.
        source = np.array(prilly[820438278]["points"][::-1])
        for p in prilly[820438277]["points"]:
            p[2] = round(float(np.interp(p[1], source[:, 1], source[:, 2])), 2)
    correct_rail(output)
    add_boundaries(pbf, output)
    target = Path("public/streets.json")
    target.write_text(
        json.dumps(output, ensure_ascii=False, separators=(",", ":"), allow_nan=False),
        encoding="utf8",
    )
    print(
        len(output),
        sum(len(w["points"]) for w in output),
        lengths,
        sum(lengths.values()),
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("scratch", type=Path, default=Path(".scratch"), nargs="?")
    main(parser.parse_args().scratch)
