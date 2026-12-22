# Brazil's rules in AirBrief

What the `br_decea` zone profile encodes, value by value, and where each value comes from.
Reviewed on 2026-11-19 against the source below. This is a reading of a public text by the people
who build AirBrief, not legal advice; nobody at DECEA has checked it. In Brazil every drone flight
needs DECEA's authorisation through SARPAS, and only DECEA gives it: AirBrief asks for nothing.

## Source

| Source | Date | What it covers |
|---|---|---|
| DECEA, [ICA 100-40, Aeronaves Não Tripuladas e o Acesso ao Espaço Aéreo Brasileiro](https://www.gov.br/defesa/pt-br/assuntos/aerolevantamento/arquivos/2026/ica-100-40_18_03_2026_-01_07_2026-vigencia.pdf) | Portaria DECEA nº 2.094/DNOR8 of 18 March 2026, in force 1 July 2026 (it replaces the 2023 edition) | Art. 19 (authorisation for every flight), Art. 14 and 15 (the FRZ of airports and heliports), Art. 28 and 29 (when a coordination agreement is needed), Art. 32 (recreational flights), Art. 38 (the open category) |

## Value by value

| Item | What the source says | What AirBrief does | Verdict |
|---|---|---|---|
| Authorisation | No unmanned aircraft may use Brazilian airspace without the state's authorisation, 250 g ones included (Art. 19, §4) | Said in the rules' text; the zones show where more than the standard authorisation is needed | Every flight still needs SARPAS |
| Height limit | Open category: up to 25 kg, within sight, at most 400 ft (120 m) above ground, clear of TRA, TSA, restricted areas and FRZ (Art. 38) | Green up to 120 m outside every band, yellow above | Matches |
| FRZ of an airport | Around the airport (ZEA), for standard, survey, agricultural, atypical and recreational flights: from the ground within 1,740 m; above 100 ft beyond 1,740 m; above 200 ft beyond 2,350 m; above 300 ft beyond 2,960 m; 400 ft beyond 3,570 m (Art. 14, table of Figure 2). A flight into the FRZ needs a Termo de Coordenação (Art. 28) | Yellow from the ground 0–1.74 km; then green up to 30.48 m (100 ft) to 2.35 km, 60.96 m (200 ft) to 2.96 km, 91.44 m (300 ft) to 3.57 km, yellow above each | Matches the surrounding zone; the text doesn't say where the distances start, so AirBrief measures them from the aerodrome's outline |
| Approach and departure sectors | In the sectors off each runway end (ZAD) the steps reach further: from the ground to 3,550 m, above 100 ft beyond it, above 200 ft beyond 4,480 m, above 300 ft beyond 5,400 m, 400 ft beyond 6,320 m (Art. 14, table of Figure 2). The figure marks 20° either side of the centreline and 300 m at each runway end | A wedge off each end of every runway in the pack, 20° either side of the extended centreline: yellow from the ground to 3.55 km from the runway end, then green up to 100, 200 and 300 ft out to 4.48, 5.4 and 6.32 km, yellow above each. Where a sector and the surrounding zone overlap, the lower limit counts | The figure doesn't say in words where the sector's vertex is. AirBrief opens it from a point 300 m inside the runway end and measures the steps from the end: the wider reading on both counts |
| Where the runway is | — | OurAirports has the runway ends of 153 Brazilian airports and, for 4,184 more, only the runway's number and length (counted 2026-11-20). For those the builder lays the runway through the reference point along its heading: the published one, else the number (tens of degrees magnetic) turned by the WMM declination there. Such a runway's sectors are 10° wider either side, and the band's label says the direction is estimated | Foz do Iguaçu's 15/33, published at 130° true, comes out within the rounding of its number. The reference point is not always the runway's middle, so the sector can sit a few hundred metres off |
| Airports with no runway in the data | — | The sector steps apply in every direction, measured from the outline, and the band's label says so | Cautious: wider than the rule wherever the runway doesn't point |
| FRZ of a heliport | The same steps as an airport's surrounding zone for an IFR heliport (1,740 to 3,570 m), shorter ones for a VFR heliport (1,130 to 2,960 m) (Art. 15, Figure 4) | Every OurAirports heliport takes the IFR distances | OurAirports doesn't say which heliports are IFR, so the larger distances apply to all |
| Which aerodromes | FRZ at aerodromes are set by DECEA (Art. 12) | Every OurAirports airport and heliport in the pack | OurAirports lists strips and helipads that may not have an FRZ: the bands can appear where SARPAS shows none |
| Security areas | FRZ around refineries, oil platforms, fuel depots, prisons, military areas, seats of government, power and water installations, dams and navigation aids, published as AIS products (Art. 13, 16) | Not modelled | Add them as your own layers |
| Conditioned airspace | Prohibited areas: no flight; TRA, TSA and restricted areas: a Termo de Coordenação; danger areas: at the pilot's risk (Art. 29); no flight through a special helicopter route (Art. 30) | Not modelled | Check SARPAS and the AIP |
| Recreational flights | At most 200 ft (60 m) above ground and 300 m away (Art. 32) | Not modelled: the profile doesn't know the flight's purpose | Plan a recreational flight at 60 m or less |

## Checking it again

DECEA republishes ICA 100-40 from time to time (this edition replaced the 2023 one). Compare the
FRZ tables of the newest edition (Chapter II, "Dimensão das FRZ e dos EAC") with `_br_frz` and
`_br_zad` in `airbrief_core/models/presets.py`. The tests that hold the bands to the table are in
`tests/core/test_country_rules.py` and `tests/core/test_approach_sectors.py`.
