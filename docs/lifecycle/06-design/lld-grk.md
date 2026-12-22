# Low-level design: ground risk

AB-LLD-GRK, issue 1, 2026-11-21. `airbrief_core/analyses/groundrisk.py`, as
built (about 1,500 lines; lines 100 to 323 were read, the rest by its function
list only). Requirements: `../05-requirements/llr-grk.sdoc`. Method, sources
and worked checks: `docs/features/groundrisk.md`; steps in `docs/SPEC.md`
section 3 (ground risk); the decision not to output a GRC: ADR-0005, ADR-0010.

## 1. Purpose

Evidence for JARUS SORA 2.5 Step 2 (intrinsic ground risk footprint) and
Step 8 (adjacent area, assemblies): the operational volume, the population
under and around it, and the class the published table gives. It returns
figures, never a verdict, and labels them as evidence.

## 2. Structure

| Part | Functions | Read in this phase |
|---|---|---|
| Table lookup | `_column_index`, `_band_index`, `density_band`, `igrc_lookup`, `igrc_table` | Yes |
| Distances | `ballistic_distance_m`, `buffer_distance_m`, `auto_grid_m`, `adjacent_distance_m`, `assembly_band` | Yes |
| Volume | `contingency_volume`, `build_operational_volume` (`OperationalVolume`) | No |
| Density grid | `_grid_cells`, `_density_grid`, `density_grid_collection` | No |
| Adjacent area | `_adjacent` | No |
| Assemblies | `_user_candidates`, `_pack_candidates`, `_assembly_hits` | No |
| Landing candidates | `landing_factors`, `landing_score`, `_landing_cells`, `_landing_search` | Constants only |
| Checks and issues | `_require_population`, `_coverage_issues`, `_lookup_issues` | No |
| Entry points | `run` -> `_run_volume` (with `volume`) or `_run_footprint` (without) | No |

Table values and reference strings come from `models/presets.py`
(`SORA_IGRC_COLUMNS`, `SORA_IGRC_ROWS`, `SORA_GRID_SIZES`,
`SORA_ASSEMBLY_BANDS`, `SORA_ADJACENT_*`, `SORA_SMALL_UAS_*`).

## 3. Table lookup, as built

1. Validate: dimension and speed finite and positive, density finite and not
   negative; else `invalid_params`.
2. Row: 0 when `controlled`, else the first density row whose upper bound is
   absent or strictly above the density.
3. Column: the first whose dimension and speed limits both cover the
   aircraft; none means "beyond table".
4. Small-aircraft rule: with a take-off mass at or below 0.25 kg and a speed
   at or below 25 m/s the class is 1, before the column is looked at.
5. Otherwise the class is the cell, or None beyond the table or for an empty
   cell.

`density_band` and `igrc_table` are display helpers and do not validate: a
non-finite density is shown in the lowest band (PR-002).

## 4. Volume, as specified (SPEC 3; code not read)

Flight geography = the input geometry; contingency volume = flight geography
buffered by `S_CV` (the sum of GNSS, position, map, reaction and manoeuvre
terms); ground risk buffer `S_GRB` by the 1:1 or ballistic rule from the
contingency height; footprint = flight geography buffered by `S_CV + S_GRB`,
all in a local frame centred on the operation, with 16 segments per quarter
circle. The polygonal buffer lies inside the true round buffer by at most
about 0.12 % of the radius at that segment count (an estimate from the chord
geometry; to confirm against the code's buffer settings).

## 5. Limits

See `hld.md` section 5 and LLR-GRK-012: grids are coarsened, not refused,
when they would exceed the limits, so a very large footprint is assessed at a
coarser cell than Table 4 suggests. Whether the result says so was not read
(to confirm; candidate problem report).

## 6. Safe direction

| Case | What the code or SPEC says |
|---|---|
| No population layer | Refused (`datapack_missing`) |
| Footprint or ring partly outside the data | Issue; coverage share reported |
| Aircraft beyond the table | No class, "beyond table" |
| Non-finite density in the lookup | Refused |
| Non-finite density in the display helpers | Lowest band (PR-002) |
| Population data year and kind | Residents in the reference year, not people present; stated in the method text (to confirm) |

## 7. Not described here (planned)

Everything marked "No" in section 2, and the check of the table values
against the SORA text.
