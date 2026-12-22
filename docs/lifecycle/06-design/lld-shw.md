# Low-level design: drone-show validation

AB-LLD-SHW, issue 1, 2026-11-22. `airbrief_core/analyses/shows.py`, as built
(about 860 lines; all of it was read). Requirements:
`../05-requirements/llr-shw.sdoc`. Method: the module docstring (steps 1 to
10) and `docs/SPEC.md` section 3 "Shows".

## 1. Purpose

Check a drone-show choreography frame by frame: separation between airborne
drones, horizontal speed, climb, descent and acceleration, optional endurance
and low-altitude motion, ceiling, geofence against the show box, distance to
the audience, and take-off and landing pad spacing. Return the conflicts and
violations, per-drone statistics, site checks, playback frames and map layers
with a verdict about the choreography as given (evidence, not an approval).

## 2. Data

| Name | Kind | Content |
|---|---|---|
| `ShowParams`, `TrackInput` | models (`models/analyses.py`) | Tracks (id, times, [lon, lat, alt]), origin, altitude reference, limits, show box, audience, rule for the audience distance, pad spacing, endurance, low-altitude limits, `max_events` |
| `_Track` | internal | One cleaned track: sorted times without duplicates, lon, lat, alt arrays |
| `_RawViolation` | internal | Kind, drone index, start and end frame, peak, limit |
| `_Pads` | internal | Pad spacing summary, total conflicts, features, phases not checked |
| `MAX_DRONE_FRAMES` | constant | 6,000,000 drones × frames checked at the requested rate |
| `MAX_CLOSE_PAIRS` | constant | 500,000 close pair-frames before refusal |
| `MAX_PLAYBACK_DRONE_FRAMES` | constant | 1,000,000 drones × frames returned for playback |
| `MAX_PAD_CONFLICTS`, `_MAX_PAD_PAIRS` | constants | 200 listed pad conflicts; 100,000 close pad pairs per phase |
| `_MIN_EFFECTIVE_RATE_HZ`, `_EPS` | constants | 0.2 Hz lowest checking rate; 1e-9 on every limit comparison |

## 3. `run`, step by step

1. Refuse no tracks and duplicate ids; clean each track (`_clean_track`:
   numeric, finite, WGS84 range; sort; drop duplicate times keeping the last).
2. Origin (given or mean of first positions) and ground altitude (third origin
   value, else the lowest first altitude for absolute tracks); project to a
   `LocalFrame`; up = alt (relative) or alt − ground (absolute).
3. Duration must be positive. Reduce the rate when drones × frames exceed
   6,000,000; refuse below 0.2 Hz. Resample on one grid (`_time_grid`,
   `_interp_tracks`).
4. Airborne mask; close pairs from `_native.pairs_within` (refuse above
   500,000 with `too_many_conflicts`); minimum separation from
   `_native.min_separation_frames`; group close pairs into conflicts
   (`_group_conflicts`).
5. Velocity and acceleration by windowed central differences
   (`_central_difference`); group frames over each limit per drone
   (`_group_violations`, `_runs`); endurance (`_endurance_violations`) and
   low-altitude motion when asked.
6. Ceiling violations; audience distance (`audience_buffer`); show box given
   (geofence check) or derived (`derived_show_box`, no geofence); audience
   check and site checks.
7. Pad spacing (`pad_spacing`) at the first and last positions.
8. Sort and cap the events (`max_events`, conflicts first); per-drone
   statistics; playback frames (rate reduced above 1,000,000 drone-frames,
   positions rounded to 0.01 m); layers `paths`, `show_box`,
   `audience_buffer`, `audience_line`, `pad_conflicts`.
9. Verdict: fail on any conflict, violation or pad conflict; caution on a site
   warning; else pass.

## 4. Errors and limits

| Condition | Result |
|---|---|
| No tracks | `no_tracks` |
| Duplicate id, non-numeric or non-finite values, coordinates outside WGS84, no time span, show too large even at 0.2 Hz | `invalid_params` |
| More than 500,000 close pair-frames | `too_many_conflicts` |
| Show box or audience without a polygon | `geometry_type_not_supported` |

## 5. Safe direction

| Unknown | What the code does |
|---|---|
| No show box | Box derived from the tracks; geofence not checked, info issue says so |
| No audience area | Audience not checked, info issue; the audience line is still drawn |
| Fewer than two drones on the ground at a phase | Pads not checked, info issue |
| Very large show | Checked at a lower rate with a warning, or refused; never thinned silently |
| Events beyond `max_events` | Not listed, warning; the verdict still counts them |

## 6. Not described here

The separation kernels and their Python fallback (`airbrief_core/_native.py`,
native item), track reading from files (`processing.py`, IO item) and the
`TrackInput` checks.
