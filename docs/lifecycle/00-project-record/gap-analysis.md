# Gap analysis

AB-GAP, issue 1, 2026-11-21. What existed before this lifecycle set, what
exists after it, and what a later phase that touches code must do. This phase
was documentation only: new files under `docs/lifecycle/`, no change to any
existing file, nothing installed, nothing run.

## 1. Before and after

| Lifecycle item | Before | After this phase |
|---|---|---|
| Plans (approval aspects, development, verification, CM, QA) | None as such; process in `CONTRIBUTING.md`, `testing/`, CI | `01-plans/plans.md` (not agreed) |
| Standards | Conventions in `docs/SPEC.md` 1; ruff and mypy settings | Requirements standard and grammar; pointers to the coding rules. No design or C++ standard |
| Concept of operations, stakeholder needs | README prose | `03-system/conops.md`; 14 needs |
| System requirements | None | 30 (29 active, 1 proposed) |
| System architecture and ICDs | `docs/SPEC.md` 2 and 4; `docs/MCP.md` | Architecture note; 5 ICDs that point to SPEC |
| Data quality requirements | Licences and sources in `DATA_LICENSES.md` | Per-layer proposal with DPAL and currency periods |
| Hazard assessment, FMEA, safety requirements | ADR-0005 (evidence, not decisions); disclaimers | 15 failure conditions; 16 FMEA rows; 14 safety requirements (13 active, 1 proposed) |
| High-level requirements | `docs/SPEC.md` and feature notes (specification prose) | 70 HLR (69 active, 1 proposed), each with a parent and a named test file |
| Low-level requirements | Module docstrings | 42 LLR for three modules (zones 18, heights 11, ground risk 13); the rest planned |
| Design description | SPEC, 11 ADRs, 19 feature notes | `06-design/hld.md` adds data flow, states, errors, limits; 3 LLD |
| Source code, executable | Exists | Unchanged |
| Verification cases and procedures | About 85 pytest files, frontend tests, RUNBOOK checklist | Unchanged; named from the requirements, not tagged |
| Verification results | CI runs; none kept per baseline | Unchanged |
| Traceability | None | Upward links in the `.sdoc` files (not machine-checked); test links as text only |
| Configuration index, environment index | `requirements/constraints.txt`, lock files | Unchanged (planned) |
| Problem reports | Issue tracker | `10-configuration/problem-reports.md`: 13 found by reading |
| Reviews, QA records | Pull request reviews | Unchanged (planned) |
| Accomplishment summary | None | `11-summary/sas.md` (draft) |

## 2. What the code-touching phase must do

All **planned, awaiting the owner's decision**. None was started.

| # | Task | Touches | Why |
|---|---|---|---|
| 1 | Install StrictDoc (pin a version), add its configuration with the `@airbrief` grammar alias, run a first export and fix what it rejects | Dev dependency, one config file | The `.sdoc` files are hand-written and unchecked |
| 2 | Add trace tags to the tests (`covers: REQ-...` / `covers: LLR-...` above the test or in its docstring), confirming or correcting each file named in VERIFICATION_NOTE | `tests/` | RS-05: the test links are only "appears to cover" |
| 3 | Add trace tags to the code for each LLR (a comment naming the LLR on the function) | `airbrief_core/analyses/zones.py`, `heights.py`, `groundrisk.py` first | Code-to-requirement trace |
| 4 | Write a trace check tool: parse the `.sdoc` files, apply the checkable rules (unique ids, parents, verification method, every active requirement tagged by a test, no dangling tag), write a matrix; run it in CI | `tools/`, CI workflow | Without it the trace decays |
| 5 | Enforce the coding rules that are written but unchecked: type hints on all functions (mypy `disallow_untyped_defs` or ruff ANN), module docstrings (ruff D100), the core's import rule (no `api`, no web framework, no network outside `data/fetch.py`), broad-exception and assert rules | `pyproject.toml`, possibly code fixes | Code standard objective; REQ-DPK-007 |
| 6 | Decide and act on the problem reports, PR-001 first (data currency) | Core, builder, manifest | FC-02 has no built mitigation |
| 7 | Write the missing LLR and LLD for the other modules (list in `06-design/hld.md` 6), reading each module in full | Documents; tags as in 3 | Only three modules are covered |
| 8 | Confirm the six "not confirmed" FMEA cells by test or reading; add a test where none exists | `tests/` | FMEA section "What the FMEA asks for" |
| 9 | Check the SORA table values in `models/presets.py` against the published text and record it | Document; maybe a test | The values were not read |
| 10 | Keep verification results per baseline: test report, coverage, trace matrix, measurements of time and memory at the limits | CI, `07-verification/` (new) | No results are kept |
| 11 | Configuration index and bill of materials per baseline; commit or otherwise baseline the working tree first | CI, `10-configuration/` | About 300 uncommitted changes at the time of writing |
| 12 | A written pack build-and-release procedure and a record per build | Builder, document | DO-200B processing procedure |
| 13 | Review checklists and first review records; a design standard; a C++ standard for the kernel | Documents | QA and standards gaps |

## 3. Decisions the owner must make first

1. Which authority and route, and whether any safety credit is sought. Every
   proposed level depends on it.
2. Whether to accept the proposed levels as a working assumption meanwhile.
3. Currency periods per data layer.
4. The order of tasks 1 to 13.
