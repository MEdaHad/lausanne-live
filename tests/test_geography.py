"""Check the shipped static vector layers in a local planar approximation."""

import json
from itertools import pairwise
from pathlib import Path

PUBLIC = Path(__file__).parents[1] / "public"


def contains(ring, lon, lat):
    # Even-odd test against a horizontal ray. Ring closure is checked separately.
    inside = False
    for (x1, y1), (x2, y2) in pairwise(ring):
        if (y1 > lat) != (y2 > lat) and lon < x1 + (x2 - x1) * (lat - y1) / (y2 - y1):
            inside = not inside
    return inside


def test_shoreline_and_port_registration():
    lake = json.loads((PUBLIC / "leman.json").read_text())
    ports = json.loads((PUBLIC / "ports.json").read_text())
    assert len(ports) == 3
    for ring in [lake, *ports]:
        assert len(ring) >= 4 and ring[0] == ring[-1]
        assert sum(x * y2 - y * x2 for (x, y), (x2, y2) in pairwise(ring)) > 0
    assert contains(lake, 6.627, 46.501)
    assert contains(lake, 6.6, 46.45)
    for ring in [lake, *ports]:
        assert not contains(ring, 6.629091, 46.516793)
        assert not contains(ring, 6.63502, 46.52269)


def test_lit_roads_are_bounded_and_have_no_duplicate_vertices():
    lines = json.loads((PUBLIC / "roads.json").read_text())
    assert len(lines) > 0
    for line in lines:
        assert len(line) >= 2
        assert all(6.52 <= x <= 6.73 and 46.47 <= y <= 46.59 for x, y in line)
        assert all(a != b for a, b in pairwise(line))
