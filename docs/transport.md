# Transport and aircraft

The 3.2 [journey guide](services.md) describes the current picker and Follow behavior. See [vehicle positions](positions.md) for optional GPS configuration.

## Source audit

These checks ran on 13 December 2026. Times are UTC. They describe coverage at the sample time only. No observations from these checks ship as live fixtures.

| Source | Result | Coverage and handling |
| --- | --- | --- |
| [Opendata.ch station boards](https://transport.opendata.ch/docs.html) | HTTP 200 at 15:27:42 | Eleven boards returned. The snapshot produced 18 bus, four rail including LEB R20, and two m1 estimates. Ten additional trips, including m2 and a CGN N1 crossing, had timetable-only positions. |
| [Swiss national timetable](https://data.opentransportdata.swiss/en/dataset/timetable-2027-gtfs2020) | HTTP 200, version 20261210 | The importer selected 27,567 candidate trips with mapped stops. This includes 14,933 bus, 6,847 metro, 5,737 rail and 50 boat trips across the timetable year. These counts describe service patterns, never current vehicles. |
| [Swiss GTFS-RT](https://opentransportdata.swiss/fr/cookbook/realtime-prediction-cookbook/gtfs-rt/) | HTTP 401 without a token | Direct protobuf downloads require registration. The unkeyed service above already joins GTFS and GTFS-RT. Neither route provides measured vehicle coordinates. The direct adapter was tested offline with protobuf fixtures. |
| [OpenStreetMap via BBBike](https://download.bbbike.org/osm/bbbike/Lausanne/) | HTTP 200, extract modified 12 December 2026 at 16:40:43 | 135 contiguous route fragments, yielding 1,204 directed stop-pair matches with route and mode. This is static geometry. |
| [adsb.lol](https://www.adsb.lol/docs/open-data/api) | HTTP 200 at 15:27:42 | Ten eligible regional ADS-B observations after filtering. Coverage fluctuates. This sample says nothing about a particular airport or general aviation. |

The [source for the timetable and predictions is opentransportdata.swiss](https://opentransportdata.swiss/fr/terms-of-use/). The [Opendata.ch licence page](https://transport.opendata.ch/licenses.html) lists underlying datasets. The service fetches eleven departure boards once per minute per backend. It limits parallelism to three requests, keeps the successful boards when one station fails, and respects numeric Retry-After values. It checks Lausanne Gare, the tl bus and metro stop at the station, Saint-François, Ouchy-Olympique, Flon and Flon LEB, Croisettes, both Renens stops and the piers at Ouchy and Évian. This samples corridors and misses trips that do not call at these hubs. The source count includes at most one Swiss transit feed and one independent aircraft feed.

## Interpreting the map

* For connected boards, the timestamp is the provider's HTTP response date. Arrival and departure predictions refer to events at a stop. Neither is an onboard GPS timestamp. The system suppresses known cancelled trips and deduplicates by service day and trip ID. Matched regional journeys use the next event’s forecast or a delay carried forward from a previous call. Unmatched station-board fragments require predictions at both ends of a leg. Purely scheduled markers require the timetable layer.
* Estimates follow an ordered chain of connected OSM ways, with each leg timed by distance. Station dwell is represented by equal adjacent positions at distinct times. The path includes arrival times and names for the next-stop readout. Gaps, inconsistent timestamps, unknown segments and excessive average speeds stop interpolation. Average speed ceilings in m/s are 24 for buses, 23 for metro, 65 for trains and 16 for ships. The source expires after 130 seconds. Provider rounding can suppress short journeys. A mapped corridor can differ from today's detour.
* [CGN](https://www.cgn.ch/) publishes timetables and traffic information. No permitted onboard AIS or vessel telemetry feed was verified. The pier board uses the national timetable. N1 and N2 paths follow mapped ferry routes only when both calls are available. A schedule cannot confirm departure, actual course or docking. A vessel telemetry licence with Lake Geneva coverage is needed for measured positions.
* [adsb.lol](https://www.adsb.lol/docs/open-data/free-adsb-api) supplies regional snapshots within 20 nautical miles of the anchor under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The default 190-second poll interval uses at most 455 calls per uninterrupted day for one worker, below the 500/day/IP cap. Positions expire after 45 seconds, so the layer is intentionally empty between samples. Keep one worker per public IP. Set `ADSB_LOL_KEY` and `ADSB_LOL_FEEDER=true` only for a feeder or sponsor key allowing 7,200 or more calls/day, to enable 15-second updates. Restart after changing settings. No OpenSky calls are made. [OpenSky terms](https://opensky-network.org/about/terms-of-use) require prior agreement for operational use.
* Aircraft are restricted to a subset of civil airline-style traffic with ADS-B positions, recent geometric altitude and no known military, LADD or PIA flags. The app removes callsigns and registration identifiers and uses hourly pseudonyms. [readsb fields](https://github.com/wiedehopf/readsb/blob/dev/README-json.md) supply geometric feet above the WGS84 ellipsoid, converted to metres, and ground speed in knots, converted to m/s. True track and optional true heading remain separate. The observation time subtracts position age from the provider timestamp. The map never substitutes pressure altitude for geometric height.

## Rebuild routes

Use PowerShell from the project root. This downloads the latest BBBike extract. Geometry can change between releases.

```powershell
New-Item -ItemType Directory -Force -Path .scratch/transport
Invoke-WebRequest -Uri 'https://download.bbbike.org/osm/bbbike/Lausanne/Lausanne.osm.pbf' -OutFile .scratch/transport/Lausanne.osm.pbf
uv run --with osmium==4.4.0 scripts/gtfs_routes.py .scratch/transport/Lausanne.osm.pbf
uv run --frozen pytest -q tests/test_transport.py
```

The original PBF SHA-256 was `D6BE656FF4C7EB9F4EC14302DF7CE19D347A103A5E9564FFEB5C440DDF07CC4F`. The derived route index in `server/transport_routes.json` is available at `/api/routes` under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/), © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Keep the attribution and licence when sharing it. Recheck stop IDs and relation numbers after each import. The matching service, static timetable and source databases remain separate.

## Timetable fallback during an outage

If every board request fails, the server checks the local regional index. Partial outages keep the successful boards without filling missing stations. The server selects active service dates, including calendar exceptions and overnight trips, restricts departures to the next 24 hours, and omits terminal and non-boarding calls. Positions use the same connected OSM paths and speed checks. Only indexed lines and mapped stops are represented.

During a total outage with no current direct predictions, the response sets `static: true`, `live: false`, `outage` and `feedVersion`. Here `at` is the calculation time and `feedVersion` identifies the timetable release. Calculated departures contain no delay information. The local file cannot establish cancellations, disruptions or actual travel. If the database is missing or no applicable service exists, the original board error is reported. There is no replay of historical departures.

The fallback was tested by returning HTTP 504 for all board requests with the real local database at 15:43 UTC on 13 December 2026. It returned eleven scheduled boards and 84 scheduled positions, and contributed zero live sources. An independent authorised direct GTFS-RT connection can still return estimates and suppress cancelled trips during this outage.

## Local index and optional direct Swiss Trip Updates

An index of the 10 December 2026 release was generated locally at `data/gtfs.sqlite` and passed SQLite quick_check. The index ships with this release. Opendata.ch also works independently of the index. To add direct Swiss updates, obtain a bearer token for GTFS-RT via the [API Manager](https://api-manager.opentransportdata.swiss/) and put the token alone in the server's `SWISS_GTFS_TOKEN`. Keep it out of client code and logs.

Download the version that matches the GTFS-RT header from the [official timetable catalogue](https://data.opentransportdata.swiss/en/dataset/timetable-2027-gtfs2020). The following PowerShell commands request the current 2027 timetable, applicable from 13 December 2026. Select the corresponding year's catalogue after the next timetable change.

```powershell
New-Item -ItemType Directory -Force -Path .scratch/transport
Invoke-WebRequest -Uri 'https://data.opentransportdata.swiss/en/dataset/timetable-2027-gtfs2020/permalink' -OutFile .scratch/transport/gtfs.zip
uv run --frozen python scripts/gtfs_import.py .scratch/transport/gtfs.zip
```

The [audited zip](https://data.opentransportdata.swiss/dataset/10155d9d-5625-43a4-988c-88a69b3874ac/resource/5e9c3651-d3c5-47de-bdb9-541160b81f0c/download/gtfs_fp2027_20261210.zip) has SHA-256 `EEC3A31940EEAECBF373FCBC065516A65E984DD245EF0282A721B44475327A4C`. Use it for reproducibility only if the current release has changed. The importer streams the national stop times, retaining local mapped calls for agencies 11, 55, 151 and 184. It excludes frequency templates and writes an atomic replacement. Use `--output` for a custom path and set `GTFS_DB` to the same path on the server. Mount the containing directory read-only in containers.

The optional adapter requests a full binary snapshot at most once per minute. It matches the version, route, trip, calendar, service date and stop sequence, applies absolute times or propagated delays, and stops at skipped calls. [GTFS times](https://gtfs.org/documentation/schedule/reference/) use local noon minus twelve elapsed hours with extensions beyond midnight. Direct feed releases normally change on Mondays and Thursdays at 15:00 Zurich time. Rebuild the index on each release, including any delayed publication. A mismatch, unavailable key or stale feed leaves the ordinary boards and their estimates in service. Check `sources.transit.data.direct` in `/api/snapshot` for this optional branch's state.
