"""Extract static surface road lines, © OpenStreetMap contributors, ODbL 1.0."""

import argparse
import json
from collections import defaultdict
from itertools import pairwise
from math import hypot
from pathlib import Path

import osmium

BOUNDS = (6.52, 46.47, 6.73, 46.59)
MAJOR = {"motorway", "trunk", "primary", "secondary", "tertiary"}
CLASSES = MAJOR | {f"{key}_link" for key in MAJOR} | {"residential", "unclassified"}


def surface(tags):
    return (
        tags.get("highway") in CLASSES
        and tags.get("area") != "yes"
        and tags.get("location") != "underground"
        and tags.get("tunnel") in (None, "no")
        and tags.get("covered") in (None, "no")
        and not tags.get("layer", "").startswith("-")
    )


def clip(a, b):
    """Clip one actual OSM edge, preserving gaps between excursions beyond the map."""
    west, south, east, north = BOUNDS
    x, y = a
    dx, dy = b[0] - x, b[1] - y
    start, end = 0.0, 1.0
    for delta, clearance in (
        (-dx, x - west),
        (dx, east - x),
        (-dy, y - south),
        (dy, north - y),
    ):
        if delta < 0:
            start = max(start, clearance / delta)
        elif delta > 0:
            end = min(end, clearance / delta)
        elif clearance < 0:
            return None
    if start >= end or a == b:
        return None
    return (
        a if start == 0 else (x + start * dx, y + start * dy),
        b if end == 1 else (x + end * dx, y + end * dy),
    )


def graph(path):
    xy, edges = {}, defaultdict(set)
    reader = (
        osmium.FileProcessor(path)
        .with_locations()
        .with_filter(osmium.filter.EntityFilter(osmium.osm.WAY))
    )
    for way in reader:
        if not surface(way.tags):
            continue
        for i, (a, b) in enumerate(pairwise(way.nodes)):
            if not a.location.valid() or not b.location.valid():
                continue
            u, v = (a.lon, a.lat), (b.lon, b.lat)
            segment = clip(u, v)
            if segment is None:
                continue
            # Synthetic boundary endpoints are unique to the clipped edge.
            first = a.ref if segment[0] == u else (way.id, i, 0)
            last = b.ref if segment[1] == v else (way.id, i, 1)
            xy[first], xy[last] = segment
            edges[first].add(last)
            edges[last].add(first)
    return xy, edges


def chains(edges):
    """Trace through degree-two nodes, then visit any isolated closed loops."""
    junctions = {node for node, links in edges.items() if len(links) != 2}
    for junction_pass in (True, False):
        for start in edges:
            if (start in junctions) != junction_pass:
                continue
            while edges[start]:
                line = [start]
                node = start
                while edges[node]:
                    other = edges[node].pop()
                    edges[other].remove(node)
                    line.append(other)
                    node = other
                    if node in junctions:
                        break
                yield line


def simplify(points, tolerance=1.25):
    """Douglas–Peucker in a local metric approximation. Keep all junctions."""
    keep = {0, len(points) - 1}
    todo = [(0, len(points) - 1)]
    while todo:
        first, last = todo.pop()
        a, b = points[first], points[last]
        dx, dy = (b[0] - a[0]) * 76600, (b[1] - a[1]) * 111170
        norm = dx * dx + dy * dy
        error, index = tolerance, None
        for i in range(first + 1, last):
            x, y = (points[i][0] - a[0]) * 76600, (points[i][1] - a[1]) * 111170
            t = max(0, min(1, (x * dx + y * dy) / norm)) if norm else 0
            d = hypot(x - dx * t, y - dy * t)
            if d > error:
                error, index = d, i
        if index is not None:
            keep.add(index)
            todo.extend(((first, index), (index, last)))
    result = []
    for i in sorted(keep):
        point = [round(v, 5) for v in points[i]]
        if not result or point != result[-1]:
            result.append(point)
    return result


def join(lines):
    """Pack lines for drawing by following adjacent edges with a common OSM node."""
    endpoints = defaultdict(set)
    for i, (start, end, _) in enumerate(lines):
        endpoints[start].add(i)
        endpoints[end].add(i)
    # Start at odd-degree junctions to avoid creating unnecessary fragments.
    for start in sorted(endpoints, key=lambda p: len(endpoints[p]) % 2 == 0):
        while endpoints[start]:
            path = []
            node = start
            while endpoints[node] and len(path) < 160:
                i = min(endpoints[node])
                a, b, points = lines[i]
                endpoints[a].discard(i)
                endpoints[b].discard(i)
                if node == b:
                    points = points[::-1]
                    a, b = b, a
                if node != a or (path and path[-1] != points[0]):
                    raise ValueError("Disconnected road segments")
                path.extend(points[1:] if path else points)
                node = b
            yield path


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pbf", type=Path)
    args = parser.parse_args()
    xy, edges = graph(args.pbf)
    n = sum(map(len, edges.values())) // 2
    fragments = []
    for chain in chains(edges):
        n -= len(chain) - 1
        points = simplify([xy[key] for key in chain])
        if len(points) > 1:
            fragments.append((chain[0], chain[-1], points))
    lines = list(join(fragments))
    segments = sum(len(points) - 1 for _, _, points in fragments)
    if n or not lines or segments != sum(len(line) - 1 for line in lines):
        raise ValueError("Invalid or incomplete road extraction")
    output = Path("public/roads.json")
    output.write_text(json.dumps(lines, separators=(",", ":"), allow_nan=False))
    print(
        len(lines),
        "lines,",
        sum(map(len, lines)),
        "vertices,",
        output.stat().st_size,
        "bytes",
    )
