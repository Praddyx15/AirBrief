# Low-level design: heights

AB-LLD-HGT, issue 1, 2026-11-21. `airbrief_core/analyses/heights.py`, as
built (lines 93 to 280 were read). Requirements:
`../05-requirements/llr-hgt.sdoc`. Method and reasons:
`docs/features/heights.md`; formulas in `docs/SPEC.md` section 3 (height
reference).

## 1. Purpose

Turn a planned height in one of four references into a flight level and a
height above ground per sample, find the stretches beyond a limit, and fix
the take-off point. Used by airspace, survey, eVTOL corridor and the flight
audit (which shares the run rule).

## 2. Functions

| Function | In | Out | Notes |
|---|---|---|---|
| `index_runs(mask)` | booleans | inclusive `(start, end)` pairs | Pads with false, differences, pairs rises with falls |
| `_crossing(d0, d1, e0, e1)` | two samples | distance of the zero crossing | Linear, fraction held to 0..1; `d1` when undefined |
| `segments(mask, distance, excess)` | runs, distances, optional excess | `(start_m, end_m)` per run | Ends move to crossings with the neighbours, except at the array ends |
| `height_segments(distance, agl, limit, kind)` | profile, limit (one or per sample) | `HeightSegment` list | Excess beyond 1e-6 m (`LIMIT_TOLERANCE_M`); NaN height or limit never in a run; values rounded to 0.01 m |
| `default_takeoff(geom)` | geometry | `(lon, lat, source)` | First vertex of a line; else polygon centroid, unwrapped at the antimeridian, moved inside when outside; else first point |
| `takeoff_point(geom, given, dem, override, source, geoid)` | | `TakeoffPoint` | Given position wins; elevation: override, else terrain, else None; geoid height when the grid covers it |
| `flight_level(ref, value, takeoff_elev, geoid)` | | m AMSL or None | `amsl`: value; `ellipsoid`: value - N (N = 0 when unknown); `takeoff`: T + value; `agl`: None |
| `heights_from_ground(ground, ref, value, takeoff_elev, geoid)` | ground per sample | `(agl, amsl)` arrays | See below |

## 3. `heights_from_ground`

| Reference | Level known | Height above ground | AMSL |
|---|---|---|---|
| `agl` | not needed | planned value everywhere | ground + value (NaN where ground unknown) |
| `takeoff`, take-off elevation known | L = T + h | L - ground; planned value where ground unknown | L |
| `takeoff`, take-off elevation unknown | no | planned value everywhere (flat ground assumed) | NaN |
| `amsl` | L = h | L - ground; L - T where ground unknown (NaN if T unknown) | L |
| `ellipsoid` | L = h - N | as `amsl` | L |

The two "flat ground" fills are as built and are derived requirements
(LLR-HGT-007, 008); the second is PR-005.

## 4. Errors and unknowns

`ValueError` for an unknown `kind` and for a take-off point with neither
geometry nor position (programming errors, not user input). Unknown terrain is
carried as NaN or None and never as 0 (`_sample_one`). The user-facing issues
(`heights_not_assessed`, `terrain_gaps`, `takeoff_elevation_unknown`,
`vertical_reference_approximated`) are built by `_height_issues`, not read in
this phase.

## 5. Accuracy notes

Heights are no better than the terrain model: Copernicus GLO-30 is a surface
model, so the height above ground over buildings and trees is understated
relative to bare ground (the conservative direction for clearance, the
non-conservative one for a ceiling above ground). `dem_info` labels the model
in the result. See `../03-system/data-quality-requirements.md`.

## 6. Not described here (planned)

`_height_issues`, `resolve_heights`, `height_issues`, `reference_phrase`,
`dem_info`; the profile builder in `airspace.py`; line of sight
(`line_of_sight.py`).
