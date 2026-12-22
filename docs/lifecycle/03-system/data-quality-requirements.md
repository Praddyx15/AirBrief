# Data quality requirements

AB-DQR, issue 1, 2026-11-21. One row per data layer of `DATA_LICENSES.md`,
stated in the terms RTCA DO-200B uses for aeronautical data: accuracy,
resolution, assurance level, traceability, timeliness, completeness and format
(the list of characteristics is to confirm against the copy held). The
licences, attribution lines and fetch addresses stay in `DATA_LICENSES.md`;
what each layer is for is in `docs/data-guide.md`.

**Read this first.** DO-200B assumes requirements agreed between a data
supplier and a data user. Here most sources are open, community or
statistical datasets with no quality agreement and no stated integrity. The
rows below therefore state (a) what the product needs, as a proposal, and (b)
what the source is known to give. Where (b) falls short the gap is carried by
the limits of use in the ConOps (A1 to A3) and by the "not assessed" and
"verify on the official map" wording, not by the data. The data process
assurance levels (DPAL 1 critical, 2 essential, 3 routine; mapping to
confirm) are **proposals to be agreed with the authority**.

## 1. Requirements that hold for every layer

| Id | Requirement | State |
|---|---|---|
| DQR-ALL-1 | Format: listed in the pack manifest under a known layer key, as a relative path inside the pack | Built (`airbrief_core/data/datapack.py`) |
| DQR-ALL-2 | Integrity in storage and transfer: SHA-256 per file and a pack content hash; a mismatch refuses the analysis | Built (SYS-019) |
| DQR-ALL-3 | Traceability: source name, licence and the address that answered are in the manifest and on the brief | Built, but empty values are accepted (PR-011) |
| DQR-ALL-4 | Timeliness: the issue or effective date of the source data is recorded per layer, and age beyond the currency period is warned about | **Not built** (SYS-021, PR-001); only the pack creation date exists |
| DQR-ALL-5 | Completeness: the area covered is the manifest bounding box; a geometry outside it, or a layer absent, is reported | Built (SYS-006, SYS-009, SYS-011) |
| DQR-ALL-6 | Transformations (clip, resample, reprojection, unit conversion) are listed per layer with their effect on accuracy | **Planned**: the builder does them; no record per layer was found |

## 2. Per layer

Accuracy and resolution figures are the publishers' nominal values as
commonly quoted; each is **to confirm** against the source's own
documentation before it is relied on.

| Layer (file) | Source | Used for | Needed accuracy / resolution (proposal) | What the source gives | Proposed DPAL | Currency period (proposal) | Origin traceability |
|---|---|---|---|---|---|---|---|
| Aerodromes (`aerodromes.csv`) | OurAirports | Aerodrome bands, place search | Reference point within 100 m; type and scheduled service correct | Community-maintained, no stated accuracy; not an AIP extract | 2 | 28 days (AIRAC length), to agree | Source file address; no record version or date kept |
| Runways (`runways.geojson`) | OurAirports | Fallback aerodrome outline, approach sectors | Runway ends within 50 m | As above | 2 | 28 days | As above |
| Aerodrome boundaries (`aerodrome_perimeters.geojson`) | OpenStreetMap | Line the DGCA bands are measured from | Boundary within 50 m | Volunteered data, no stated accuracy | 2 | 90 days | Overpass mirror address recorded; no OSM timestamp kept |
| National zones (`zones.geojson`) | FAA facility maps, FOCA, DAC Luxembourg, IAA, ENAIRE, NATS (per country) | Zones applied by containment | As published; no loss of vertices, limits or validity times in conversion | Authority publications (ED-269, ED-318, AIXM 5.1): the only layers with an authoritative origin | 2 | The publisher's cycle (AIRAC for the UK dataset); never beyond end of validity | Source and address recorded; publisher's issue date carried for AIXM (`io/aixm.py`), others to confirm |
| User and dataset zones | The operator's files | Zones applied by containment | As supplied | The operator's responsibility | 2 (operator) | Stated in the file's validity fields | Input file hash on the brief |
| Terrain (`dem.tif`) | Copernicus DEM GLO-30 (GLO-90 fallback) | Heights above ground, line of sight, slope | Vertical better than 4 m (90 % linear error), 30 m posting | A surface model: roofs and canopy included; the product labels it so | 2 | 5 years | Tile addresses; product version to confirm |
| Geoid (`geoid.tif`) | EGM2008 2.5 minute grid | Ellipsoid to sea-level heights | Better than 1 m | Model grid, fit for this use | 2 | None (static model) | File address |
| Obstacles (`obstacles.geojson`) | OpenStreetMap; FAA Digital Obstacle File for US packs | Obstacle conflicts, line of sight | Position within 30 m, height within 5 m | OSM: incomplete, heights often missing (a per-kind default is used and flagged); FAA file: authoritative for the US | 2 | 90 days (OSM); 56 days (FAA file), to agree | Source tag per feature |
| Population (`population.tif`) | WorldPop 2020, 1 km (GHSL as alternative) | SORA density, adjacent area, demand | 1 km grid; no stated accuracy per cell | A modelled estimate for 2020; residents, not people present | 3 | 5 years; the reference year is shown | File address; reference year in the source name |
| Assemblies (`assemblies.geojson`) | OpenStreetMap | Assemblies near the volume | Position within 100 m; capacity where tagged | Capacity often missing; reported as unknown | 3 | 1 year | Overpass mirror address |
| Power (`power.geojson`) | OpenStreetMap | Interference proximity | Position within 50 m | Incomplete in places | 3 | 1 year | As above |
| Land cover, water, POIs | OpenStreetMap | Landing candidates, siting exclusions | Class correct at 30 m | Incomplete; unmapped ground counts as "other" | 3 | 1 year | As above |
| Basemap (`basemap.pmtiles`) and label assets | Protomaps builds of OpenStreetMap | Display only | None for computation | Display quality | 3 | 1 year | Build key recorded (to confirm) |
| Magnetic model (`WMM2025.COF`, shipped with the code) | World Magnetic Model 2025 | Declination and field | As published; valid 2025.0 to 2030.0 | Authoritative model; whether a date outside the validity years is flagged is to confirm in `geo/wmm.py` | 3 | To 2030.0 | File in the repository |
| Synthetic pack | Generated by the builder | Demonstration | None: not evidence | Invented; watermarked (SYS-022) | Not applicable | Not applicable | Flag in the manifest |

## 3. What follows from this

1. No aerodrome or OSM-derived layer can meet an "essential" integrity
   requirement on its own. The airspace result is evidence to be checked
   against the official source (ConOps A1), and the hazard assessment relies
   on that.
2. The authority-published zone layers can carry more weight, if their issue
   date and validity are kept and checked (DQR-ALL-4).
3. The pack builder is the data-processing chain in the DO-200B sense. Its
   procedures, tool qualification needs and records are planned in
   `01-plans/plans.md` section 1.4; its failure modes are in
   `04-safety/fmea.md`.
