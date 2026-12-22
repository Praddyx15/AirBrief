# System architecture

AB-ARCH, issue 1, 2026-11-21. The items requirements are allocated to, and
how they connect. The package map and function contracts are in
`docs/SPEC.md` section 2; the reasons are in `docs/adr/`. This file names the
items and their boundaries only.

## 1. Items

| Item (ALLOCATION) | What it is | Where | Key references |
|---|---|---|---|
| `core` | Pure Python library: geometry and measurement, readers, analyses, brief, signing and verification. No web framework, no database, no network | `airbrief_core/` (except `data/fetch.py`, `mcp_server.py`) | ADR-0001, 0002, 0004, 0005 |
| `api` | FastAPI service: datasets, analyses as jobs, briefs, exports, context layers, request guards, storage | `api/`, `alembic/` | ADR-0001, 0003, 0008 |
| `web` | Next.js web application: map, forms, result tables, brief view | `frontend/` | ADR-0006, 0009 |
| `native` | Optional C++ kernel behind `airbrief_core/_native.py`, with a Python fallback | `native/` | ADR-0007 |
| `seed` | Pack builder and sample generator: fetches, clips, converts and seals data packs. The only code that uses the network to get data | `seed/`, `airbrief_core/data/fetch.py`, `airbrief_core/data/sources.py` | `DATA_LICENSES.md`, `docs/data-guide.md` |
| `mcp` | Tool-protocol server over standard input and output | `airbrief_core/mcp_server.py` | `docs/MCP.md` |
| `data` | The data packs themselves: a manifest and layer files | `data/datapacks/<name>/` | `data-quality-requirements.md` |
| `tools` | CI workflows, demo-video tooling, the planned trace check | `.github/workflows/`, `tools/` | `testing/ci.md` |
| `installation` | Configuration, deployment, backup | `.env.example`, `DEPLOYMENT.md`, `DOCKER.md` | `RUNBOOK.md` |
| `procedure` | What the operator does: verify on the official source, keep packs current | ConOps 5 | |

The protobuf contracts in `contracts/` describe a possible exchange with an
external planning system; no item in this list was seen to use them at run
time (to confirm).

## 2. Connections

```
 public data sources --(https, build time)--> seed --> data pack (manifest + layers, hashed)
                                                              |
 browser (web) --REST/JSON--> api --function calls--> core <--+ (read-only, verified)
                               |                        ^
 automated client --stdio (MCP)-------------> mcp ------+
                               |
                          SQL database + upload storage
 api --https (guarded)--> FlightMD report service (optional)
```

| Interface | Between | ICD |
|---|---|---|
| REST API | web or any client, and api | `icd/icd-rest-api.md` |
| Data sources and data pack | public sources, seed, data, core | `icd/icd-data-sources.md` |
| Exports and brief | api or core, and the recipient | `icd/icd-exports-brief.md` |
| MCP tools | automated client and mcp | `icd/icd-mcp.md` |
| Storage | api and the database and file store | `icd/icd-storage.md` |

## 3. Independence and partitioning (as built)

- The core has no path to the network or the database; analyses see data only
  through a verified `DataPack` and their parameters.
- The API is the only writer of the database and upload store; briefs are
  stateless and stored nowhere.
- The native kernel is optional and replaceable per function; equivalence is a
  test matter (SYS-029).
- There is no partition between analyses of different proposed assurance
  level inside the core: all run in one process and share the readers. The
  hazard assessment therefore proposes one level for the core as a whole.

## 4. Allocation of proposed levels

Proposed in `04-safety/hazard-assessment.md` section 4 and repeated here only
as a pointer; nothing is agreed with an authority.
