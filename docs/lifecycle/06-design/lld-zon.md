# Low-level design: zone classification

AB-LLD-ZON, issue 1, 2026-11-21. `airbrief_core/analyses/zones.py`, as built
(about 1,100 lines; lines 127 to 276, 402 to 476 and 764 to 904 were read).
Requirements: `../05-requirements/llr-zon.sdoc`. Method and reasons:
`docs/features/zones.md`, `docs/features/zones-followups.md`, ADR-0011.

## 1. Purpose

Given points, a rule set, optional user and pack zones, a planned height and
a planned time window, return the one most restrictive `ZoneState` per point.
Airspace, flight audit, eVTOL siting and corridor, the context rings and the
per-feature runs all classify through here.

## 2. Data

| Name | Kind | Content |
|---|---|---|
| `ZoneState` | value object | `zone` (red, yellow, green), `ceiling_agl_m` (None: no free flight), `permission_required`, `label`, `source` (aerodrome, user, datapack, default), `name`, `ident`, `basis` (rule, verify_official_map), `rule_ceiling_agl_m`, `distance_from`, `ceiling_exceeded_zone` |
| `ZoneRules`, `AerodromeZoneRule`, `ZoneRing`, `UserZone` | models (`models/zones.py`) | The profile: default zone and ceiling, rules per aerodrome type, rings with inner and outer distance, ceiling, exceeded zone, verify flag |
| `_ZoneSet` | internal | Polygon zones parsed once per run with a spatial index (`tree`), arrays `lower`, `upper`, `agl`, `ellipsoid`, `ceilings` per zone |
| `_TOL` | constant | 1e-6 m, the tolerance on every height comparison |
| `_GEOID_N` | constant | (-106.2, 85.4) m, used to widen ellipsoid limits when the pack has no geoid grid |
| `AUTHORISATION_CODES` | constant | `REQ_AUTHORISATION`, `REQ_AUTHORIZATION` |

## 3. `classify_points`, step by step

1. Flatten `lons`, `lats`; refuse unequal sizes; return `[]` for none.
2. Expand `agl` (planned height) and `reach_agl` to one value per point.
3. Select the points with finite coordinates; the rest keep the default.
4. **Aerodrome bands.** For each aerodrome with a rule that reaches the
   points' bounding box and is operational, build its bands (rings from the
   outline, approach sectors where the rule has them) and a mask of the points
   inside each. A band with a ceiling marks its points as "own ceiling". In a
   band with an exceeded zone, points above the ceiling become one candidate
   (exceeded state) and the rest another (band state).
5. **Polygon zones.** Query the spatial index with all points
   ("intersects"). Drop zones that `zone_active` reports inactive in the
   window. Drop (point, zone) pairs whose vertical band does not reach the
   flight (`_reaches`, with the ground sampled only if a sea-level or
   ellipsoid limit needs it). Each remaining zone is a candidate; zones with a
   ceiling mark their points as "own ceiling".
6. **Default above the ceiling.** Where the planned height is above the
   default ceiling and the point has no "own ceiling", add the default
   exceeded state as a candidate.
7. **Rank.** Sort candidates by `(state_key, insertion order)`; per point
   take the best rank among the candidates covering it (masks for bands,
   index pairs for polygon zones, reduced with a minimum); no candidate gives
   the default state.

## 4. Safe direction

| Unknown | What the code does |
|---|---|
| No planned window | Every zone applies (`zone_active` is None) |
| Ground unknown under a sea-level limit | The band is taken to reach the flight |
| Planned height unknown or not finite | Every vertical band reaches; ceilings are not judged |
| Ellipsoid limits without a geoid grid | Band widened by the geoid's range |
| Band to verify on the official map | Permission required, no ceiling |
| Non-finite coordinates | **Default state** (the less restrictive answer; PR-003) |

## 5. Errors

`invalid_params` (array sizes; empty input to `most_restrictive`);
`invalid_geometry` for a zone without a polygonal area (raised while the zone
set is built; not read).

## 6. Performance notes

Band and ring geometries are cached (`_ring_geometry_cached`,
`_band_geometry_cached`, `_sector_geometry_cached`); polygon zones are parsed
once per run and reused across per-feature items; the pair query avoids one
pass per zone.

## 7. Not described here (planned)

Outlines (`_outline`), approach sectors (`_sectors`), band masks (`_masks`),
`band_evidence`, `unverified_bands`, the overlap helpers, and how
`schedule_intervals` builds a zone's intervals.
