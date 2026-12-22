# The UK's rules in AirBrief

What the `uk_caa` zone profile encodes, value by value, and where each value comes from.
Reviewed on 2026-11-18 against the sources below. This is a reading of public texts by the people
who build AirBrief, not legal advice; nobody at the CAA or NATS has checked it. Only the
aerodrome (its air traffic control), the prison service or the site named in the UK AIP can give
permission to fly in a Flight Restriction Zone: AirBrief asks none of them.

## Sources

| Source | Date | What it covers |
|---|---|---|
| CAA, [The Drone and Model Aircraft Code: where you can fly, points 3 to 9](https://www.caa.co.uk/drones/open-category/drone-code/where-you-can-fly-points-3-to-9/) | Read 2026-11-18 (the page shows no date) | Point 3 (120 m), point 7 (Flight Restriction Zones of airports, airfields and spaceports), points 8 and 9 (restricted airspace: prisons, military ranges, events) |
| CAA, [GM1 UAS.OPEN.010 General provisions](https://regulatorylibrary.caa.co.uk/2019-947/Content/AMC-GM/GM1%20UAS%20OPEN%20010%20General%20Provisions.htm) | Read 2026-11-18 | How the 120 m is measured: from the closest point of the surface of the earth |
| NATS AIS, [UAS restriction zones](https://nats-uk.ead-it.com/cms-nats/opencms/en/uas-restriction-zones/) | Read 2026-11-18 | What a Flight Restriction Zone of a protected aerodrome is, who gives permission, and the dataset of all permanent ENR 5.1 restrictions applicable to UAS |
| NATS AIS, [Digital datasets](https://nats-uk.ead-it.com/cms-nats/opencms/en/Publications/digital-datasets/) | One file per AIRAC cycle; 2026-10-29 checked | `UAS_AREA_1/EG_UAS_FR_DS_AREA1_FULL_<date>_XML.zip` (AIXM 5.1) |
| NATS AIS, [terms and conditions](https://nats-uk.ead-it.com/cms-nats/opencms/en/agb/), "Usage" | Read 2026-11-18 | What may be done with a digital dataset |

## Value by value

| Item | What the sources say | What AirBrief does | Verdict |
|---|---|---|---|
| Height limit | "never be more than 120m (400ft) from the closest point of the earth's surface" (Drone Code point 3); a distance to the terrain, not a vertical height (GM1 UAS.OPEN.010) | Green up to 120 m outside every zone, yellow above | Matches; measured as height above the ground under the drone, like every profile |
| Flight Restriction Zones of aerodromes | The aerodrome traffic zone plus a Runway Protection Zone "five kilometres by one kilometre" from each runway threshold, both up to 2,000 ft above the airfield; no flight without permission from its air traffic control, or from the airport when ATC is not operating (NATS) | No rings drawn: the FRZ and RPZ shapes come from the NATS dataset in the pack, as authorisation zones (yellow, permission needed) up to their 2,000 ft | Matches, shape for shape (the conversion is within 2% of the area of NATS's own KML drawing for all 1,069 zones of the 2026-10-29 cycle) |
| Prisons and National Security Act sites | "Flying may be restricted around some sites, such as prisons" (point 8); in the dataset they are FRZs whose remark names who grants permission | Yellow, permission needed; the zone's note quotes the remark | Matches |
| Restricted, prohibited and danger areas | Other restricted airspace needs permission (point 9); the dataset has the ENR 5.1 areas that apply to UAS | Restricted (R): yellow, permission needed. Prohibited (P): red. Danger (D): yellow with "check whether it is active", and its activation times when the dataset gives them | Danger areas are shown whether or not they are active: check NOTAMs |
| Flight levels | Some danger areas reach a flight level | 100 ft per level above mean sea level, and the zone's note says so | An approximation; it only matters far above 120 m |
| Temporary restrictions | Published "in NOTAM or AIP Supplements", not in the dataset (NATS) | Not modelled | Check NOTAMs before flight |
| Distances from people, built-up areas and the open subcategories | Drone Code | Not modelled | Add your own layers |

The dataset in the 2026-10-29 cycle: 308 FRZs (of them 98 prisons and 44 National Security Act
sites), 504 RPZs, 219 danger areas, 36 other restricted areas and 2 prohibited areas.

## The data and its terms

A UK pack (`--iso3 GBR`) fetches the file of the AIRAC cycle in force from the NATS datasets
page at build time, converts it (`airbrief_core/io/aixm.py`) and keeps the zones that reach into
the pack. NATS's terms say "You must not sell, sublicense or redistribute any AIS product in its
original published form", and allow its content in a product "materially transformed or
incorporated into a value-added product or service". So AirBrief ships no NATS data, each user's
build fetches it, and the pack's zones layer says `redistributable: false`: `--export` refuses
it. Whoever uses the zones is responsible for their currency: refetch each cycle with
`python -m seed.datapack --refetch <pack> --layers zones`, which looks up the new file.

## Checking it again

Each AIRAC cycle has a new file. NATS keeps the right to move to a newer AIXM version, with
notice; if the format or the file name changes, `nats_uas_url` in `seed/datapack.py` or the reader
stops with an error, and the pack gets no zones layer rather than an empty one. The tests, on made-up zones in NATS's layout
(`tests/fixtures/uk_uas_aixm.xml`), are in `tests/core/test_uk_packs.py`.
