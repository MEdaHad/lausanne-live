# Weather and lake sources

The server polls each product once per interval across all viewers. Each timestamp comes from a provider and is converted to UTC seconds. The browser renders local time in Europe/Zurich. Only healthy, fresh observations contribute to the live count. The low-cloud forecast is excluded.

## Probe record

These are samples from 13 December 2026, UTC. They document live integration checks and are never loaded into the app.

| Product | HTTP | Provider time | Value | Poll / expire |
| --- | --- | --- | --- | --- |
| [MeteoSwiss SwissMetNet](https://opendatadocs.meteoswiss.ch/a-data-groundbased/a1-automatic-weather-stations), PUY | 200 | 15:10 | 5.2 °C, wind 6.5 km/h from 346°, 0 mm in 10 minutes | 10 / 30 min |
| [MeteoSwiss PRECIP](https://opendatadocs.meteoswiss.ch/d-radar-data/d1-precipitation-radar-products), RZC | 200 | 14:25–15:25 | 13 five-minute frames, city anchor 0.70 then 0.00 mm/h at the endpoints | 5 / 20 min |
| [MeteoSwiss local forecast](https://opendatadocs.meteoswiss.ch/e-forecast-data/e4-local-forecast-data), NPROLOHS | 200 | 15:00 | 93% low cloud, point 100300 | 60 / 150 min |
| [FOEN Hydrological observations](https://data.bafu.admin.ch/en/dataproduct-water-observations), W at 2027 | 200 | 15:10 | 372.231 m above sea level, down approximately 1.4 cm in 24 h | 10 / 40 min |
| [LéXPLORE via Eawag Datalakes](https://api.datalakes-eawag.ch/datasets/448), y1 | 200 | 14:50 | 9.41 °C at 0.25 m depth off Pully | 10 / 90 min |

All five sources are public. Network failures and rate limits propagate to the per-provider retry loop. A corrupt or missing archive frame can be skipped independently. The map receives small PNGs with immutable content-addressed URLs. The server keeps a bounded cache in memory. Run one API worker or move this cache and polling to a shared service before adding replicas.

## MeteoSwiss

Source: MeteoSwiss. Open data may be reused with attribution. See the [download guidance](https://opendatadocs.meteoswiss.ch/general/download). Daily STAC requests use conditional ETags. When available, SHA-256 multihashes are checked on the original files.

* [PUY](https://data.geo.admin.ch/ch.meteoschweiz.ogd-smn/puy/ogd-smn_puy_t_now.csv) lies about 2.8 km from the map anchor at 456 m elevation. It was the closest automatic station in the [SwissMetNet inventory](https://data.geo.admin.ch/ch.meteoschweiz.ogd-smn/ogd-smn_meta_stations.csv). The server uses the latest row with a valid 2 m air temperature and keeps missing ancillary fields null.
* The [PRECIP catalogue](https://data.geo.admin.ch/api/stac/v1/collections/ch.meteoschweiz.ogd-radar-precip) publishes ODIM HDF5 composites by UTC day. Decode CHRZC RATE at the product end time in mm/h. Apply gain and offset, preserve missing masks, and treat values below detection as dry. The observed grid was 710 × 640 at 1 km in EPSG:2056. Its rounded WGS84 upper-left corner converts to 2,255,000 / 1,480,003 m. Snap the corner to its kilometre boundary after validating it. Reproject each output pixel centre with pyproj using nearest-neighbour sampling. The city anchor maps to zero-based row 327, column 283. Masked and dry cells are transparent. A missing reading has a null city rate. One WGS84 tile spans [6.30, 46.32, 6.94, 46.72]. The app does not imply street-scale meteorological resolution.
* The [local forecast](https://data.geo.admin.ch/api/stac/v1/collections/ch.meteoschweiz.ogd-local-forecasting) gives hourly low-cloud fractions at individual points. The app reports the value at postal area 1003, Lausanne. The shaded field interpolates the four nearest model points by inverse squared distance, masking places more than 12 km from the nearest point. Time of issue and forecast validity are stored separately. This layer estimates low cloud only. It has no satellite imagery. Its CSV is about 34 MB uncompressed once per hour on the server.

## Lake

* [FOEN Hydrological observations](https://data.bafu.admin.ch/en/dataproduct-water-observations), [open use with attribution](https://data.bafu.admin.ch/en/lizenz-und-quelle), are retrieved from the [FOEN GraphQL API](https://data.bafu.admin.ch/api). The [St-Prex station sheet](https://www.hydrodaten.admin.ch/fr/seen-und-fluesse/stationen-und-daten/2027) gives LV95 coordinates 2,524,982 / 1,148,505. The returned WGS84 coordinates agree with the EPSG:2056 conversion. The gauge is a regional reference for Ouchy. Its provisional W reading is a height above sea level. There is no verified geoid correction or local pier calibration, so the app leaves the mesh fixed. This lake is regulated.
* The live feed returned around twelve hours of uncorrected values. Maintain up to 24 hours of these readings in memory. On startup or after gaps, fill older samples with the official 10-minute means. Compare UTC instants exactly 86,400 seconds apart. The reference type accompanies each change. If the earlier instant is absent the change is unknown. No private access or unofficial hydrology relay is needed.
* Bouffard et al., [LéXPLORE Temperature Chain](https://github.com/LeXPLORE-Platform/thermister-chain#data), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), via [Datalakes](https://www.datalakes-eawag.ch/). Display values are rounded. The repository identifies separate software and dataset licences. The [surface channel](https://api.datalakes-eawag.ch/data/448/y1) is the shallowest temperature in the [provider's processing code](https://github.com/LeXPLORE-Platform/thermister-chain/blob/main/scripts/instruments.py). Match it to the [current file](https://api.datalakes-eawag.ch/files/recent/448) before displaying depth. The platform's documented survey position is 46.5002275° N, 6.6608353° E. The Level 2 data use 10-minute resampling and can include short gaps interpolated by the provider. The temperature represents that site and depth alone.

Run `uv run --frozen pytest tests/test_weather.py` for offline checks of timing, units, alignment, missing data, image registration and partial failures.

## 3.1 scene rendering

The atmospheric stage reads the forecast validity hour independently of retrieval time. It uses the 1003 low-cloud proxy in a drifting, depth-aware procedural sky with a distance haze term. No local cloud field is draped over the roads. Stale cloud data returns the renderer to a neutral sky. Only a fresh Pully accumulation starts local precipitation. The ten-minute total is multiplied by six for a visual intensity estimate. This calculation does not establish current instantaneous rainfall or a measured visibility distance. The streets darken in rain and dry gradually. Fog is a visual model. The controlled screenshots in v3 are labeled fixtures. The natural lighting setting uses the local solar vector. 

