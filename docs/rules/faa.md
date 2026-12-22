# The FAA Part 107 rules in AirBrief

What the `faa_part107` zone profile and the US data packs encode, value by value, and where each
value comes from. Reviewed on 2026-11-13 against the public primary sources below. This is a
reading of public texts by the people who build AirBrief, not legal advice; no lawyer or FAA
officer has checked it. A [B4UFLY app](https://www.faa.gov/uas/getting_started/b4ufly) and the
[FAA UAS Facility Maps](https://www.faa.gov/uas/commercial_operators/uas_facility_maps) always win,
and only LAANC or FAADroneZone grant an authorisation: AirBrief requests none.

## Sources

| Source | Date | What it covers |
|---|---|---|
| 14 CFR Part 107, Small Unmanned Aircraft Systems ([eCFR](https://www.ecfr.gov/current/title-14/chapter-I/subchapter-F/part-107)), read through the eCFR API as of 2026-11-01 | Amdt. 107-1, 81 FR 42209, 28 June 2016; last amended 3 November 2025 (§ 107.5 reserved) | 107.41 (controlled airspace), 107.43 (airports), 107.45 (prohibited and restricted areas), 107.47 (NOTAM restrictions), 107.51 (altitude), 107.205 (waivable sections) |
| FAA, [UAS Facility Maps](https://www.faa.gov/uas/commercial_operators/uas_facility_maps) and its [FAQ](https://www.faa.gov/uas/commercial_operators/uas_facility_maps/faq) | Page updated 12 April 2023 | What the maps' altitudes mean, and that they authorise nothing |
| FAA UAS Data Delivery System, [FAA UAS FacilityMap Data](https://udds-faa.opendata.arcgis.com/datasets/faa::faa-uas-facilitymap-data) (ArcGIS item 4254d2f81e5241cc8ba5883b63ae397c) and its Terms of Use | Map effective 29 October 2026; layer edited 13 November 2026 | The grid AirBrief reads: 380,999 cells, `CEILING` 0–400 ft in steps of 50, all in feet |
| FAA Aeronautical Information Services, [Daily Digital Obstacle File](https://www.faa.gov/air_traffic/flight_info/aeronav/digital_products/dailydof/) and its read-me (DDOF_README_05-21-2026.pdf) | File of 7 November 2026; read-me of 21 May 2026 | The obstacles AirBrief adds: 660,966 records, WGS 84, heights in feet |

## Value by value

| Item | What the sources say | What AirBrief does | Verdict |
|---|---|---|---|
| Height limit | "Cannot be higher than 400 feet above ground level", unless within 400 ft of a structure and no higher than 400 ft above its top (107.51(b)) | Green up to 121.92 m (400 ft) outside every zone, yellow above | Matches; the structure exception is not modelled, so a flight above 400 ft near a tower shows as yellow |
| Controlled airspace | No operation in Class B, C or D airspace, or within the lateral boundaries of the surface area of Class E airspace designated for an airport, without prior ATC authorisation (107.41) | Each facility map cell is a yellow zone that needs permission at any height | Matches where the FAA publishes a facility map |
| Distances around airports | None in the rule: the airspace classes decide | No aerodrome rings (`rules: []`); the facility map is the airport evidence | Matches |
| Facility map ceiling | "The maximum altitudes around airports where the FAA may authorize part 107 UAS operations without additional safety analysis"; "These maps DO NOT authorize operations in these areas at the depicted altitudes" (UAS Facility Maps page); "the maximum altitude that may be assigned by a FAA processor without additional internal FAA coordination" (FAQ 1) | The cell's ceiling (`CEILING` ft × 0.3048) is the zone's `ceiling_agl_m` with `restriction: REQ_AUTHORIZATION`: permission from the ground, the ceiling the reference for the height margin | Matches; a reading of "zone up to the ceiling" as free flight would contradict 107.41 |
| 0 ft cells | No altitude can be assigned without additional coordination (FAQ 1) | Ceiling 0: every height is above it, permission required | Matches |
| Map currency | "This map is not updated in real time. Neither the map nor the information provided herein is guaranteed to be current or accurate" (Terms of Use); new maps every 56 days (FAQ 4) | The layer records the newest `MAP_EFF` as `published`; `--refetch --layers zones` reads it again | Matches |
| Military airfields | Requests into airspace delegated to DoD facilities are processed manually (FAQ 8) | Cells only where the FAA publishes them | Known gap, stated |
| Vicinity of airports | No interference with operations and traffic patterns at any airport, heliport or seaplane base (107.43) | Not modelled: not a distance | Known gap; the aerodromes layer still lists nearby fields |
| Prohibited and restricted areas | Permission of the using or controlling agency (107.45) | Not modelled | Known gap, stated in every result |
| NOTAM restrictions | 91.137–91.145 and 99.7 apply (107.47): TFRs, stadiums, national security UAS flight restrictions | Not modelled | Known gap, stated in every result |
| Waivers | 107.41 and 107.51 are among the sections a certificate of waiver may deviate from (107.205(h), (i)) | Not modelled: AirBrief never grants anything | Fine |
| Daylight | 107.29 (civil twilight needs anti-collision lighting) | The environment module's `faa_107` daylight profile | Matches (see `docs/features/environment.md`) |
| Recreational flyers | 49 U.S.C. 44809, not Part 107 | Not a separate profile | Out of scope |
| Obstacles | The DOF "contains only obstruction data for those man-made objects that affect domestic aeronautical charting products and does not purport to indicate the presence of all obstructions"; unverified records (status U) are "considered unreliable" (read-me) | DOF obstacles in the bbox join the OpenStreetMap ones, at the published `AGL` height (`height_source: published`), unverified ones kept with `verified: false` | Matches; the OSM obstacles stay because the DOF is not complete |

## How the cells become zones

`seed.datapack.facility_map_zones`, per cell of the FAA layer:

| Field | From |
|---|---|
| `zone` | always `yellow` |
| `restriction` | always `REQ_AUTHORIZATION` (ED-318's "requires authorisation") |
| `ceiling_agl_m` | `CEILING` × 0.3048, two decimals (50 ft 15.24 m, 400 ft 121.92 m); a unit other than "Feet" stops the build |
| `name` | `FAA facility map <CEILING> ft: <ICAO or FAA ids of APT1–APT5>` |
| `note` | the airspace classes (`AIRSPACE_1`–`_5`), the airport names, "ATC authorisation needed at any height (14 CFR 107.41)", the ceiling's meaning and `MAP_EFF` |
| `authority`, `reason` | `FAA`, `AIR_TRAFFIC` |

The zone engine reads a yellow zone with a ceiling and an authorisation restriction as "permission
from the ground, ceiling for reference" (`analyses/zones.py`, `needs_permission`); every other
zone reads as before.

## Checking it again

Every 56 days (a new facility map cycle), or when the FAA announces a rule change:

1. Read Part 107 on [eCFR](https://www.ecfr.gov/current/title-14/chapter-I/subchapter-F/part-107)
   for amendments to 107.41 and 107.51, and the Federal Register for a final BVLOS rule.
2. Read the UAS Facility Maps page and FAQ for a change in what the altitudes mean.
3. Query the layer's distinct `CEILING` and `UNIT` values and its record count, and compare the
   grid around one airport with a B4UFLY app.
4. Change `FAA_PART_107_ZONE_RULES` in `airbrief_core/models/presets.py` if a value moved (a
   changed rule set is a new profile, so stored results keep the rules they ran with), then this
   file.
