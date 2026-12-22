# Australia's Part 101 rules in AirBrief

What the `au_part101` zone profile encodes, value by value, and where each value comes from.
Reviewed on 2026-11-17 against the primary sources below. This is a reading of public texts by
the people who build AirBrief, not legal advice; nobody at CASA has checked it. A CASA-verified
drone safety app always wins, and only ATC (controlled aerodromes) or CASA can give permission
near an aerodrome: AirBrief asks neither.

## Sources

| Source | Date | What it covers |
|---|---|---|
| [Civil Aviation Safety Regulations 1998](https://www.legislation.gov.au/F1998B00220/latest/text), Volume 3, Part 101 | Compilation No. 103, 29 September 2026 (F2026C01047) | 101.075 and 101.080 (near aerodromes), 101.085 (above 400 ft), 101.238 (standard RPA operating conditions) |
| [Part 101 (Unmanned Aircraft and Rockets) Manual of Standards 2019](https://www.legislation.gov.au/F2019L00593/latest/text), Chapter 4 | Compilation in force 9 October 2026 (F2026C00984) | 4.02 (no-fly zone of a controlled aerodrome, measurement point), 4.03 (who may fly there), 4.05 (approach and departure paths) |
| CASA OAR 086/26, [Determination of Airspace and Controlled Aerodromes, Etc. (Designated Airspace Handbook) Instrument 2026](https://www.legislation.gov.au/F2026L00932/asmade/text), Schedule 10 | In force 8 July 2026; CASA remakes it about every six months | The 42 controlled aerodromes |

## Value by value

| Item | What the sources say | What AirBrief does | Verdict |
|---|---|---|---|
| Height limit | "at or below 400 ft AGL by day" (101.238(b)); above it only in an approved area or as permitted (101.085) | Green up to 121.92 m (400 ft) outside every band, yellow above | Matches; night is not modelled |
| Controlled aerodromes | Not "within 3 nautical miles of the movement area of a controlled aerodrome" (101.238(d)(v)); the no-fly zone of a controlled aerodrome is the airspace below 400 ft "within 3 NM, in any direction, from the measurement point of any runway", a point on the runway centreline between the thresholds (MOS 4.02); RPA must not fly there, nor models over 250 g (MOS 4.03(1), (5)) | A red band, 0 to 5.556 km (3 NM), measured from the aerodrome's outline | The outline includes the movement area and the runways, so the band covers both readings, slightly wider than either |
| Which aerodromes | Those determined as controlled in Schedule 10 of the Designated Airspace Handbook instrument | The 42 ICAO codes of Schedule 10 (`AU_CONTROLLED_AERODROMES`), civil and military, matched to OurAirports idents | Matches the July 2026 instrument; treated as controlled at all hours, also when the tower is closed (the cautious reading) |
| Approach and departure paths | Part of the no-fly zone even beyond 3 NM: the runway strip, then out to 7 km from its end (and to 8.5 km from 300 ft) (MOS 4.05) | Not modelled | Shown as green beyond 3 NM: check the official map |
| Other aerodromes | Permission needed above 400 ft within 3 NM, and over a movement area, runway or approach path (101.075); from CASA (101.080) | No band; above 400 ft is yellow anyway | The runway and approach-path conditions are not modelled |
| Micro RPA and models of 250 g or less | May fly in the zone if they stay outside the aerodrome boundary and the approach paths (MOS 4.03(4), (6)) | Not modelled: the band is red for every aircraft | Cautious for the lightest aircraft |
| Prohibited, restricted and populous areas, 30 m from people | 101.238(c), (d) | Not modelled: no open data | Add them as your own layers |

The outline is the OpenStreetMap aerodrome boundary, else the hull of the OurAirports runways, else
the reference point minus an assumed radius (2, 1 and 0.5 km for large, medium and small
airports); the brief says which was used.

## Checking it again

Schedule 10 changes when CASA remakes the determination (about every six months, with the
Designated Airspace Handbook): look for the newest "Determination of Airspace and Controlled
Aerodromes" on the Federal Register of Legislation and compare its Schedule 10 with
`AU_CONTROLLED_AERODROMES` in `airbrief_core/models/presets.py`. The tests that hold the band to the
list are in `tests/core/test_country_rules.py`.
