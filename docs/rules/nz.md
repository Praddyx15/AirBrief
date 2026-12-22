# New Zealand's Part 101 rules in AirBrief

What the `nz_part101` zone profile encodes, value by value, and where each value comes from.
Reviewed on 2026-11-17 against the primary sources below. This is a reading of public texts by
the people who build AirBrief, not legal advice; nobody at the CAA has checked it.
[AirShare](https://www.airshare.co.nz) always wins, and only the ATC unit or the aerodrome
operator can say yes near an aerodrome: AirBrief asks neither.

## Sources

| Source | Date | What it covers |
|---|---|---|
| Civil Aviation Transport Instrument [CATI 101-1](https://www.aviation.govt.nz/assets/rules/transport-instruments/CATI-101-1.pdf), Initial Issue, made under section 431 of the Civil Aviation Act 2023 and rule 101.17 | In force 22 December 2025 (1.3) | 2.3 Aerodromes, 2.5 Airspace (height) |
| Civil Aviation Rules [Part 101 Subpart A](https://www.aviation.govt.nz/rules/rule-part/part-101/subpart-a/), rule 101.3 | Read 2026-11-17 | "Aerodrome means an aerodrome that is promulgated in the current AIPNZ" |
| CAA, [Part 101 rules for drones](https://aviation.govt.nz/drones/regulations/part-101-rules-for-drones/) and [drone no-fly zones](https://aviation.govt.nz/drones/rules-for-sharing-the-skies/drone-no-fly-zones) | Read 2026-11-17 | The same limits in plain words; the zones are in AirShare |

## Value by value

| Item | What the sources say | What AirBrief does | Verdict |
|---|---|---|---|
| Height limit | Must not operate "at any height above 400 feet above ground level" (2.5(a)(1)(iii)); above it only in a danger area or more than 4 km from an aerodrome boundary in class G airspace, notified 24 hours ahead (2.5(c)) | Green up to 121.92 m (400 ft) outside every band, yellow above | Matches; the 2.5(c) exceptions need a notification, so they stay yellow |
| Aerodromes | Not "on or within 4 km from the boundary of" any aerodrome unless the pilot holds a qualification from an approved organisation or a Part 61 or 149 licence, and, at a controlled aerodrome, with authorisation from the ATC unit, or at an uncontrolled one, with the operator's agreement, an observer and at most 400 ft (2.3(a)) | A yellow band, permission needed, from 0 to 4 km measured from the aerodrome's outline, the aerodrome itself included | Matches the distance; the conditions are written out, not checked |
| Which aerodromes | Those promulgated in the AIPNZ (rule 101.3) | Every OurAirports large, medium and small airport, heliport and seaplane base in the pack | Over-includes: OurAirports has private strips and helipads the AIPNZ doesn't, so some bands are extra (the cautious side) |
| The boundary | Not drawn in the rule | The OpenStreetMap aerodrome outline, else the hull of the OurAirports runways, else the reference point minus an assumed radius (2, 1 and 0.5 km for large, medium and small airports, 0.1 km for heliports and seaplane bases) | An approximation where no outline is mapped; the brief says which was used |
| Shielded operations | Exempt outside the boundary, at most 33 ft above the shield, behind a barrier (2.3(b)) | Not modelled | Shown as yellow |
| Controlled airspace, restricted areas, military operating areas, low flying zones | Need a clearance or are closed (rule 101.11 and Part 71) | Not modelled: not published as open data | Add them as your own layers, or check AirShare |

## Checking it again

The instrument is short: read 2.3 and 2.5 in the PDF, and check that the CAA's Part 101 page still
points to CATI 101-1 (a new issue would be CATI 101-2 or an amendment). The profile and its
reference text are `NZ_PART_101_ZONE_RULES` in `airbrief_core/models/presets.py`; the test that
holds the 4 km band to it is `tests/core/test_country_rules.py`.
