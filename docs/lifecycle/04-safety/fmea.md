# FMEA: the data pipeline

AB-FMEA, issue 1, 2026-11-21. Failure modes of the path from a public source
to a number on a brief: fetch, convert, seal, install, load, select, sample.
This is the data-processing chain in the DO-200B sense. Effects point to the
failure conditions of `hazard-assessment.md`. "As built" is what
`docs/SPEC.md` states or what was read in the code; rows marked "not
confirmed" were not traced in the code in this phase. Nothing was run.

| Id | Step | Failure mode | Cause | Effect | Detection or mitigation as built | Residual gap | FC |
|---|---|---|---|---|---|---|---|
| FM-01 | Fetch | Source unavailable or rate-limited | Overpass busy, host down | Layer missing from the pack | Fallback mirror; the layer can be fetched alone later; a missing layer gives "not assessed" or `datapack_missing` | None beyond the notice | FC-03, 04, 07 |
| FM-02 | Fetch | Truncated or partial response accepted as complete | Overpass timeout returning a partial set; interrupted download | Fewer obstacles, boundaries or zones than exist, with no sign | Downloads resume; stale partial files are refetched after one hour | Whether an Overpass partial answer (a `remark` in the reply) fails the layer is not confirmed | FC-01, 05 |
| FM-03 | Fetch | Wrong or tampered content from the source or a mirror | Compromised mirror, changed address | Wrong data sealed as good | HTTPS; the answering address is recorded per layer | No source-side checksum or signature is compared | FC-01, 06 |
| FM-04 | Fetch | Old issue of a periodic dataset fetched | Publisher's page lists several cycles; cached file | Zones of a past cycle | Issue date carried for the AIXM dataset | Other sources: not confirmed; no check that the cycle is the one in force | FC-02 |
| FM-05 | Convert | Unit or reference error in vertical limits | Feet read as metres; sea-level limits read as above ground; ellipsoid heights | Zone applied at the wrong heights | Readers map units and references (SPEC 3, ED-269 / ED-318); ellipsoid limits widened by the geoid range when no grid is present | The widening range is labelled EGM96 while packs use EGM2008 (PR-004) | FC-01 |
| FM-06 | Convert | Zone geometry dropped or simplified | Malformed zone, cap reached (5,000 zones, 1,000,000 vertices), circle to polygon | Zone missing or smaller | A malformed zone is an `invalid_params` error, not a silent skip (per SPEC); caps are errors | Circles become 64-sided polygons inside the true circle or outside it: not confirmed which | FC-01 |
| FM-07 | Convert | Unknown restriction code mapped to a weaker kind | New code in a national file | Prohibited zone shown as free | Mapping table in `io/geozones.py`; default for mapped datasets is red | Behaviour for an unlisted code: not confirmed | FC-01 |
| FM-08 | Convert | Aerodrome matched to the wrong boundary, or no boundary | Missing ICAO or IATA tag in OSM | Bands measured from the wrong line | Fallback to runway ends, then the reference point; `distance_from` is reported per band | The fallback outline is smaller than the true boundary, so bands reach less far: stated in the result, not otherwise mitigated | FC-01 |
| FM-09 | Seal and install | File changed after sealing | Hand edit, disk fault, altered package | Results from changed data | SHA-256 per file and pack content hash; `mismatch` refuses the analysis | A file rewritten with the same size and modification time is not re-hashed until restart (PR-006) | FC-01, 06 |
| FM-10 | Seal and install | Pack without hashes accepted | Older pack; hashes removed from the manifest | Changed data not detected | `datapack_unverified` warning on the result | Removing every hash downgrades a refusal to a warning (PR-007) | FC-01, 06 |
| FM-11 | Use | Pack used long after it was built | No rebuild | Stale zones, aerodromes, obstacles | Creation date on the brief | No age warning; no effective date per layer (PR-001) | FC-02 |
| FM-12 | Use | Pack rebuilt between analysis and brief | Routine update | Brief names data other than what was computed from | `datapack_sha256` stored per analysis; `datapack_changed` warning | None found | FC-11 |
| FM-13 | Select | Wrong pack chosen for the area | Overlapping packs; default preferred | Results from a pack that covers only part of the geometry | Coverage issues; the pack name is in the envelope | The selection rule for partly covering packs was not read (not confirmed) | FC-03 |
| FM-14 | Sample | No-data cells read as zero or as ground | Raster gaps, sea, tile edges | Population or terrain understated | Non-finite samples kept as unknown in heights (`terrain_gaps`); coverage ratio for the adjacent area | Population no-data handling inside the density grid was not read (not confirmed) | FC-05, 06 |
| FM-15 | Sample | Coordinate reference of a raster or upload misread | Missing or wrong `.prj`; legacy `crs` member | Geometry displaced | CRS source recorded per dataset; unsafe PROJ strings refused | A wrong but valid CRS cannot be detected | FC-01, 05 |
| FM-16 | Synthetic pack | Demo pack used for a real briefing | Left as default after trial | Invented terrain, people and zones | Watermark everywhere (SYS-022) | None found | FC-12 |

## What the FMEA asks for

1. A recorded issue or effective date per layer and an age check (FM-04,
   FM-11): SAF-011, not built.
2. Confirmation by test or reading of the six "not confirmed" cells above,
   each as a verification case in the code-touching phase.
3. A written procedure for building and releasing a pack (who, from which
   sources, which checks, what record), as the DO-200B angle of the plans
   asks (`../01-plans/plans.md` section 1.4).
