# ICD: exports and the evidence brief

AB-ICD-OUT, issue 1, 2026-11-21. What leaves the system for a person or
another program. Contract: `docs/SPEC.md` sections 3 (evidence brief) and 4
(analysis exports, briefs); method: `docs/features/brief.md`,
`docs/features/evidence-integrity.md`.

## 1. Dataset and analysis exports

| Format | Content | Rules |
|---|---|---|
| JSON | The analysis envelope with `notice` and `watermark` | |
| GeoJSON | Every result layer, grids as polygon layers, WGS84 | Survey `lines` never exported |
| KML | The same layers as 2D placemarks, values in `ExtendedData` | XML-illegal characters dropped; heights stay attributes |
| CSV | One table per `?table=` (list at `.../export/tables/`) | UTF-8 with BOM; cells that would start a spreadsheet formula are quoted; a last `notice` column |
| ED-318 | The `zones` layer of an airspace or flight-audit result, or a dataset of zones | Other kinds answer 422 |

Every format carries the evidence notice; results from a synthetic pack carry
the watermark.

## 2. Evidence brief

`POST /api/briefs/` returns the brief as JSON; `POST /api/briefs/bundle/`
returns `airbrief_brief_<12 hex>.zip`. Built by `build_brief` (stateless,
sources in a canonical order).

| Part | Content |
|---|---|
| Sections | Operation, Airspace, Heights and terrain, Obstacles, Ground risk and the rest, always all and in a fixed order (SPEC 3) |
| Warnings | Cross-checks: synthetic data, several datasets, separate areas, parameters that disagree between analyses, non-default safety parameters, `datapack_changed` |
| Provenance (`brief_schema_version` 1.2) | Versions; per analysis `params_sha256`, `result_sha256`, `input_sha256`, `datapack_sha256`; per pack its layers' source, licence, `sha256`, source address, and `created_utc` |
| Bundle | The brief, `provenance.json` and, when a signing key is configured, `signature.json` (Ed25519 over the bytes of `provenance.json`) |

The recipient checks a bundle with `airbrief_core/verify.py`
(`tests/core/test_verify_bundle.py`).

## 3. Link with the flight-report service

A brief's hash can be quoted when a flight log is uploaded to FlightMD, and a
FlightMD report can be opened for audit (`docs/features/with-flightmd.md`).
Reports are fetched server-side under the outbound rules.

## 4. Open points

- The brief shows when the pack was created but not how old each layer's
  source data is (PR-001).
- The signature covers `provenance.json`; that the other files of the bundle
  are bound to it through the hashes inside is to confirm by inspection.
