# Low-level design: flight audit and track input

AB-LLD-AUD, issue 1, 2026-11-22. `airbrief_core/analyses/flight_audit.py`
(about 1,030 lines; all read), `airbrief_core/integrations/flightmd.py` (all
read), `airbrief_core/integrations/position_track.py` (all read) and
`airbrief_core/io/tracks.py` (all read), as built. Requirements:
`../05-requirements/llr-aud.sdoc`. Method: the module docstring of
`flight_audit.py` and `docs/SPEC.md` (flight audit).

## 1. Purpose

Given one recorded flight (a FlightMD report or a timed position track from a
dataset), report where it went relative to the ground, the height limit, the
zones, a training area and a distance from take-off, as evidence about the
recorded track. The CSV reader turns track and point files into dataset
features that the audit (and the show check) can read.

## 2. Data

| Name | Kind | Content |
|---|---|---|
| `FlightTrack` | dataclass (`flightmd.py`) | `points` `[lon, lat, alt]`, `info` (`FlightInfo`), `schema_version`, `notes`, `times`, `altitude_mode`, `has_heights`, `findings` |
| `_Track` | internal | arrays `lons`, `lats`, `alts`, cumulative geodesic `distance`, optional `times`; `at(i0, i1, f)` interpolates distance, time and position |
| `_Run` | internal | a run of fixes with excess > 0 and its interpolated ends |
| `NEAR_MARGIN_M` | constant | 10 m: the `near` band below a limit |
| `PROFILE_MAX_POINTS` | constant | 2,000 (decimation threshold) |
| `_POPULATION_STEP_M`, `_POPULATION_MAX_POINTS` | constants | 50 m, 200,000 |
| `MAX_FINDINGS`, `MAX_PARSE_WARNINGS`, `MAX_ARMED_WINDOWS` | constants | 200, 50, 1,000 |
| `RawLayer`, `RawFeature` | reader types (`io/reader.py`) | the CSV reader's output |

## 3. `run`, step by step

1. **Read the flight.** A track goes through `parse_position_track`, a report
   through `parse_flightmd_report`. Notes become `track_note` or
   `flightmd_note` infos; FlightMD parse warnings become
   `flightmd_parse_warning` warnings.
2. **Heights mode** (`_heights_mode`): report `amsl`; track without heights
   `above_takeoff`; explicit `track_heights`; else from the altitude mode, with
   `track_heights_assumed` when the mode does not say.
3. **Ellipsoid** (`_above_geoid`): `h - N` from the pack's geoid grid, gaps
   filled along the track; no grid: unchanged with a warning.
4. **Terrain and AGL.** Sample the DEM if asked and present; fill gaps along
   the track; pick the altitude reference (`recorded_agl`,
   `terrain_calibrated`, `terrain_raw`, `takeoff_relative`). A 2D track gets
   AGL 0 m and `heights_not_assessed`.
5. **Limits.** `classify_points` with each fix's segment reach
   (`_segment_reach`); with `band_ceiling = "permission"` a second
   classification under `_raised_band_ceilings`, with yellow-above ceilings
   removed. Limit = min(ceiling, zone ceiling). `_capped_limit_issues`.
6. **Zones and coverage.** `zone_hits_by_activity` (unreached zones give
   `zones_inactive`), `band_evidence`, `_coverage_gap` (`not_assessed`).
7. **Exceedances.** `_excess_runs(agl - limit)`; reason from `_limit_reason`.
   With `permission`, runs above the yellow-above ceilings go to
   `above_band_ceiling`.
8. **Area and distance.** `_area_polygon`, signed distance in a local frame,
   `_excess_runs`; distance from home by geodesic inverse.
9. **Nearest aerodrome, population** (buffer, integrate, maximum density).
10. **Profile** (`_profile_indices`), **findings** (`_place_findings`),
    **layers** (path split by `_band`, exceedances, home, optional layers,
    zones last so an export cap drops them first).
11. **Verdict**: fail, caution or pass (LLR-AUD-014).

## 4. Run rule (`_excess_runs`)

For each maximal run of fixes with excess > 0, the start lies between the fix
before and the first fix at f = -e0 / (e1 - e0), held to [0, 1]; the end
likewise after the last fix; a run at the first or last fix starts or ends
there. Distance, time and position are interpolated with f. The same rule
serves heights, area exits, distance and the band ceiling.

## 5. FlightMD adapter

`_as_mapping` normalises the input; `_point` and `_number` read each GPS entry
(index named, value never echoed); (0, 0) entries are dropped;
`detect_schema_version` trusts later-version markers over the declared
version; `_gps_times`, `_armed_windows`, `_parse_warnings`, `_findings` and
`_sha256` read the 1.6 and 1.7 fields and drop what is malformed with a note.

## 6. CSV reader (`read_track_csv`)

1. Decode, collect `#` directives, sniff the delimiter, read rows (a csv
   error is `corrupt_file`).
2. Find position, height, id, name and time columns (`_column_key`, `_find`).
3. Local positions: choose the origin (argument, else comment), build a
   `LocalFrame`.
4. Altitude mode from the directive, else from the columns.
5. Keep valid rows; decide points or tracks.
6. Points: one feature per row with every other column.
   Tracks: group by id, sort by time, interpolate blank heights, keep
   constant columns, set times (ISO relative to the earliest).
7. Issues: `csv_columns_not_kept`, `heights_interpolated`, `rows_skipped`.

## 7. Errors and limits

| Code | Where |
|---|---|
| `report_invalid` | FlightMD input not readable, no GPS path, bad point, fewer than 2 points |
| `track_invalid` | position track with fewer than 2 fixes (the model already requires 2) |
| `invalid_geometry`, `geometry_type_not_supported` | training area empty or not an area |
| `corrupt_file`, `invalid_crs`, `no_supported_content` | CSV reader |

Limits: 200 findings, 50 parse warnings (500 characters each), 1,000 armed
windows, 2,000 profile points before decimation (2,001 at most after),
population grid 50 m with 200,000 points.

## 8. Safe direction

| Unknown | What the code does |
|---|---|
| No altitudes (2D track) | AGL 0 m shown, `heights_not_assessed`, verdict never pass |
| Altitude mode does not say | Heights above take-off, warning |
| No pack, no aerodromes layer, fixes outside | `not_assessed`, `assessment_complete` false, verdict never pass |
| No geoid grid for ellipsoid heights | Heights used unchanged, warning |
| Terrain gaps | Interpolated along the track, warning |
