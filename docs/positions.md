# Measured transport positions

The [Swiss open mobility platform](https://opentransportdata.swiss/en/cookbook/realtime-prediction-cookbook/gtfs-rt/) publishes trip updates and excludes VehiclePositions from its national GTFS Realtime offering. Departure predictions can reflect delays while the vehicle's location between stops is still estimated. A Swiss GTFS token alone cannot enable GPS tracking. As of 13 December 2026, we have no verified public feed of measured positions for tl, LEB or SBB in Lausanne.

The [Canton of Vaud](https://www.vd.ch/mobilite/loffre-de-mobilite-a-votre-disposition/metros) lists m3 as a future project. It has no current passenger runs to follow.

## Enable a measured feed

Only configure a source if the provider confirms that the positions are measured on the vehicles, permits their display and uses matching Swiss timetable identifiers. [GTFS Realtime VehiclePositions](https://gtfs.org/documentation/realtime/feed-entities/vehicle-positions/) can carry coordinates from different positioning systems. The wire format alone cannot establish the method used to obtain them.

1. Install the matching regional timetable index described in [Transport and aircraft](transport.md). The server opens `GTFS_DB` read-only.
2. Set `SWISS_VEHICLE_POSITIONS_URL` in the local server environment or private `.env` file to the operator’s direct, credential-free HTTPS endpoint. Omit any query or fragment. Redirects are disabled.
3. If required, set `SWISS_VEHICLE_POSITIONS_TOKEN` to the operator's bearer token without the Bearer prefix. Keep `SWISS_GTFS_TOKEN` separate. Never put secrets in the URL or client bundle.
4. Restart the server or recreate the app container. Clear the URL and restart to turn off position requests.

The server fetches on demand with at least 15 seconds between requests per process, up to 5,760 requests a day per worker. It respects longer Retry-After intervals on HTTP 429 and 503. Requests time out after six seconds and the decoded response limit is 12 MiB. No operator credentials or raw vehicle identifiers are returned to browsers.

## Verify coverage

The departure response contains a `positions` status. Only a matched run with a fresh `gps` field has a measured point. Inspect `gps.at` for the actual measurement time in Unix seconds. Latitude and longitude are WGS84 degrees. Optional heading is clockwise degrees from north and speed is metres per second. The stopped field requires an explicit stop sequence and vehicle status. An absent field means unknown.

| Status | Meaning |
| --- | --- |
| `off` | No URL configured. No requests made. |
| `ok` | The source returned a valid snapshot. It may contain zero matching runs. |
| `stale` | The feed time or all otherwise eligible measurements are outside the freshness window. |
| `unavailable` | Configuration, connectivity, payload or timetable validation failed. |

The adapter accepts full protobuf snapshots. A supplied feed version must match the installed timetable. Each eligible vehicle needs a unique scheduled trip ID and a valid service date for today or yesterday in Zurich time, including overnight trips. The service calendar and any supplied route ID must agree. The join uses the exact service day and trip ID. There is no matching by proximity or line number.

Both feed and vehicle timestamps must be at most 45 seconds old when read. Future timestamps are rejected. A cached fix expires at its own deadline, even before the next poll. The adapter discards missing, ambiguous or out-of-area coordinates. An unavailable feed yields no measured positions. Route interpolation and prediction remain available independently.

Run `python -m pytest tests/test_positions.py -q` to check these rules with isolated protobuf fixtures and a mock HTTP transport. A successful local test does not establish operator coverage.
