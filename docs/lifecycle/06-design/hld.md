# High-level design

AB-HLD, issue 1, 2026-11-21. The design description is mostly already
written: this file points to it and adds only what was missing. As built;
nothing here proposes a change.

## 1. Where the design is

| Subject | Where |
|---|---|
| Package map, public functions, conventions | `docs/SPEC.md` sections 1 and 2 |
| Behaviour of each analysis | `docs/SPEC.md` section 3; `docs/features/*.md` |
| API, database, jobs, guards | `docs/SPEC.md` section 4 |
| Pack builder, samples; frontend | `docs/SPEC.md` sections 5 and 6 |
| Pure core behind a web service | ADR-0001 |
| Local projections for measurement | ADR-0002 |
| SQLite by default, database-agnostic storage | ADR-0003 |
| H3 hexagonal grids | ADR-0004 |
| Evidence, not decisions | ADR-0005, ADR-0010 |
| Geographic user interface | ADR-0006 |
| Optional C++ kernel | ADR-0007 |
| Anonymous capability security model | ADR-0008 |
| First run and framework upgrade | ADR-0009 |
| Zone engine v2 and per-feature runs | ADR-0011 |
| Items and interfaces | `../03-system/system-architecture.md`, `../03-system/icd/` |

## 2. Data flow (added)

```
upload / pin / typed text
   -> reader (io/*)  -> features in the file's CRS -> WGS84 + measurement (geo/*)
   -> stored (datasets, features)

analysis request {kind, dataset?, feature_indices?, params}
   -> api: bound the params, resolve geometry and zone datasets, store profile and choices
   -> job -> orchestrator: select the data pack for the inputs' bounding box,
             verify its hashes (refuse on mismatch, warn when unverified)
   -> analysis module run(params, ctx): reads layers through DataPack / RasterSampler
   -> result: facts, layers (GeoJSON, WGS84), issues, verdict or figures, disclaimer
   -> envelope: + pack name, synthetic flag, pack content hash -> stored

brief request {analysis_ids, operation}
   -> build_brief (stateless): sections, cross-check warnings, provenance hashes
   -> JSON, HTML (brief_html.py) or zip bundle, optionally signed
```

Data only ever moves forward along these lines: no analysis writes to a data
pack, and no brief is stored.

## 3. States (added)

| Object | States | Transitions |
|---|---|---|
| Dataset | `PENDING` -> `PROCESSING` -> `COMPLETED` or `FAILED` | Small files are processed in the request; others as a job. Names as used in SPEC 4; the exact set is to confirm in `api/models.py` |
| Analysis (job) | `PENDING` -> `RUNNING` -> `COMPLETED`, `FAILED` or cancelled | Claimed by compare-and-set; heartbeat every 10 s; no heartbeat for 60 s -> `FAILED` (`interrupted`); past `JOB_TIMEOUT_S` -> `FAILED` (`job_timeout`) at the next checkpoint |
| Data pack | `verified`, `unverified`, `mismatch` | Computed from the manifest and files when the pack is opened; file hashes cached by path, size and modification time |
| Airspace assessment | complete or not (`assessment_complete`) | Not complete without a pack, without an aerodromes layer or outside the pack |
| Zone, per run | active, inactive (with reason) | By planned window and vertical band |

## 4. Error handling (added)

- The core raises `AirBriefError` subclasses (`IngestError`, `DataPackError`,
  `AnalysisError`, `AnalysisCancelled`) with a code from
  `airbrief_core/errors.py`, a message and details; it does not raise bare
  exceptions for bad input. The API maps each code to an HTTP status (for
  example `datapack_integrity` 503, `rate_limited` 429) and always answers
  `{"error": {...}}`.
- Three grades, in order of severity: an **error** stops the run (required
  data missing, invalid parameters, integrity mismatch); an **issue** with
  severity warning or info travels in the result (optional data missing,
  partial coverage, approximated reference); a **brief warning** is raised
  when analyses are put together (data pack changed, parameters disagree).
- The safe direction is fixed by SAF-002 and SAF-003: where a decision input
  is unknown the more restrictive answer is given, and a data gap lowers the
  verdict to caution at best. Two places where the code does otherwise are
  logged (PR-002, PR-003).
- Refusals by the request guard are logged on the `airbrief.security` logger
  with a salted hash of the client address.

## 5. Resource limits (added; values from SPEC 4 and the code)

| Resource | Limit |
|---|---|
| Parameter nesting, vertices | 32 levels; `MAX_PARAM_VERTICES` |
| Zone files | 5,000 zones, 1,000,000 vertices, 100 volumes and 10 periods per zone, radius 500 km |
| Zones per analysis | 200 user zones; 10 zone datasets, 5,000 dataset zones |
| Per-feature runs | 1,000 features (line of sight 500); none started after 600 s |
| Airspace sampling | 5,000 profile points, 20,000 vertex samples, 2,000 interior samples, 200 obstacles listed |
| Ground-risk grid | 2,000,000 candidate cells, 4,000,000 samples, adjacent area 250,000 points |
| Shows | 5,000 tracks; 500,000 pair-frames |
| Context view | 2 degrees, 5,000 features, 100,000 vertices |
| Data pack area | 2 degrees by 2 degrees |
| Job time, workers | `JOB_TIMEOUT_S`; `WORKER_THREADS` in-process, or a standalone worker |
| Requests and storage | Body size, `RATE_LIMIT_PER_HOUR`, `STORAGE_QUOTA_MB`, `UPLOAD_TTL_HOURS` |
| Outbound fetch | 5 MB, 3 redirects, timeout per request |

Memory and time on the largest data pack allowed, measured on 2027-01-01 with
`tools/measure_limits.py` (a Windows 11 laptop; one run each, in a process of its
own):

| Analysis of the whole pack | Cells asked for | Time | Peak resident memory |
|---|---|---|---|
| `ground_risk` with a contingency volume | 200,000 | 27 s | 1.14 GB |
| `evtol_siting` | 200,000 | 15 s | 0.73 GB |
| `airspace` | 200,000 | 10 s | 0.65 GB |
| `evtol_corridor` | 300,000 | 12 s | 0.65 GB |

The pack is generated: 2 by 2 degrees, terrain at 1 arc-second (7,200 by 7,200
pixels), population at 30 arc-seconds, 120,000 land-cover polygons, 10,000 water
polygons and 50,000 obstacles; it has no zones, aerodromes, power lines or
places. 0.11 GB is there before the run. A raster is read whole: the terrain
takes 0.21 GB once loaded and about twice that while it loads. It stays loaded
with its pack, so runs in one process share it, and a process that has read
several such packs holds the terrain of each. Shows, flight audits and line of
sight at their own limits have not been measured.

## 6. Low-level design

`lld-zon.md` (zone classification), `lld-hgt.md` (heights), `lld-grk.md`
(ground risk). The other modules are planned: airspace orchestration,
line of sight, environment, survey, shows, eVTOL, flight audit, batch, brief
and verification, data pack and raster sampling, readers, API services, pack
builder, MCP server, web application, native kernel.
