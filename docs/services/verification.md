# Lausanne Live 3.2 verification

Verified in Chrome on 13 December 2026, using the production Compose service at [localhost](http://127.0.0.1:8090/). The source archive includes this report, the application, regional index and screenshots. The silent MP4 is delivered separately. Timings and sample availability will vary.

## Current departures

The [departure list](departures.jpg) uses the installed timetable, version 20261210, and fresh predictions where available. The 19:26 Zurich [sample](http.json) contained 356 current and upcoming runs, including 34 bus, 6 metro and 11 train predictions. There were no measured reports. This sample is not a count of vehicles on the road.

The [preview](preview.jpg) and [third-person view](chase.jpg) show line 2 toward Maladière-Lac. The service stayed selected across three HTTP responses and a stop at Jordils during the [browser test](check.json). See the [left](view-left.jpg), [right](view-right.jpg) and [return to chase](view-chase.jpg) views. The [mobile metro](mobile-metro.jpg), [progress](metro-progress.jpg) and [train](mobile-train.jpg) screens used a 390 × 844 desktop browser viewport.

The separate **LausanneLive-v3.2-line-2.mp4** recording follows a different current line 2 service toward Désert. The forecast changed from +2 min to +1 min while the same service stayed selected. The selected camera briefly rises and repositions as the new forecast advances the simulated position from the approach to St-François to the Bel-Air leg. This is a timing correction. The [trace](recording.json) records the state. Day lighting was selected for visibility. The clock and departure feeds ran unmodified. This clip predates the final fix to dwell at equal-minute calls. The stop retest below uses the corrected release.

## Render and API checks

- The continuous capture covers 49.63 seconds at 1440 × 900. Chrome emitted 2,718 timestamped frames, about 54.8 per second. Median frame spacing was 16.67 ms, p95 was 16.76 ms, and 13 gaps exceeded 50 ms. The longest was 650 ms. These measurements include browser capture overhead and UI transitions. The H.264 export uses 30 fps.
- Ten warm local HTTP reads per endpoint took a median 64.8 ms for the list and 15.65 ms for one line 2 journey. See [measurements](http.json).
- The production build, type checks, locale check, 36 JavaScript tests, 105 Python tests and Ruff checks passed. The Docker service became healthy after rebuilding.

## Controlled tests

The following images use the regional timetable with a shifted test clock to visit specific surfaces. They do not represent contemporaneous vehicle observations.

| Service | Screenshot |
| --- | --- |
| SBB IC5 near Lausanne | [Route overview](replays/train-preview.jpg) · [rear cab](replays/IC5.jpg) |
| m1 toward Renens | [Provence approach](replays/m1.jpg) |
| m2 toward Croisettes | [Grancy surface section](replays/m2.jpg) |
| LEB R20 toward Bercher | [Prilly](replays/R20.jpg) |
| tl line 2 | [Approach](replays/2.jpg) · [Beau-Rivage hold](replays/dwell.jpg) |

The [five journeys](replays/qa.json) all reached supported surfaces. The bus stopped at Beau-Rivage, held its position and continued to the next leg. The separate German browser test in `tests/position-follow.mjs` injected an artificial, stationary GPS report, expired it, observed a prediction fallback, and confirmed removal after cancellation. It made no changes to the operator feeds. See [measured positions](../positions.md) for the production requirement.
