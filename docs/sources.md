# Source audit and acceptance notes

Checks took place on 13 December 2026. Times below are UTC. The browser displays Europe/Zurich. [Runtime registry](../server/main.py), [six-source run](recovery.json), [final smoke report](smoke.json), [attribution page](../public/credits.html).

## What the counter means

One enabled feed counts only while a validated response contains local measured or real-time predicted data within its age limit. Data fields, users, stations, vehicles, multiple calls to a provider for the same product and multiple display layers never add independent counts. The MeteoSwiss station and radar are independent sensor products, with separate acquisition, observation times and failure states. The low-cloud model is a forecast and does not count. Empty airspace, an outage, a stale bike observation or a timetable-only departure board adds zero. At 15:53:31 six independent sources were current together. Five were still current after the 45-second aircraft lifetime ended. This is a sample, never a guaranteed minimum.

### Geography

- [Federal terrain](https://docs.geo.admin.ch/visualize-data/terrain-service.html), [3D buildings](https://docs.geo.admin.ch/visualize-data/3d-tiles.html) and [SWISSIMAGE WMTS](https://docs.geo.admin.ch/visualize-data/wmts.html) responded HTTP 200 in headless Chrome. The manifests referred to terrain revision 20250101 and building revision 20261116 during inspection. The application reads the latest manifests. Origin testing confirmed the terrain and imagery allow cross-origin access. The browser streamed building tiles directly. No bulk copy of the federal web tiles is packaged.
- [FSDI operating terms](https://www.geo.admin.ch/en/general-terms-of-use-fsdi) specify attribution, moderate use and a fair-use reference of 20,000 average daily web users. Review current service-specific limits and contact the operator before higher-volume deployment. Do not run an unrestricted tile cache.
- The city anchor is 6.6323° E, 46.5197° N. Swiss ground processing uses LV95 or native provider metadata. Browser coordinates use WGS84 longitude then latitude. The regional road and station filter is [6.52, 46.47, 6.73, 46.59]. The terrain, gauge, flight and boat views extend beyond this box. No number is presented as a municipal inventory. There is no Lausanne-only boundary count.
- The desktop terrain samples were about 372.60 m in front of Ouchy, 447.83 m at Gare and 526.96 m near the Cathedral. The automated checks verify the local slope and broad elevation bands. They do not establish vertical-datum equivalence. The scene uses the returned terrain mesh and its existing lake surface. The OSM outline is used for colour grading. At the pier, separate walkways and boats remain visible in the orthophoto. Nothing in the aerial image is counted as moving traffic.
- [Forest audit](forest.md) describes the 57,377 inferred crown patches and the four imagery spot checks. [Road and shoreline audit](roads.md) covers static road lighting and OSM geometry. These are regional samples. Neither the city inventory nor one million instances has been claimed.

### Transport, lake and weather

The [transport audit](transport.md) covers eleven stop boards, aircraft privacy, direct Swiss feed authorization, the regional calendar and verified route pairs. [Opendata.ch](https://transport.opendata.ch/docs.html) returned HTTP 200 with real-time predictions, then HTTP 504 and HTTP 503 during testing. The application kept other layers available, projected the official GTFS timetable locally and returned to predictions when the upstream service recovered. No vehicle tracking telemetry is inferred from departures. Only timetable positions require explicit opt-in. A direct [Swiss GTFS-RT token](https://api-manager.opentransportdata.swiss/) remains optional. The independent ADS-B integration was verified on its public polling tier. An empty map between snapshots is expected.

[Weather and water audit](weather.md) documents MeteoSwiss PUY, PRECIP, the NPROLOHS forecast, FOEN station 2027 and the offshore temperature chain. The 24-hour gauge comparison uses an earlier ten-minute mean on a cold start where available and the inspector marks it approximate. No simulated tides, vertical offsets or fabricated weather particles are applied.

### Shared bicycles

[Lausanne Région](https://www.lausanneregion.ch/territoire-mobilite/mobilite/foire-aux-questions-faq/) identifies Lime and designated parking areas. At 15:23, the [Swiss GBFS catalogue](https://data.opentransportdata.swiss/en/dataset/sharedmobility) yielded HTTP 200 and no lime_lausanne system. The candidate public [Lime v2 discovery URL](https://data.lime.bike/api/partners/v2/gbfs/lausanne/gbfs.json) and its v1 counterpart returned HTTP 404. The application checks the Swiss directory for lime_lausanne. A different system identifier would require a verified mapping. Full network coverage needs publication through the Swiss feed or a documented Lime feed with display rights. No rider account, private API or virtual station inferred from geography is used.

The [EPFL campus feed](https://stables.donkey.bike/api/public/gbfs/3.0/epfl_lausanne/gbfs.json) returned HTTP 200 at 15:25:59 and identified CC0-1.0 in system_information. Six virtual campus parking areas were matched by station ID. Some station reports were days old. The feed publication date did not reset their age. Counts older than 15 minutes are grey and individually time-stamped. Unknown bike or return counts stay unknown. This sample supplies no denominator for the regional Lime network.

### Traffic

[TomTom Flow Segment Data](https://developer.tomtom.com/traffic-api/documentation/tomtom-maps/v1/traffic-flow/flow-segment-data) returned HTTP 401 without a key at 15:49. The [sample coordinates](roads.md) target seven road segments. A licensed key and display-rights confirmation are required to test actual segment availability, directions and dates against this basemap. A successful response represents only the nearest returned segment. The timestamp denotes acquisition time. Colour uses current divided by free-flow speed, with thresholds of 0.45 and 0.75. A reported closure has its own style. Missing segments remain neutral. These are sample points, not a complete network. No paid traffic tiles are downloaded, persisted or included in recording mode. No separate incident service is claimed.

### Webcams

The [current webcam audit](webcams.md) supersedes the original directory checks. No public player is active and the application presents no redirected webcam links.

## Verification

The historical v2 release passed 73 Python tests, six TypeScript tests, Ruff checks and the production Vite build. In the final 15:57 UTC browser run, the three-second camera sweep yielded **58.6 FPS** at 1440 × 900 and **59.6 FPS** at 390 × 844 on the same desktop GPU. The 45-second tour took 45.15 seconds. Live station boards were unavailable during the final run. That run exercised the scheduled fallback. The [previous run](recovery.json) recorded a prediction-based selection with live boards. At 15:58 UTC the four fresh products were Pully weather, PRECIP radar, St-Prex level and LéXPLORE temperature. The aircraft snapshot had expired and the transit service was returning HTTP 504.

[Playwright smoke checks](../tests/smoke.mjs) measure actual Cesium post-render events over a three-second heading sweep of approximately ±3.15° at the opening after warm-up. Runs used Windows, a Ryzen 7 7700X, NVIDIA GeForce RTX 4070 via ANGLE Direct3D11 and headless Chrome. The 390 × 844 touch viewport uses the same desktop GPU and device scale factor 1. It cannot validate the physical-phone target of 30 FPS. The desktop target is 45 FPS. Performance varies with camera, loads and GPU. The optimized 15:53 UTC pass measured 59.3 FPS at 1440 × 900 and 60 FPS in emulation. See the JSON report for the latest measurements. The [tour test](../tests/tour.mjs) exercises all bookmarks, a 45-second reduced-motion visit, search, gauge location and a share-link reload.

## Expansion queue

The 60-source objective is an expansion target. Validate scope, permission, schema, timestamps, update interval, coverage around Lausanne and failure behavior before including any additional source. Candidate families are cantonal air quality, measured pollen, weather warnings, FEDRO roadworks, public parking occupancy, charging-point availability, rail disruption notices, bathing-water reports and independent lake wind stations. Another field from a connected station would not change the total.
