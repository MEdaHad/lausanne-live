"""Create a regional index of Swiss GTFS Static to match GTFS-RT snapshots."""

import argparse
import csv
import io
import json
import os
import sqlite3
import zlib
from collections import defaultdict
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

ROUTES = Path(__file__).resolve().parents[1] / "server" / "transport_routes.json"
MODES = {"151": "bus", "11": "train", "55": "train", "184": "boat"}


def table(archive, name):
    with archive.open(f"{name}.txt") as f:
        yield from csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig", newline=""))


def seconds(value):
    hours, minutes, secs = map(int, value.split(":"))
    if not (0 <= hours and 0 <= minutes < 60 and 0 <= secs < 60):
        raise ValueError("invalid GTFS time")
    return hours * 3600 + minutes * 60 + secs


def build_index(archive, db):
    version = next(table(archive, "feed_info"))["feed_version"]
    if not version:
        raise ValueError("missing feed_version")
    db.executescript("""
        CREATE TABLE feed(version TEXT NOT NULL);
        CREATE TABLE calendar(service TEXT PRIMARY KEY, first TEXT, last TEXT, days TEXT);
        CREATE TABLE exceptions(service TEXT, day TEXT, runs INTEGER, PRIMARY KEY(service,day)) WITHOUT ROWID;
        CREATE TABLE trips(id TEXT PRIMARY KEY, route TEXT, service TEXT, kind TEXT, ref TEXT,
                           headsign TEXT, calls BLOB);
    """)
    db.execute("INSERT INTO feed VALUES(?)", (version,))
    weekdays = (
        "monday",
        "tuesday",
        "wednesday",
        "thursday",
        "friday",
        "saturday",
        "sunday",
    )
    db.executemany(
        "INSERT INTO calendar VALUES(?,?,?,?)",
        (
            (
                s["service_id"],
                s["start_date"],
                s["end_date"],
                "".join(s[d] for d in weekdays),
            )
            for s in table(archive, "calendar")
        ),
    )
    geometry = json.loads(ROUTES.read_text(encoding="utf-8"))["routes"]
    allowed = {(r["kind"], r["ref"]) for r in geometry}
    stops = {s["id"] for r in geometry for s in r["stops"]}
    routes = {}
    for r in table(archive, "routes"):
        kind = MODES.get(r["agency_id"])
        ref = r["route_short_name"]
        if kind == "bus" and r["route_desc"] == "M":
            ref, kind = ref.lower(), "metro"
        if (kind, ref) in allowed and r["route_desc"] != "T":
            routes[r["route_id"]] = kind, ref
    station_map = {
        s["stop_id"]: (s["didok"], s["stop_name"])
        for s in table(archive, "stops")
        if s["didok"] in stops
    }
    frequency = set()
    if "frequencies.txt" in archive.namelist():
        frequency = {r["trip_id"] for r in table(archive, "frequencies")}
    trips = {
        t["trip_id"]: (
            t["route_id"],
            t["service_id"],
            *routes[t["route_id"]],
            t["trip_headsign"],
        )
        for t in table(archive, "trips")
        if t["route_id"] in routes and t["trip_id"] not in frequency
    }
    calls = defaultdict(list)
    # The country-wide table is well over 1 GB uncompressed. Stream it once.
    with archive.open("stop_times.txt") as f:
        reader = csv.reader(io.TextIOWrapper(f, encoding="utf-8-sig", newline=""))
        fields = next(reader)
        pickup = fields.index("pickup_type") if "pickup_type" in fields else None
        trip, stop, seq, arr, dep = (
            fields.index(name)
            for name in (
                "trip_id",
                "stop_id",
                "stop_sequence",
                "arrival_time",
                "departure_time",
            )
        )
        for row in reader:
            if row[trip] not in trips or row[stop] not in station_map:
                continue
            if row[arr] and row[dep]:
                calls[row[trip]].append(
                    (
                        int(row[seq]),
                        row[stop],
                        *station_map[row[stop]],
                        seconds(row[arr]),
                        seconds(row[dep]),
                        pickup is None or row[pickup] in ("", "0"),
                    )
                )
    db.executemany(
        "INSERT INTO trips VALUES(?,?,?,?,?,?,?)",
        (
            (
                key,
                *trips[key],
                zlib.compress(
                    json.dumps(
                        sorted(stations), ensure_ascii=False, separators=(",", ":")
                    ).encode(),
                    level=3,
                ),
            )
            for key, stations in calls.items()
            if len(stations) > 1
        ),
    )
    used = {r[0] for r in db.execute("SELECT DISTINCT service FROM trips")}
    db.executemany(
        "INSERT INTO exceptions VALUES(?,?,?)",
        (
            (s["service_id"], s["date"], s["exception_type"] == "1")
            for s in table(archive, "calendar_dates")
            if s["service_id"] in used
        ),
    )
    print(
        f"GTFS {version}, indexed trips by mode",
        db.execute("SELECT kind,count(*) FROM trips GROUP BY kind").fetchall(),
    )
    if not db.execute("SELECT 1 FROM trips LIMIT 1").fetchone():
        raise ValueError("no mapped trips found")


def prepare(source: Path, output: Path):
    output.parent.mkdir(exist_ok=True, parents=True)
    with TemporaryDirectory(dir=output.parent) as tmp:
        target = Path(tmp) / "import.sqlite"
        with ZipFile(source) as archive, closing(sqlite3.connect(target)) as db, db:
            build_index(archive, db)
        os.replace(target, output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("zip", type=Path)
    parser.add_argument(
        "--output", type=Path, default=Path(os.getenv("GTFS_DB", "data/gtfs.sqlite"))
    )
    args = parser.parse_args()
    prepare(args.zip, args.output)
