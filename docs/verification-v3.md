# Lausanne Live 3.1 | Verification, 13 December 2026

[Open the visual review](gallery.html) · [Fleet references](fleet.md) · [Geometry and coverage](streets.md) · [Architecture](architecture.md) · [Benchmark log](benchmark.json)

The application runs on the existing loopback Docker deployment. Choose the language at upper right, then **Follow a bus** and **Follow** for the Ouchy ride, or **Follow a train** and **Follow** for the IC5. The vehicle keeps moving when changing camera. Escape and Exit restore exploration nearby. The source archive excludes recordings, caches, local configuration, dependencies and raw survey downloads. Existing local camera settings and the original ZIP were left intact.

## Verification results

- Baseline included six frontend tests and 73 Python tests. The supplied ten kit checks ran independently before integration.
- The updated suite passes 30 Node tests, including the kit checks, and 73 Python tests. Ruff, TypeScript, label validation, Vite production build and Compose health checks passed.
- The deployed application served its root, worker script, health, route data, street data and ICN cab successfully. In the 18:32 CET service snapshot, the station, radar, transit, lake, LéXPLORE and aircraft sources were active. Bike data was stale, regional Lime coverage unavailable and the separate licensed traffic layer unconfigured. These change over time.
- The desktop and touch-layout browser checks covered transit selection, map operations, language changes, lake, radar, lighting, source status, forest and clean recording mode. The four-stop tour completed in about 45 seconds. All six panels, sources and credits were checked in FR, EN and DE at 1440 and 390 pixels. The narrow layout was adjusted after the first test caught overlapping controls. No public camera links, redirects or third-party webcam requests appeared. An isolated denied-player fixture passed in both viewports.
- All ten example sections loaded and followed in the production browser. [Line captures](v3/lines/) include the m2 diagram, resurfacing and return to a diagram. Mapped transit predictions can only be followed while the path and timestamps support it. There is no individual vehicle telemetry in a simulated ride. Isolated tests checked clear, 93% low cloud, rain, dusk, night and stale inputs at the same location. The live feed is untouched by these tests.
- The two continuous local MP4s are silent real-time screen captures of the running viewer with daylight explicitly selected. They include selection, the approach, chase, both window cameras and exit. Frame timestamps from Chrome determine playback duration. FFmpeg encodes 1440 × 900 H.264 at 30 fps. The comparison stills include both evening automatic light and a daylight override. No concept art or source photos are used as screenshots. The IC5 review found a terrain mismatch near the west approach. The revised shared rail and vehicle profiles have at least 0.33 m of clearance in the 5 m centreline sample between 400 m and 1,050 m along the route. See [the profile notes](streets.md).

## Performance

Headless Chrome 158, WebGL 2 via ANGLE Direct3D 11, NVIDIA RTX 4070, 1440 × 900, pixel ratio 1. The benchmark samples actual Cesium post-render callbacks on the Vite diagnostic build against the local service. The table uses elapsed milliseconds between frames. These measurements preceded the final IC5 terrain clearance adjustment, which changes a local height calculation at load time and the ballast edge profile. Stalls count intervals over 50 ms. No screen capture was active during this run.

| View | FPS | Median ms | 95th ms | 99th ms | Maximum ms | Stalls |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Opening | 56.25 | 16.6 | 19.1 | 71.5 | 95.1 | 6 |
| Rotating at street level | 60.08 | 16.7 | 19.2 | 20.8 | 22.5 | 0 |
| Street in fixture rain | 60.06 | 16.6 | 19.0 | 21.0 | 22.7 | 0 |
| Bus chase | 59.62 | 16.6 | 19.3 | 22.8 | 32.3 | 0 |
| IC5 chase | 55.88 | 16.8 | 20.3 | 27.1 | 57.2 | 1 |

All seven long intervals coincided with pending tiles. Concurrent work does not establish the cause. Earlier rapid turns averaged [42.48](benchmark-before-turn-tuning.json) and [43.88 FPS](benchmark-before-worker.json). The final version reduces requests during rotation, offloads aerial tile colour processing to a worker and reserves the regional light raster for aerial heights. Timing varies with cache and network conditions. Short runs do not guarantee sustained rates everywhere.

The benchmark alternated bus and train ten times, checking the selected model and camera controls each time. The post-collection JS heap was 290.1 MiB before visiting the rail corridor and then 363.7, 364.7, 365.3, 366.4 and 366.3 MiB after cycles 2, 4, 6, 8 and 10. Estimated building tile memory rose from 20.9 to 64.6 MiB. The final view retained a longer consist and different tiles. Pre-update and post-render listeners stayed at five and four. These short stability measurements exclude total VRAM. The 390 × 844 touch emulation measured 59.92 FPS opening and 59.99 FPS bus chase on the desktop GPU. Physical phone performance is untested.

## Scope and remaining differences from the target

- The streaming road mesh covers 258.465 km across 3,112 fragments and 612 named streets. That length is available for high-detail rendering near the camera. There are 57.651 km of rail fragments including parallel tracks. Both figures count mapped geometry. Only selected spans have checked follow paths. [Street notes](streets.md) distinguish this from the regional aerial layer and explain height approximations.
- The appearance is a stylized reconstruction using actual building volumes with inferred façades. It falls short of the supplied photorealistic target. Roof forms and landmark silhouettes depend on the source tiles. The station, cathedral, Château d’Ouchy and bridges do not have fully surveyed, bespoke façades. Window rhythm, shops, balconies and vegetation can differ from the street. Orthophoto softness outside road edges, terrain seams, repeated textures, occasional clipping and loading changes are visible.
- The renderer uses Cesium WebGL 2, custom shaders, contact shading, depth effects, moving detail radii and instanced trees. Rain is based on the mean intensity of a fresh ten-minute total, and fog is an estimate. There is no full shelter model for every canopy. The road material approximates wet reflections. Shadows are local approximations. Street and vehicle updates still use the main thread.
- Ambient traffic uses lane-following, signal and spacing logic. The simulation cannot resolve every junction conflict, turn restriction, crossing, rail switch or bus bay. Vehicles may enter or disappear at the ends of valid lanes. Camera clearance uses nearby streamed walls. Trees, overhead equipment and tight bends can obstruct a shot. The m2 diagram covers its approach and departure around the Grancy section. Other unsupported underground legs end the follow or offer a separate simulation.
- Nine fleet families are reconstructed. Livery estimates, some rear details, roof hardware, branding and actual service assignments remain approximate. The model sheets document the reference comparisons and remaining gaps. No factory colour certification, full vehicle survey or guaranteed per-departure assignment is claimed.
