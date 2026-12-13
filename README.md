# Lausanne Live

Follow a Lausanne trolleybus from above the rooftops down to the street. Change seats, look out either window, or pick a metro or train. The 3D city runs in a browser, with French, English and German controls.

[**Explore Lausanne Live**](https://lausanne-live.vercel.app/) · [**Original 3.2 download**](https://github.com/MEdaHad/lausanne-live/releases/latest) · [**Screenshots and checks**](docs/services/verification.md) · [**Data sources**](docs/services.md)

![Third-person view of a line 2 trolleybus in Lausanne](docs/services/chase.jpg)

Start the **45-second city tour** to see Ouchy, the station, Flon and the Cathedral. Open **Rain radar** to inspect recent precipitation frames and the Pully observations. For aerial exploration use **Map** and the eight place shortcuts, then return to **Street view**. The moving civilian cars are simulated. The separate measured traffic layer requires an authorized data source.

### What is live?

Choose a real departure by service, stop and time. The simulation uses the Swiss timetable and available delay forecasts to estimate each vehicle's position. A two-minute prediction changed to one minute in [our recorded line 2 trip](docs/services/verification.md). That update moved the estimated position for the same trip.

The standard installation has no onboard GPS feed. It distinguishes scheduled movement, live predictions and separately configured [measured positions](docs/positions.md). A stop diagram takes over underground and outside the supported street or track network. The models illustrate likely vehicle types. The simulation cannot identify the physical vehicle assigned to an individual trip.

### Try it locally

This release includes the application and regional timetable. Run it on your own computer with Docker and a WebGL 2 browser. Internet access is needed for 3D map tiles and live data. No API key is needed for the default experience.

Install Docker Desktop with its Linux engine enabled. In PowerShell, from the folder containing `compose.yaml`, run

```powershell
docker compose up --build -d --wait
```

Open [Lausanne Live](http://127.0.0.1:8090/). The [health endpoint](http://127.0.0.1:8090/api/health) lists each integration. Allow the initial data requests to complete. The service is bound to this machine. It requires an internet connection for Swiss tiles and live data and a browser with WebGL 2. The production UI, fonts, Cesium workers and API share an origin. No Ion token or user account is needed.

```powershell
docker compose ps
docker compose logs --tail=25 live
Invoke-RestMethod http://127.0.0.1:8090/api/health | ConvertTo-Json -Depth 4
docker compose down
```

If port 8090 is already used, set `$env:PORT = '8091'` in the startup shell and change the URL accordingly. Only create `.env` from [.env.example](.env.example) if configuring optional access. Keep it private. Recreate the service after a change.

## Exploring Lausanne

Choose **Follow a bus**, **Metro** or **Follow a train**, select a departure and press **Follow**. The **3D** filter prioritizes mapped surfaces.

- Search by line, stop, destination or Lausanne time. Try **2 Ouchy**, **m1**, **m2**, **LEB** or **IC5**. Open **Stops and times** for all indexed calls. The selected trip stays linked to its service day and trip ID. See [following a departure](docs/services.md) and [optional measured positions](docs/positions.md).
- **Chase**, **Left** and **Right** change the camera on 3D sections. **Exit** or Escape restores exploration. The stop diagram takes over in tunnels and uncovered areas. The background bus and the ten sections under **Layers → Simulation** remain separate demonstrations.
- **Street view** descends toward a nearby pavement. Drag to turn, use W/A/S/D or the arrow keys and adjust height with the wheel or Page Up and Page Down. Escape returns camera control. **Waterfront** moves to the quay. Use **Map** to bring back aerial markers, radar, the original Ouchy viewpoint, bookmarks and the guided tour.
- The independent simulated traffic switch controls anonymous vehicles. They do not contribute to measured traffic. Changing the weather layers never starts or stops atmospheric rendering. Local solar time is automatic. The lighting button cycles Auto → Day → Night → Auto. A shared URL can retain a lighting override.
- The first load needs terrain, buildings and imagery over the internet. Allow time for them to stream. Simulation surfaces and traffic may appear before surrounding terrain. Review [street coverage](docs/streets.md), [architecture](docs/architecture.md) and [fleet references](docs/fleet.md) for visual and geographic limitations.

## Using the map

- Drag to pan, scroll or pinch to zoom, and use the compass, pitch and plan-view buttons to reorient. Right-drag zooms and middle-drag tilts or rotates. The plan view looks vertically down onto the same terrain. The sun button cycles day, night and solar lighting. These controls never change observation times.
- Press `/` to search bookmarks, local landmarks and stations on the mapped metro and LEB corridors. Press Enter to fly to the first match. The language selector stores Français, English or Deutsch locally. Share copies the WGS84 camera, lighting, language and schedule preference to a URL. A loopback link works only where this application is running.
- Open **Transports** for vehicle visibility, observation ages, transit departures and flight snapshots. Solid markers indicate measurements. Hollow markers indicate positions estimated along a known route. Dotted outlines indicate opt-in timetable positions. Matched bus and rail markers and linked board rows open specific trips. Follow keeps that choice independently of map layer visibility. Dashes denote schematic metro and LEB alignments through the city. They do not indicate surveyed tunnel depths.
- **Lac** shows the reference at St-Prex and the temperature off Pully. **Météo** exposes radar playback, latest frame and a separately named low-cloud forecast. **Vélos** distinguishes the campus feed from the regional system. **Trafic** needs a licensed key. **Arbres** controls the LiDAR crown layer. The public UI omits webcams because neither catalogue entry has a confirmed authorized player.
- **Visite** runs four views in 45 seconds. Highlights use nearby active vehicles with a prediction or measurement. Reduced motion skips camera animation. The recording button hides controls, camera media and licensed traffic. It does not capture or save footage. Escape or the upper-right close button exits.
- The sources menu shows current independent feeds. Forecasts, static timetables, directory links, survey tiles, empty aircraft responses and stale observations never increase the count.

## Development and verification

Use Node 24, Python 3.12, uv and Chrome. Stop Compose before running a second poller on the same network. In the project directory use

```powershell
npm ci
uv sync --frozen
npm run build
uv run --frozen python -m uvicorn server.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

Open [the native production server](http://127.0.0.1:8000/), or run `npm run dev` in a second terminal for the Vite UI with the same API. For a Compose installation, run the following checks against port 8090. For native mode set `$env:BASE_URL = 'http://127.0.0.1:8000'` first.

```powershell
npm test
uv run --frozen pytest -q
uv run --frozen ruff check server scripts tests
npm run smoke
node tests/tour.mjs
node tests/webcam-smoke.mjs
node tests/live-follow.mjs
node tests/service-sections.mjs
```

The first three checks are offline. Smoke and tour use provider data. The webcam comparison fixture intercepts all requests locally. Browser tests default to installed Chrome. Set `BROWSER_CHANNEL=msedge` to use Edge. Recreate the source ZIP with `uv run --frozen python scripts/release.py`. The new archive is LausanneLive-v3.2.zip. The previous archive stays in place.

## Implementation

React handles controls, the inspector and server events. Cesium renders a continuous WebGL 2 scene and streams tiles on demand. A canvas projects cached route vertices, markers update independently of React frames, and the forest streams GPU-instanced tiles at three levels of detail. Weather tiles use bounded, content-addressed memory storage. FastAPI runs one asynchronous poller per provider. A single server-sent event stream sends the initial snapshot, subsequent changes and heartbeats. Secrets stay on the server. A read-only SQLite timetable index and packaged local geometry are sufficient for this regional deployment. No external database, persistent aircraft archive or PostGIS service is provisioned.

The included `data/gtfs.sqlite` is derived from **opentransportdata.swiss**, version 20261210. It powers the regional departure list, the timetable fallback and matching with station boards and optional GTFS Realtime inputs. Refresh the index using the [transport guide](docs/transport.md) when the source updates. The regional departure picker requires the included index.

## Evidence and operations

[3.2 departure and journey tests](docs/services/verification.md) · [3.2 features](docs/services.md)

[Screenshot gallery](docs/gallery.html) · [3.1 graphics checks](docs/verification-v3.md) · [Frame times and memory](docs/benchmark.json) · [Source audit](docs/sources.md) · [Deployment](docs/deployment.md) · [Attribution](public/credits.html)

| Scene | Screenshots |
|---|---|
| Opening and original viewpoint | [Arrival](docs/v3/opening.jpg) · [Ouchy before](docs/v3/before.jpg) · [Ouchy after](docs/v3/ouchy.jpg) |
| Transport | [tl bus](docs/v3/bus-chase.jpg) · [Turn](docs/v3/quay.jpg) · [ICN](docs/v3/train-chase.jpg) · [Fleet review](docs/fleet.md) |
| Ground and atmosphere | [Street](docs/v3/street.jpg) · [Automatic](docs/v3/automatic.jpg) · [Overcast fixture](docs/v3/weather-overcast.jpg) · [Rain fixture](docs/v3/weather-rain.jpg) |

To repeat the diagnostic runs, start Vite with `$env:API_BASE='http://127.0.0.1:8090'` and `npm run dev` while Docker is running. In another PowerShell terminal use `node tests/benchmark.mjs` and `node tests/conditions.mjs` against port 5173. These checks use development-only scene handles. Run them sequentially. The browser comparison uses `node tests/languages.mjs` against Docker. Generate isolated model sheets with `node tests/rail-views.mjs`. Capture a continuous silent screencast with `node tests/experience.mjs bus train photos` using installed Chrome, FFmpeg and NVIDIA H.264 encoding. Recordings and intermediate frames default to .scratch. Keep enough free disk space for JPEG frames. These recordings are separate from the source ZIP.

Map and captures © swisstopo and © OpenStreetMap contributors. Transit data from opentransportdata.swiss. Source: MeteoSwiss. Water levels from FOEN. Temperature from Bouffard et al., LéXPLORE via Datalakes. Full source links, transformations and licence details appear on the credits page.

## Distribution

You can explore the hosted site or download and run this release locally for free. The data, imagery and dependencies retain their original terms. See the [attribution page](public/credits.html) for provider links and the [transport notes](docs/transport.md) for the Swiss timetable and OpenStreetMap data. This is an independent visualization. Check operator information before travelling.
