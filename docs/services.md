# Following a Lausanne departure

Open **Follow a bus**, **Metro** or **Follow a train**. You can also choose **Departures** in Map or Layers. Search for a line and a stop, e.g. **2 Beau-Rivage**, or add the local time. The picker searches both scheduled and updated call times and handles accents. Times follow Europe/Zurich, including service days that extend after midnight.

**Under way** shows active trips in the indexed area. The list prioritizes vehicles near available street or rail geometry and reliable data. **Upcoming** covers regional entries in the next hour. The **3D** filter checks the current point against the street network. Turn it off to see upcoming departures and underground sections. Line 2 passes Ouchy and Saint-François. Select a service listed at the actual stop rather than assuming a specific departure exists. Metro m3 has no scheduled runs in this timetable.

Select a row to preview the service. Open **Stops and times** to inspect the indexed stop list, with changed times next to the original schedule. Select **Follow** to descend behind that same 3D model on supported surfaces. **Left** and **Right** look out of the corresponding passenger windows. **Chase** returns to the rear view. **Exit** or Escape ends tracking. Map markers with a matched trip and departures with an arrow in station panels refer to the same service IDs.

## What you are seeing

| Display | Evidence |
| --- | --- |
| Timetable / Scheduled | Swiss GTFS calendar and times. The location is simulated along a mapped line. |
| Prediction | An arrival or departure forecast for the trip. A delay may be carried through later calls until superseded or explicitly cleared. |
| GPS | A recent, service-matched position from a separately configured measured feed. See [configuration and freshness](positions.md). The default installation has no measured feed. |
| Simulation | Independent demonstration sections under Layers. The introduction and civilian traffic are also simulated. |

The regional index contains selected calls, not entire intercity routes. A train's headsign can point beyond the last indexed station. The models represent likely vehicle families. Timetable identifiers do not confirm the physical vehicle, livery or trainset assigned to that particular departure.

The backend polls eleven station boards every minute under normal conditions. HTTP backoff, outages and missing forecasts can reduce coverage. A separate Swiss GTFS-RT Trip Updates adapter takes priority when configured. The browser refreshes the list every 30 seconds and the selected journey every 15 seconds. All times are absolute. Changes can move the indicated trip forward or back. Cancellation stops rendering the service. A selection never switches to the next bus. During an interruption the browser identifies failed refreshes and marks old forecasts stale. New successful responses use the timetable when predictions have expired.

Movement is interpolated by distance over connected mapped ways. Very short acceleration and braking ramps preserve endpoint times. Rounded or simultaneous events can require smoothing. For zero-duration intermediate stops the simulation budgets up to 6 seconds for buses, 12 for metro and 20 for rail where possible. The stop list preserves published times separately. Braking, road traffic, arrival at a particular signal and exact door-open times cannot be observed through departure boards.

3D coverage requires the matching type of street or track, usable heights and enough length for the entire vehicle. It cannot be guaranteed from a single point. The stop diagram covers gaps and most of the underground m2. The same service resumes automatically on a supported section. No surface route is fabricated through tunnels.

## Reproducible checks

- GET `/api/departures` returns a timestamp, timetable version, measured feed status and regional services. Pass a URL-encoded service ID to `/api/journey?id=…` for ordered calls and leg geometry. Both APIs are read-only.
- `node tests/live-follow.mjs` checks an actual journey, polling across a camera switch, and narrow-screen metro and train views. Run during service with active surface departures.
- `node tests/service-sections.mjs` replays specific indexed journeys from the December 2026 release to inspect IC5, m1, LEB R20, m2 and line 2. It shifts the clock in the isolated test browser for consistent coverage. These images in `.scratch/sections` are QA replays.
- `node tests/record-service.mjs` records an actual line 2 selection with the current timetable clock and day lighting. This requires a running service, Chrome, FFmpeg and NVENC. The silent movie is written under `.scratch` by default.
