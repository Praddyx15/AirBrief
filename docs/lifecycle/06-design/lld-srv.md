# Low-level design: survey and spraying effort

AB-LLD-SRV, issue 1, 2026-11-22. `airbrief_core/analyses/survey.py`, as built
(about 1,720 lines; lines 1 to 505, 505 to 875, 995 to 1035 and 1141 to 1717
were read). Requirements: `../05-requirements/llr-srv.sdoc`. Method and
reasons: the module docstring (steps 1 to 15), `docs/SPEC.md` section 3
"Survey", `docs/features/heights.md`.

## 1. Purpose

Estimate the effort of a photogrammetry survey or a spraying job over an area
or along a corridor: ground resolution, footprint, line layout, photos, flight
time, battery blocks (spraying: sorties), tank loads, ground control points,
storage, and the heights over the ground. It needs no data pack; with a DEM it
adds the ground under each block. The flight lines are a visual aid only.

## 2. Data

| Name | Kind | Content |
|---|---|---|
| `CameraSpec`, `CAMERA_PRESETS` | model, presets (`models/presets.py`) | Sensor size, focal length, image size, kind, images per capture, MB per image |
| `_Coverage` | internal | Area in WGS84 and local metres, `LocalFrame`, input geometry, corridor centreline and width |
| `_Job` | internal | Spacing, trigger (None when spraying), speed, turn seconds, usable battery seconds, take-off point (local), transit speed, litres, tank |
| `_Segment`, `_Block`, `_Layout` | internal | Clipped line segment in the rotated frame; block (lines, seconds, polygon, batteries, transit, litres); whole layout |
| `_Sortie` | internal | Spraying sortie: line pieces, seconds, litres, end point, transit legs |
| `MAX_FLIGHT_LINES` | constant | 20,000 |
| `MAX_CORRIDOR_BLOCKS`, `MAX_CORRIDOR_LINE_PIECES` | constants | 2,000 pieces; 20,000 lines × pieces |
| `MAX_SURVEY_BLOCKS`, `MAX_SORTIES` | constants | 5,000 blocks; 100,000 sorties |
| `NON_SQUARE_TOLERANCE`, `LITRE_TOLERANCE` | constants | 1 % between the two GSDs; 0.1 % slack on a tank |

## 3. Main functions

**`run(params, ctx)`** (mapping; spraying goes to `_run_spraying`)

1. Resolve the camera (`resolve_camera`); build the coverage (`_coverage`:
   area or buffered centreline, refusals of LLR-SRV-007).
2. Take-off point (only when the reference is not `agl` or transit legs are
   on) from `heights.takeoff_point`.
3. Height: from the target GSD (`altitude_for_gsd`, issue
   `altitude_from_gsd`) or `altitude_agl_m` (100 m default) through
   `heights.flight_level`; AMSL and ellipsoid levels need the take-off ground
   and must be above it.
4. `camera_math` gives spacing and trigger; parameter issues
   (`altitude_above_limit`, `trigger_interval_too_short`, `non_square_pixels`).
5. Layout: `_corridor_layout` or `_area_layout` (below); `_effort_issues`.
6. Ground per block from the DEM (`_block_ground`), heights and GSD over the
   ground (`_mapping_heights`), blocks (`_survey_blocks`) and layers
   (`_layers`), GCP (`gcp_estimate`) and storage.

**`_area_layout`**: direction (given or `_auto_direction`), rotate the area so
lines run along x, place lines every spacing from the low edge + spacing / 2,
clip (`_clip_line`), serpentine order, connectors. Per-line seconds carry the
connector and turn into the line. Group lines into blocks: by battery alone,
with transit legs (`_group_lines`), or, when spraying, as sorties
(`_spray_sorties`). Refuse more than 5,000 groups, then build each block's
polygon (strip of its lines, or the sortie's area) and the visual line
features. Batteries are summed over all groups (`_batteries`).

**`_corridor_layout`**: n offset lines; search the smallest number of equal
pieces k whose worst piece (with the connector into it) fits a usable battery
and, when spraying, a tank; each piece is a block.

**`_spray_sorties`**: walk the lines in order; open a sortie, add whole lines
while tank and battery (with the return leg) allow, otherwise spray the line
up to the break point (tank or battery) and resume there in the next sortie.

**`_run_spraying`**: pump-limited speed, spray-height note, litres, layout at
the swath width, sorties, refills and stops, field capacity and efficiency;
heights are terrain following at the spray height.

## 4. Errors and limits

| Condition | Result |
|---|---|
| Unknown camera key; altitude, overlap or target GSD out of range; AMSL level not above take-off; no tank or mix | `invalid_params` |
| AMSL or ellipsoid height without a take-off ground elevation | `heights_not_assessed` (error) |
| Empty, degenerate or zero-area geometry; no line in the area | `invalid_geometry` |
| Area given for a corridor, line for an area, centreline in pieces | `geometry_type_not_supported` |
| More than 20,000 lines, 20,000 corridor line pieces, 5,000 blocks or 100,000 sorties | `area_too_large` |

Height comparisons use a 1e-6 m tolerance, trigger intervals 1e-6 s, battery
fits 1e-9 s and tank fills 0.1 %.

## 5. Safe direction

| Unknown | What the code does |
|---|---|
| No DEM under the blocks with a take-off or AMSL height | Flat ground at the take-off level, `heights_assessed` false, height issues added |
| Ground at or above the flight level | Critical issue `terrain_above_flight_level`; worst overlap None |
| A line longer than a battery | Counted in the batteries, warning `line_exceeds_battery` |
| Transit legs alone use up a battery | Warning `transit_exceeds_battery` |

## 6. Not described here

`SurveyParams` validation (`models/analyses.py`), `_block_ground` sampling
details, `_sortie_area` and `_segment_territories` (the sortie polygons), and
the `method` text.
