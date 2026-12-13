"""Build the local OSM route index from a Lausanne .osm.pbf extract.

Only include contiguous ways and actual stop nodes on the corresponding ways.
Run offline using uv run --with osmium==4.4.0 scripts/gtfs_routes.py FILE.
"""

import argparse
import itertools
import json
from pathlib import Path

import osmium

TL = [
    "1",
    "2",
    "3",
    "4",
    "6",
    "7",
    "8",
    "9",
    "13",
    "16",
    "18",
    "20",
    "21",
    "24",
    "25",
    "33",
    "45",
    "46",
    "54",
    "64",
    "m1",
    "m2",
]
SBB = ["R1", "R2", "R4", "R8", "S40", "IR15", "IR90", "IR95", "IC1", "IC5", "RE33"]
CGN = {1347473, 1347474, 13260063, 13320657}
KIND = {
    "trolleybus": "bus",
    "bus": "bus",
    "light_rail": "metro",
    "subway": "metro",
    "ferry": "boat",
    "train": "train",
}


def read_routes(file):
    routes = []
    for r in osmium.FileProcessor(file, osmium.osm.RELATION):
        if r.tags.get("type") != "route" or r.tags.get("route") not in KIND:
            continue
        ref, operator = r.tags.get("ref"), r.tags.get("operator")
        if not (
            r.id in CGN
            or (operator == "SBB" and ref in SBB)
            or (operator == "LEB" and ref == "R20")
            or (operator == "TL" and ref in TL)
        ):
            continue
        members = list(r.members)
        pairs = {
            a.ref: b.ref
            for a, b in itertools.pairwise(members)
            if a.type == b.type == "n"
            and a.role.startswith("stop")
            and b.role.startswith("platform")
        }
        routes.append(
            {
                "relation": r.id,
                "ref": ref,
                "kind": KIND[r.tags["route"]],
                "platforms": pairs,
                "ways": [
                    m.ref
                    for m in r.members
                    if m.type == "w" and m.role in ("", "forward", "backward")
                ],
                "stops": [
                    m.ref
                    for m in r.members
                    if m.type == "n" and m.role.startswith("stop")
                ],
            }
        )
    return routes


def chains(refs, ways):
    """Join adjacent route ways by shared endpoints. Break at every discontinuity."""
    chain = []
    for i, ref in enumerate(refs):
        way = ways.get(ref, [])
        if not way:
            if chain:
                yield chain
            chain = []
            continue
        if chain and chain[-1] == way[-1]:
            way = way[::-1]
        if chain and chain[-1] == way[0]:
            chain.extend(way[1:])
        else:
            if chain:
                yield chain
            after = ways.get(refs[i + 1], []) if i + 1 < len(refs) else []
            chain = (
                way[::-1] if after and way[0] in (after[0], after[-1]) else way.copy()
            )
    if chain:
        yield chain


def build(file):
    routes = read_routes(file)
    way_ids = {ref for route in routes for ref in route["ways"]}
    ways = {
        w.id: [n.ref for n in w.nodes]
        for w in osmium.FileProcessor(file, osmium.osm.WAY).with_filter(
            osmium.filter.IdFilter(list(way_ids))
        )
    }
    node_ids = {n for way in ways.values() for n in way}
    node_ids.update(ref for route in routes for ref in route["platforms"].values())
    coords, stations = {}, {}
    for n in osmium.FileProcessor(file, osmium.osm.NODE).with_filter(
        osmium.filter.IdFilter(list(node_ids))
    ):
        coords[n.id] = [round(n.location.lon, 6), round(n.location.lat, 6)]
        if uic := n.tags.get("uic_ref"):
            stations[n.id] = (uic, n.tags.get("name", ""))
    for route in routes:
        station_ids = route["stops"]
        for chain in chains(route["ways"], ways):
            order = [station_ids.index(n) for n in chain if n in station_ids]
            if len(order) > 1 and order[-1] < order[0]:
                chain.reverse()
            stops = []
            for i, node in enumerate(chain):
                station = stations.get(node) or stations.get(
                    route["platforms"].get(node)
                )
                if node not in station_ids or not station:
                    continue
                lon, lat = coords[node]
                if route["kind"] != "boat" and not (
                    6.46 <= lon <= 6.80 and 46.47 <= lat <= 46.61
                ):
                    continue
                uic, name = station
                # French ports now use international station IDs in the Swiss timetable.
                if route["kind"] == "boat" and lat < 46.45:
                    if abs(lon - 6.5948) < 0.002 and abs(lat - 46.4016) < 0.002:
                        uic = "1401730"
                    elif abs(lon - 6.4767) < 0.002 and abs(lat - 46.3751) < 0.002:
                        uic = "1401810"
                stops.append({"id": uic, "name": name, "index": i})
            if len(stops) < 2:
                continue
            start, end = stops[0]["index"], stops[-1]["index"]
            if any(n not in coords for n in chain[start : end + 1]):
                continue
            for stop in stops:
                stop["index"] -= start
            yield {
                "relation": route["relation"],
                "ref": route["ref"],
                "kind": route["kind"],
                "stops": stops,
                "line": [coords[n] for n in chain[start : end + 1]],
            }


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("file", type=Path)
    cli.add_argument(
        "--output", type=Path, default=Path("server/transport_routes.json")
    )
    args = cli.parse_args()
    traces = list(build(args.file))
    for r in traces:
        print(
            r["relation"],
            r["ref"],
            len(r["stops"]),
            r["stops"][0]["name"],
            r["stops"][-1]["name"],
        )
    data = {
        "attribution": "© OpenStreetMap contributors, ODbL 1.0, via BBBike Lausanne",
        "license": "https://www.openstreetmap.org/copyright",
        "routes": traces,
    }
    args.output.write_text(
        json.dumps(data, separators=(",", ":"), ensure_ascii=False), encoding="utf-8"
    )
