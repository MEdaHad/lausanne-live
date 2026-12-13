# Lausanne Live | Vehicle references and visual checks

Reviewed 13 December 2026. The model sheets below contain renders of the shipped geometry in three controlled lighting setups. The source photographs remain with their publishers. No photographic billboard, factory finish code, certified mesh, serial number or individual vehicle assignment is implied.

## tl road fleet

| Model and angle sheet | Evidence and period | Modelling choices |
| --- | --- | --- |
| [HESS lighTram 19 DC](fleet/h19.jpg) | Modern generation, articulated. [HESS SwissTrolley family sheet for Biel](https://www.hess-ag.ch/fileadmin/user_upload/Hess/Bus/lighTram/lighTram19/Flyer_lighTram/Flyer_SwissTrolley_DC_Biel_FR_Web.pdf) is a dimension proxy. Lausanne appearance was checked against [813](https://www.bus-bild.de/1200/tl-nr-813-hess-lightram17419-215786.jpg), [802](https://www.bus-bild.de/1200/tl-nr-802-hess-lightram17419-215785.jpg) and [earlier 870](https://www.bus-bild.de/1600/tl-hess-trolleybus-nr870-217225.jpg). | 18.7 m including one flexible joint, 2.55 m width and approximately 3.5 m roof. Three axles, articulated white side panels with isolated blue crown, dark glazing, roof pickup pair. Medium confidence in family proportions, lower for exact Lausanne generation. |
| [HESS lighTram 25 DC](fleet/h25.jpg) | Modern generation, double articulated. [Manufacturer's Lausanne sheet](https://www.hess-ag.ch/fileadmin/user_upload/Hess/Bus/lighTram/lighTram25/Flyer_lighTram25_DC_Lausanne_FR_Web.pdf) and [Lausanne no. 701](https://www.bus-bild.de/1200/tl-nr-701-hess-lightram17425-191771.jpg). | 24.7 m overall including two folded joints, 2.55 m width and approximately 3.5 m roof. Four axles, intermediate door, dark surround and narrow rear lamp stacks. High confidence in overall dimensions, medium in joints and paint placement. |
| [MAN Lion’s City 12 E](fleet/man.jpg) | Battery-electric fleet, introduced in 2023. [MAN technical data](https://www.man.eu/content/dam/man/countries/doc/bw-master/bus/datenblaetter/man-lions-city/en/man_lions_city_datenblatt_12-e_EN.pdf/_jcr_content/renditions/original./man_lions_city_datenblatt_12-e_EN.pdf), [tl fleet modernisation](https://rapportannuel.t-l.ch/moderniser-notre-parc-de-vehicules-et-nos-infrastructures/), [Lausanne exterior](https://www.bus-bild.de/1600/tl-lausanne-man-lions-215231.jpg). | 12.2 m overall, 2.55 m width and approximately 3.3 m roof. Two axles, battery enclosures, three doors, blue nose, lower sill and driver-side green and blue pattern. Medium confidence in proportions and livery. |

The [tl fleet roster](https://www.triebzug.ch/tl.php) helps distinguish trolleybus and motorbus lines. The route selector uses a 19 DC for 2 and 21, 25 DC for 9, and 12 E for 24. These are illustrative pairings. There is no feed of actual chassis assignments. The selected route controls the amber dot-matrix destination, and the rear shows the route number. The former Solaris Urbino III 12 LE was dropped from the active list after checking the [historical roster](https://phototrans.net/24%2C2557%2C0%2CTransports_publics_de_la_r_gion_lausannoise_SA.html). No other bus is substituted for a live service outside the supported families.

## Railway and metro

See the [rail reference sheet](rail.md) for citations, dimensions, periods, colours, per-family confidence and independent review limits. The simulations pair m1 and m2 with their respective tl vehicles, R20 with LEB RBe 4/8, IC5 with ICN, R1 with FLIRT and RE33 with KISS. Select the line from Layers, then Follow. The first train shortcut selects IC5.

[tl m1](fleet/m1.jpg) · [tl m2](fleet/m2.jpg) · [LEB](fleet/leb.jpg) · [SBB FLIRT](fleet/flirt.jpg) · [SBB ICN](fleet/icn.jpg) · [SBB RABe 511](fleet/duplex.jpg)

## Review notes

Comparing daytime renders with front and side photographs exposed excessive blue skirting on the HESS models, a reversed side display and an incorrectly placed MAN motif. The corrected models have white lower panels, revised crown accents, paired wipers, rear glazing lines, dark vents, lamps and a brighter display. A first ICN chase placed an overhead wire across the trailing cab. The lowered, laterally offset camera now reads beneath it. The angle sheets also compare overcast and night treatments.

[Bus palette v1](../src/bus.ts) stores estimated sRGB values. Main colours include white #F5F6F4, HESS blue #124BAB, MAN blue #0850B7, accent green #62BE8F and charcoal #101824. The atlas uses display-referred colours for the Cesium material. Glass has a separate angular reflection term. Metal, rubber, lamps, glass and LED regions have separate atlas indices. The rail generator converts sRGB values into linear glTF factors. Branding is limited to plain lettering and in-app names. No logo files are copied.

The sources do not verify every roof or rear face, both door sides of every series, lamp housing, underbody, mirror, articulated joint, pantograph contact point or exact paint. The two trolley poles align with nominal paired wires on straight lanes. They do not actively track switched wires or lower under off-wire power. Tight curves can produce gaps. The buses use rigid wheel geometry and an articulated section transform. Civilian vehicles have wheel rotation and steering. The interior side perspectives are virtual window cameras without detailed seats or passengers. The meshes are approximate reconstructions.
