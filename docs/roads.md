# Night road geometry

The [road layer](../public/roads.json) provides **2,596 lines with 25,843 vertices** for nighttime cartography. It contains no traffic observations, road lighting measurements or simulated vehicles. It contributes zero live feeds.

This extract is © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), provided under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The source was the [BBBike Lausanne PBF](https://download.bbbike.org/osm/bbbike/Lausanne/), modified 12 December 2026 at 16:40:43 UTC. Its SHA-256 was `D6BE656FF4C7EB9F4EC14302DF7CE19D347A103A5E9564FFEB5C440DDF07CC4F`. Serve the derivative at `/roads.json` and preserve attribution, download access and licence when redistributing.

## Processing

The [offline importer](../scripts/roads.py) keeps motorways, trunk roads, primary, secondary and tertiary roads, their links, residential streets and unclassified roads. It skips road areas and ways tagged as tunnels, covered, underground or on negative layers. Bridge centerlines are included. The layer contains no deck heights, so a terrain-draped bridge can sit below its actual deck. Incomplete OSM tagging can also affect surface classification.

The importer clips each edge to 6.52–6.73° E and 46.47–46.59° N. Missing coordinates and excursions beyond the envelope split the line. Douglas–Peucker simplification uses an approximate 1.25 m local tolerance between junctions. Coordinates are then rounded to five decimal places. The drawing paths join at shared OSM node IDs only. They do not encode travel directions or turn restrictions.

The output is a JSON array of lines. Each line is an ordered array of WGS84 longitude and latitude pairs in decimal degrees. The 490,234-byte build passed bounds, duplicate-neighbor and tunnel-filter checks. Packing retained all 23,247 simplified edges exactly once.

## Rebuild in PowerShell

Run from the repository root. Reuse the PBF from the [transport import](transport.md) when available. The public download is refreshed periodically.

```powershell
New-Item -ItemType Directory -Force -Path .scratch/transport
if (-not (Test-Path .scratch/transport/Lausanne.osm.pbf)) {
    Invoke-WebRequest -Uri 'https://download.bbbike.org/osm/bbbike/Lausanne/Lausanne.osm.pbf' -OutFile .scratch/transport/Lausanne.osm.pbf
}
uv run --with osmium==4.4.0 scripts/roads.py .scratch/transport/Lausanne.osm.pbf
```

## Lac Léman shoreline

The [shoreline mask](../public/leman.json) is a separate static derivative, © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), licensed under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Keep the attribution on the map and make the derivative downloadable at `/leman.json`.

The local Lausanne extract included only 419 of 557 outer ways of [Le Léman, relation 332617](https://www.openstreetmap.org/relation/332617). The [full OSM relation endpoint](https://api.openstreetmap.org/api/0.6/relation/332617/full.json) returned the complete geometry on 13 December 2026. Relation version 367 was dated 4 December 2026 at 12:24:37 UTC. Each outer endpoint joined exactly two ways. Following shared node IDs, reversing individual ways when necessary, produced a single counterclockwise ring with 24,253 WGS84 longitude and latitude pairs including the repeated closing vertex.

The mask retains all mapped shoreline vertices, including connected quay outlines where present. It omits interior island rings and separate piers. The polygon supports color grading only. It provides no measured water elevation or navigation guidance.

The [Ouchy basin supplement](../public/ports.json) contains three closed counterclockwise rings from the same BBBike PBF, © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), licensed under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). These are the [CGN basin](https://www.openstreetmap.org/relation/1232069), [Lausanne-Ouchy ferry basin](https://www.openstreetmap.org/relation/1232071) and [Port d’Ouchy marina](https://www.openstreetmap.org/relation/1232073). Their 110 vertices include closing points. Union these areas with the main mask because the marina overlaps it. The marina boundary includes berths and some piers. Keep the derivative available at `/ports.json`.

## Traffic sampling locations

The seven [sampling coordinates](../server/traffic.py) were checked against the original December 2026 PBF, © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Each falls within 1 cm of its intended mapped centerline by construction. This measures agreement with the extract only. TomTom coverage, segment matching and travel direction still require licensed feed verification.

| Road | Latitude | Longitude | OSM way |
| --- | ---: | ---: | ---: |
| A1 southbound | 46.5480747 | 6.5686331 | 186498004 |
| A9 westbound | 46.5425089 | 6.6491435 | 41994674 |
| Rond-Point de la Maladière | 46.5170965 | 6.6044 | 194465868 |
| Avenue de Rhodanie | 46.5103146 | 6.6192624 | 541679356 |
| Avenue d’Ouchy | 46.5108393 | 6.6288126 | 461919241 |
| Place Chauderon | 46.52338 | 6.6254162 | 33590712 |
| Place Saint-François | 46.5195509 | 6.6326174 | 8019818 |
