# Low-level design: evidence brief, page, verification and signing

AB-LLD-BRF, issue 1, 2026-11-22. `airbrief_core/brief.py` (about 2,170
lines; lines 136 to 170, 404 to 535 and 1898 to the end were read),
`airbrief_core/brief_html.py` (lines 1 to 135, 230 to 290 and 357 to the end),
`airbrief_core/verify.py` and `airbrief_core/signing.py` (all). Requirements:
`../05-requirements/llr-brf.sdoc`. Method and reasons: `docs/SPEC.md`
section 3 (evidence brief), `docs/features/evidence-integrity.md`.

## 1. Purpose

Turn 1 to 12 finished analyses and the operator's notes into one brief that
always has the same sections in the same order, says what was not assessed,
names every departure from the safe defaults, warns where the analyses
disagree, and carries hashes that let a reader prove the bundle unchanged.

## 2. Data

| Name | Kind | Content |
|---|---|---|
| `BriefSource` | model (`models/brief.py`) | One analysis envelope, its dataset reference and bounding box |
| `_Source` | internal | The envelope split up: kind, stored parameters, parameters with defaults, result, pack name, synthetic flag, pack hash, times, non-default list |
| `Brief`, `BriefSection`, `BriefPart`, `BriefProvenance` | models | The output; `SECTION_ORDER` fixes the sections |
| `SYNTHETIC_WATERMARK`, `EVIDENCE_NOTICE`, `UNSIGNED_NOTE` | constants | Fixed texts |
| `MAX_BRIEF_ANALYSES` | constant | 12 |
| `MAX_BUNDLE_FILES`, `MAX_BUNDLE_BYTES` | constants (verify) | 1,000 files, 256 MB; JSON files at most 16 MB |

## 3. `build_brief`, step by step

1. Refuse 0 or more than 12 sources.
2. Wrap each source; fill the kind's defaults into its parameters (as given
   when they no longer validate) and list its non-default safety parameters.
3. Sort by kind rank, finish time, id.
4. If the pack-reading analyses mix synthetic and real packs, flag each part.
5. Ask each kind's contributor (or the batch contributor) for its parts and
   file them under their section keys.
6. Build the sections in `SECTION_ORDER`: not assessed, partial or assessed,
   with the worst verdict.
7. Compute the synthetic flag, the overall extent, the pack provenance (from
   the installed manifests given), the inputs and the analysis provenance.
8. Run the cross-checks (dataset, area groups, repeated kinds, aircraft
   against ground-risk assumptions, environment date, non-default
   parameters, changed pack) and drop repeats.
9. Hash the brief without the generation time and store the hash.

## 4. Page (`render_brief_html`)

One string: CSP meta (`default-src 'none'`), inline CSS, notice, header,
synthetic banner and watermark when synthetic, cross-checks (synthetic ones
left to the banner), operation card, inline SVG map with legend, assessed
cards, the not-assessed list, provenance, the fixed foot line. Every text
goes through `html.escape`; colours and numbers come from the code, not from
the data. The map draws only the key evidence layers, at most 2,000 features
each, projected equirectangularly; it is labelled "Not for navigation".

## 5. Verification and signing

`verify_bundle` opens the zip, checks every entry name and flag before any
read, reads `provenance.json`, re-hashes each listed entry within a 256 MB
budget, flags unlisted entries, then checks `signature.json` when present:
algorithm, signed file, key id, Ed25519 over the exact provenance bytes.
Every failure is a problem line; the CLI exits 1 when there is any.
`signing.py` loads or creates the instance key (PEM PKCS#8, never
overwritten, mode 0600) and signs the provenance bytes.

## 6. Errors and limits

`ValueError` for the source count, NaN in canonical JSON, bad keys;
`RuntimeError` without `cryptography`; the verifier reports
`unsafe_archive`, `unsupported_format`, `too_many_files`,
`archive_too_large`, `corrupt_file` as problems rather than raising.

## 7. Notes

`verify_bundle` passes a bundle whose `provenance.json` lists no entries at
all (nothing requires `brief.json`). `datapack_changed` compares manifest
hashes only: an installed pack whose files no longer match an unchanged
manifest is not flagged here (the integrity check refuses it at analysis
time instead). The per-kind contributors and formatting helpers are not
described here (planned).
