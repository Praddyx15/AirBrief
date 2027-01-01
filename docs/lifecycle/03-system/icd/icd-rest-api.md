# ICD: REST API

AB-ICD-API, issue 1, 2026-11-21. Between any client (the web application
first) and the `api` item. **The contract is `docs/SPEC.md` section 4** and
the live OpenAPI document (`/docs` when `API_DOCS` is on); this ICD lists
what crosses the interface and the rules that matter for safety, and does not
copy the schemas.

## 1. Transport

HTTP, JSON bodies (multipart for uploads). Coordinates are GeoJSON order
`[lon, lat(, z)]` in WGS84, rounded to 8 decimals; units are SI; times are
UTC. Errors are always `{"error": {"code", "message", "details"}}`.

## 2. Resources

| Group | Paths | Carries |
|---|---|---|
| Health and metadata | `GET /health`, `GET /api/meta/` | Version, schema version, installed packs, native backend; analysis kinds with their parameter schemas, presets |
| Datasets | `POST/GET /api/files/`, `GET/DELETE /api/files/{id}/`, `.../measurements/`, `.../features/`, `.../export/` | Uploads, measurement per feature, features as GeoJSON |
| Samples | `GET /api/samples/`, `POST /api/samples/{name}/`, `.../download/` | Built-in sample files |
| Analyses | `POST/GET /api/analyses/`, `GET/DELETE /api/analyses/{id}/`, `.../cancel/`, `.../export/`, `.../export/tables/` | A job: kind, parameters, status, progress, result envelope. The listing leaves out parameters and results (`full=true` for at most 10 with them) |
| Briefs | `POST /api/briefs/`, `POST /api/briefs/bundle/` | Brief JSON or zip bundle from 1 to 12 analysis ids; stateless |
| Context | `GET /api/context/`, `GET /api/places/`, `GET /api/datapacks/{name}/basemap/`, `/api/basemap-assets/...` | Pack layers for the map, place search, offline basemap |
| Parsing and fetch | `POST /api/geometry/parse/`, `POST /api/flightmd/fetch/` | Typed coordinates to geometry; a flight report fetched under the outbound rules |

## 3. Rules that matter for safety

| Rule | Where stated |
|---|---|
| The result envelope carries the data pack name, its synthetic flag and its content hash | SPEC 4 (tables, jobs) |
| An analysis on a pack that fails its hashes is refused (`datapack_integrity`, HTTP 503); a pack without hashes adds `datapack_unverified` | SPEC 4 (jobs); `airbrief_core/errors.py` |
| The zone profile and assessment choices are stored explicitly with each analysis, so a later change of defaults does not change what a stored analysis means | SPEC 4 (resolving inputs) |
| `params.dataset_zones` from the client is always removed and refilled by the server from the named datasets | SPEC 4 |
| Parameters are bounded (32 nesting levels, vertex and list limits); beyond them 422 `invalid_params` or `too_complex` | SPEC 4 |
| A job past `JOB_TIMEOUT_S` fails with `job_timeout`; an interrupted job is marked failed, never left running | SPEC 4 (jobs) |
| Every export carries the evidence notice and, for synthetic packs, the watermark | SPEC 4 (analysis exports) |

## 4. Access

Anonymous capability model (ADR-0008): an owner token per dataset and
analysis, required for changes when enforced; request guards before every
route (`docs/features/abuse-limits.md`, `docs/features/access.md`,
`SECURITY.md`).

## 5. Open points

- No version prefix in the paths; compatibility across releases rests on
  `schema_version` (to confirm how clients are expected to use it).
- A machine-readable copy of the OpenAPI document is not kept under
  configuration control (planned).
