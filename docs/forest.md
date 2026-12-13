# Urban forest data audit

**57,377 inferred crown segments** from the 2025 ©swisstopo **swissSURFACE3D** airborne laser survey. This regional sample covers 26 one-square-kilometre grid cells. It includes water, parts of neighboring municipalities and a narrow western extension to EPFL. It contributes **zero live feeds**. A segment can contain several trees, a hedge or part of one large tree. No surveyed stems are included.

## Source selection on 13 December 2026

* Lausanne's [28 May 2024 canopy model](https://viageo.ch/md/675acb60-2ce2-4a1f-a234-c0a351b83af5) is listed as free in LV95 at 25 cm resolution. Viageo requires sign-in for the GeoTIFF. The [city's processing notes](https://viageo.ch/uploads/resource_documents/67b86b8a7d91b580352004.pdf) describe a 3 m threshold and a different vegetation classification from the federal product. A municipal release needs access through Viageo and review of the [municipal conditions](https://www.lausanne.ch/prestations/cadastre/geodonnees-acquisition-utilisation.html). The [city tree register](https://viageo.ch/md/ec6be318-2a1d-49bb-8511-238f9537a318) linked to a viewer without a verified open bulk download on its listing. Individual records were not reconciled.
* The [federal STAC query](https://data.geo.admin.ch/api/stac/v1/collections/ch.swisstopo.swisssurface3d/items?bbox=6.553,46.499,6.656,46.552&datetime=2025-01-01T00:00:00Z&limit=100) returned HTTP 200 and 2025 COPC assets. The Ouchy-area [example tile record](https://data.geo.admin.ch/api/stac/v1/collections/ch.swisstopo.swisssurface3d/items/swisssurface3d_2025_2537-1151) had an update timestamp of 2026-03-26T13:37:35Z. The byte-range test returned HTTP 206. The STAC year identifies the survey vintage. Its January 1 placeholder does not establish a flight date. The open-water grid cell 2536-1150 returned 404 and is absent from the catalogue.
* The [federal terms](https://www.swisstopo.admin.ch/fr/conditions-utilisation-geodonnees-et-geoservices-gratuit) permit transformation and distribution including commercial use with attribution. Keep **©swisstopo** visible on maps, captures and publications, and with redistributed data.

## Reproduction

The checked-in assets in [the forest index](../public/forest/index.json) run without a processing environment. Run these PowerShell commands from the project root for a rebuild or checks.

```powershell
# Fetch missing COPC ranges and rebuild all assets. Budget several hundred MB on first run.
uv run --locked --script scripts/forest.py
# Rebuild using existing .scratch/forest/grids only
uv run --locked --script scripts/forest.py --cached
# Check the shipped layer against four small, current SWISSIMAGE views
uv run --locked --script scripts/forest.py --spot-check
# Verify the manifest, data and all rendered instance transforms offline
uv run --locked python -m pytest tests/test_forest.py -q
```

The [script](../scripts/forest.py) uses laspy with lazrs for HTTP range reads, NumPy for rasterization, SciPy and scikit-image for segmentation, and pyproj for coordinates. These have a separate [lockfile](../scripts/forest.py.lock). The script checks the COPC horizontal CRS against EPSG 2056. The [second-cycle specification](https://www.swisstopo.admin.ch/dam/fr/sd-web/1IVcZ2Qv9bVF/swissSURFACE3D_Produktinfo_Zyklus_2_FR.pdf) defines vertical heights as LN02 / NF02, EPSG 5728.

1. Read octree levels 0 through 2 for a bounded sample of 62,052,652 points, including 17,137,112 ground returns and 31,447,547 vegetation returns. These levels omit finer returns in the original cloud. Coverage is grid columns 2536–2539 and rows 1150–1154 excluding 2536-1150, columns 2536–2538 on row 1155, and columns 2532–2535 on row 1152. The [manifest](../public/forest/index.json) includes the exact WGS84 bounds of each tile.
2. On a 1 m grid take minimum class 2 ground and maximum class 3 vegetation. Mask classes 6, 9, 14, 15, 17, 26 and 27 and their immediate neighbors. Fill ground gaps using the nearest observation within 8 m and a 3 × 3 median filter. Subtract the ground and reject vegetation below 3 m or at least 55 m high.
3. Smooth with a Gaussian of sigma 1.1 m, detect peaks using a 7 × 7 maximum filter and watershed the supported canopy. Require a local peak height of at least 4 m and a segment area of at least 8 m². Convert area to an equivalent radius capped at 12 m. Use 24 m of adjacent tile context and assign peaks to half-open tile bounds. The median exported height is 12.3 m and the median radius 4.8 m.
4. Each JSON row contains longitude, latitude, ground LN02, estimated height above ground and estimated radius, with all lengths in metres. [GLB packing](../scripts/forest_model.py) uses these values in the local scene convention. The terrain service in this viewer places Ouchy near 373 m. Raw LN02 values are used as local rendering heights for alignment. This does not convert the Swiss vertical datum to geodetic ellipsoid heights. Do not use these 3D offsets for surveying or changing the water surface.
5. The [renderer](../src/forest.ts) loads the GLBs for visible tiles in groups of up to three concurrent requests. The 26 GLBs total about 2.25 MB. Each uses GPU instancing with three distance bands, retaining larger crown patches at distance. The separate JSON arrays are available for inspection and tests and are not loaded during rendering. Color, silhouette and trunk width are illustrative. The renderer draws no stems at the farthest detail level. Survey gaps, overhanging crowns near buildings, terrain simplification and the outer edge of the sample can cause visible discontinuities.

## Alignment and browser checks

On 13 December 2026, the [SWISSIMAGE WMS](https://docs.geo.admin.ch/visualize-data/wms.html) returned HTTP 200 on four 256 m square checks. Each sampled the average fraction of pixels with green above 1.04 times red and 1.08 times blue in a 6 m square around each peak. For comparison the last column uses all pixels in the view.

| Scene | Peaks sampled | Green near peaks | Green overall |
| --- | ---: | ---: | ---: |
| Ouchy | 95 | 83.9% | 17.0% |
| Mon Repos area | 166 | 79.3% | 31.9% |
| Sauvabelin | 432 | 97.4% | 86.8% |
| Avenue d’Ouchy | 198 | 65.5% | 24.0% |

These percentages measure color overlap only. Grass, shadows, survey timing and the orthophoto perspective affect them. A separate visual check found the Ouchy marina basin, greenhouse center near Mon Repos and tower clearing at Sauvabelin free of crown centers. The street sample had the lowest overlap. No accuracy or completeness estimate is inferred.

Four offline tests passed. A local headless Chrome run with Cesium and Playwright loaded the Swiss basemap, terrain and building tiles at the opening, Ouchy pier and Sauvabelin. Respectively 16, 18 and 6 forest tiles were visible at 1080 × 720. An isolated renderer check exercised all three detail bands, lighting, opacity, hiding and cleanup. These checks do not establish frame rates on a physical phone.
