# Street and track coverage

The city has two separate scales of road data.

* The existing regional [road layer](roads.md) has 2,596 drawing lines and is still available in the aerial view. Its simplified geometry carries no reliable lane directions or height profiles. It is not counted as navigable street mesh.
* Across 26 one-kilometre survey tiles the street index contains **3,112 surface road fragments, 612 distinct nonempty names, 258.465 km**. This is the searchable street-surface footprint. The same 258.465 km receives moving-radius high-detail mesh. These are summed OSM centreline lengths in LV95, including both mapped carriageways on divided roads. They are not lane-kilometres, a count of legally walkable streets, or a statement that every metre can be followed by bus. Motorways are included in the road data. Portions of the local area outside the 26 tiles have aerial imagery and terrain but no detailed street reconstruction.
* Another **400 rail fragments, 57.651 km** include 43.106 km railway, 7.629 km light rail, 4.380 km tram, 2.022 km narrow-gauge LEB and 0.514 km of m2 surface tracks at Grancy. Parallel sidings count separately. The full street and rail download contains 92,301 sampled vertices. The edges layer adds 46 pier ways and four mapped platform ways around Bourdonnette, Montelly and Provence. These represent outlines and edge strips, not full stations.

The coverage follows the [forest grids](forest.md). It includes Ouchy, central Lausanne, the Cathedral, Saint-François, Flon, Bessières, Gare, sections of Vidy and parts of the m1 corridor. The edges of the footprint are irregular. Distant streets do not require resident meshes. The renderer batches surfaces, curbs, lighting, crossings, contact wires, benches and signal heads into one opaque primitive per occupied 180 m cell. It loads cells near the camera, discards distant ones and switches to the orthophoto above the city. Narrow screens use the smaller radius. Wetness affects the reflectivity and shading of the road material. Signal phases are simulated.

## Source and reproduction

The OSM extracts [streets.json](../public/streets.json) and [street-edges.json](../public/street-edges.json) are derived from the [BBBike Lausanne extract](https://download.bbbike.org/osm/bbbike/Lausanne/), © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Retain attribution and download access. Elevation and crown inputs are © swisstopo swissSURFACE3D. See the [road audit](roads.md) for the exact source version. To regenerate after building the forest cache and placing the matching PBF in the transport scratch folder, run from the project root

```powershell
uv run scripts/streets.py
uv run scripts/street_trees.py
```

The original 57,377 inferred crown records and original GLBs remain in the forest folder. The derived street models in the trees folder suppress 963 apparent on-lane crown centres and narrow others alongside carriageways. They render up to 56,414 inferred crowns in three detail levels. The seasonal branch and foliage appearances approximate mixed deciduous and evergreen cover. They do not identify species or date actual leaf drop.

## Grade checks and limits

The importer samples the 1 m LV95 ground raster along real OSM ways at most 4 m apart, applies local filtering and converts horizontal coordinates to WGS84. It uses the numeric LN02 heights consistent with the existing browser terrain, with 0.39 m display clearance for streets and 0.40 m for rail to mitigate clipping by coarser terrain triangles. It does not establish surveyed WGS84 ellipsoidal elevations. Bessières and Grand-Pont use inferred profiles between LiDAR approach samples. Bessières is roughly 516 m above the scene datum, separated by over 20 m from Rue Saint-Martin. Check with the street tests.

For Gare, along-track filtering removes ground dips at underpasses in the station approaches. In a 5 m sample check from Lausanne, the first gap over 4 m from a raw rail vertex occurred at 2,170 m westbound along IC5 relation 1412079 and 2,275 m eastbound along R1 relation 402831. These are data limits, not live service claims. The Grancy portal and short span use a longitudinal profile inferred from LiDAR on the approaches. The Prilly double track shares one longitudinal profile where the ground grid follows a lower embankment. Both corrections are approximations. No underground segments are rendered as track mesh. Accuracy on other bridges and minor sidings varies.

Surface widths use OSM width or lane tags where possible, then class defaults. Street furniture placement, pavement dimensions, utility supports, lane paint and amber phases are inferred. The importer excludes explicit tunnels and covered ways, normalizes reversed one-ways and retains bus tags. It does not resolve all turn restrictions, every platform, grade separation, curving junction curb or boulevard median. Unmapped driveways, stairways and footpaths are not general routing data. Adjacent orthophoto and mesh seams, varying terrain resolution, local clipping and building conflicts can remain, particularly at sharp changes of grade. The map is unsuitable for real-world navigation.

## Station approach display correction

During the IC5 review, sampling the highest available swisstopo terrain at 5 m intervals along the alignment found terrain up to 0.83 m above the smoothed track near 700 m west of Lausanne station. A smooth local display correction reaches 1.34 m near that point and tapers to zero outside the affected approach. Both the rail ribbons and vehicle path read the same adjusted heights. The original sampled data stays unchanged. The compensation is graphical and is unsuitable for railway engineering. The far banks and paths beneath bridges can still clip at coarser terrain levels.

## Street materials and vehicles

The five shapes in `scripts/civilian.py` use one shell and one wheel primitive per model. Each wheel node can rotate independently. The shader uses a material index for the paint, glass, trim, lamp and wheel surfaces. Reflections approximate the sky and street, without a second scene pass. The animation interpolates the fixed 20 Hz simulation steps. The short civilian routes remain illustrative.

The [CC0 Poly Haven materials](https://polyhaven.com/license) are served locally. The road texture is a 512 px version of [Asphalt 02](https://polyhaven.com/a/asphalt_02). The shared 1024 px branch atlas uses [Fir Tree 01](https://polyhaven.com/a/fir_tree_01) twigs and [Tree Small 02](https://polyhaven.com/a/tree_small_02) leaves. Each survey instance has a stable rotation and three levels of detail. No image requests go to the texture provider during exploration.
