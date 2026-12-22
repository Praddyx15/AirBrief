# Lifecycle data

The index of AirBrief's lifecycle data: every data item that RTCA DO-278A
(ground software), RTCA DO-200B (aeronautical data processing) and SAE
ARP4754B / ARP4761A (system and safety) ask for, the file that holds it, and
its state. This set was written on 2026-11-21 as a documentation-only phase:
new files in this folder, no change to any existing file, nothing installed
and nothing run.

**Nothing here claims certification, compliance or an agreed assurance
level.** Levels are proposed in the hazard assessment and are to be agreed
with the authority, which is not yet chosen. Clause and section numbers of
the standards are left out or marked "to confirm"; ARP4754B and ARP4761A are
cited by name only until the editions are held.

**The `.sdoc` files are hand-written StrictDoc and have not been
machine-checked in this phase.** StrictDoc is not installed and no trace tool
exists yet (`00-project-record/gap-analysis.md`).

States: **exists** (the item is there and current), **partial** (some of it,
with what is missing said in the file or below), **planned** (not started;
where it will go).

## Classification

Ground software that processes aeronautical and geographic data and produces
evidence for a person; it controls nothing and decides nothing (ADR-0005).
DO-200B is the key standard, DO-278A the software process frame, ARP4754B and
ARP4761A the method at system and safety level, JARUS SORA 2.5 where
ground-risk evidence is computed. DO-178C does not apply. Checked against the
code; reasoning in `01-plans/plans.md` section 1.1.

## Folders

| Folder | Holds |
|---|---|
| `00-project-record/` | Gap analysis: before, after, and what the code-touching phase must do |
| `01-plans/` | The five plans in one file |
| `02-standards/` | Requirements standard, the StrictDoc grammar, pointers to the coding rules |
| `03-system/` | ConOps, stakeholder needs, system requirements, architecture, data quality requirements, ICDs (`icd/`) |
| `04-safety/` | Hazard assessment, data-pipeline FMEA, safety requirements |
| `05-requirements/` | High-level requirements; low-level requirements for three modules |
| `06-design/` | High-level design (additions to SPEC and the ADRs); low-level design for the same three modules |
| `10-configuration/` | Problem reports |
| `11-summary/` | Accomplishment summary (draft) |

Folders `07-verification/`, `08-traceability/` and `09-reviews/` are planned
and not created.

## Existing documents that already cover an item

These stay where they are and are linked, not copied.

| Document | Covers |
|---|---|
| `docs/SPEC.md` | The contract between the parts: conventions, package map, behaviour of each analysis, API, storage, pack builder, frontend, tests. The detailed requirement and design source |
| `docs/adr/0001` to `0011` | Design decisions and their reasons |
| `docs/features/*.md` | Method, sources and a repeatable check per feature |
| `docs/rules/*.md` | Where every number of each national rule profile comes from |
| `docs/MCP.md` | The tool-protocol server |
| `docs/data-guide.md`, `DATA_LICENSES.md` | Data layers, sources, licences, attribution |
| `RUNBOOK.md` | Running, the manual acceptance checklist, known-answer references, troubleshooting |
| `testing/*.md` | How the test suites are run (CI, PostgreSQL, native kernel, real data, security, web) |
| `SECURITY.md` | Security model, what is guarded against, known limits |
| `CONTRIBUTING.md`, `pyproject.toml` | Process and coding rules; lint and type settings |
| `DEPLOYMENT.md`, `DOCKER.md` | Installation |
| `CHANGELOG.md` | Change history |

## Software lifecycle data (DO-278A; item names follow the DO-178C chapter 11 list, to confirm against the copy held)

| Item | File | State |
|---|---|---|
| Plan for Software Aspects of Approval | `01-plans/plans.md` section 1 | Exists (not agreed) |
| Software Development Plan | `01-plans/plans.md` section 2; `CONTRIBUTING.md` | Exists |
| Software Verification Plan | `01-plans/plans.md` section 3; `testing/README.md` | Exists |
| Software Configuration Management Plan | `01-plans/plans.md` section 4 | Exists |
| Software Quality Assurance Plan | `01-plans/plans.md` section 5 | Exists |
| Software Requirements Standards | `02-standards/requirements-standard.md`, `02-standards/requirements.sgra` | Exists (rules are review items; no tool check) |
| Software Design Standards | None | Planned |
| Software Code Standards | `02-standards/requirements-standard.md` section 5 (pointers); `docs/SPEC.md` section 1; `pyproject.toml`; `CONTRIBUTING.md` | Partial: Python and TypeScript rules exist and are partly enforced; no written C++ standard |
| Software Requirements Data | `05-requirements/hlr.sdoc` (70 HLR); `llr-zon.sdoc` (18), `llr-hgt.sdoc` (11), `llr-grk.sdoc` (13) | Partial: HLR exist; LLR for three modules only |
| Design Description | `06-design/hld.md`, `lld-zon.md`, `lld-hgt.md`, `lld-grk.md`; `docs/SPEC.md`; `docs/adr/`; `docs/features/` | Partial: high level exists; low level for three modules |
| Source Code | `airbrief_core/`, `api/`, `seed/`, `frontend/`, `native/` | Exists |
| Executable Object Code | Built by the release workflow; containers per `DOCKER.md` | Exists |
| Software Verification Cases and Procedures | `tests/`, `frontend` tests, `RUNBOOK.md` section 5, `testing/` | Partial: exist, not traced to requirements by tag |
| Software Verification Results | CI runs only | Planned: no results kept per baseline; nothing run in this phase |
| Life Cycle Environment Configuration Index | `requirements/constraints.txt`, `frontend/package-lock.json` | Partial: pins exist; no index per baseline |
| Software Configuration Index | None | Planned |
| Problem Reports | `10-configuration/problem-reports.md` | Exists: 13 open, found by reading, not reproduced |
| Software Configuration Management Records | Git history, `CHANGELOG.md` | Partial |
| Software Quality Assurance Records | None | Planned |
| Software Accomplishment Summary | `11-summary/sas.md` | Exists (draft) |
| Trace Data | Parent links inside the `.sdoc` files; test files named in VERIFICATION_NOTE | Partial: not machine-checked; no tags in tests or code; no matrix |
| Review records | None | Planned |

## System and safety data (ARP4754B / ARP4761A method)

| Item | File | State |
|---|---|---|
| Concept of operations | `03-system/conops.md` | Exists |
| Stakeholder needs | `03-system/stakeholder-needs.sdoc` (14) | Exists; not validated with stakeholders |
| System requirements | `03-system/system-requirements.sdoc` (30) | Exists |
| System architecture and allocation | `03-system/system-architecture.md`; `docs/SPEC.md` section 2 | Exists |
| Interface control documents | `03-system/icd/icd-rest-api.md`, `icd-data-sources.md`, `icd-exports-brief.md`, `icd-mcp.md`, `icd-storage.md` | Exists (each points to SPEC for the detail) |
| Functional hazard assessment | `04-safety/hazard-assessment.md` (15 failure conditions) | Exists; proposals only |
| FMEA | `04-safety/fmea.md` (data pipeline, 16 rows) | Partial: data pipeline only; six cells not confirmed |
| Fault tree | None | Planned (for "restricted zone not reported") |
| Safety requirements | `04-safety/safety-requirements.sdoc` (14) | Exists; one not built (SAF-011) |
| Security assessment | `SECURITY.md`; `docs/features/abuse-limits.md`, `outbound-and-parsing.md`, `access.md`, `deployment-hardening.md` | Exists (outside this folder) |
| Validation of requirements and assumptions | None | Planned |

## Data-processing data (DO-200B frame; item names to confirm)

| Item | File | State |
|---|---|---|
| Data quality requirements | `03-system/data-quality-requirements.md` | Exists as a proposal; timeliness not built |
| Data sources, licences, attribution | `DATA_LICENSES.md`; `airbrief_core/data/sources.py` | Exists |
| Data interface and format | `03-system/icd/icd-data-sources.md`; `docs/features/offline.md` | Exists |
| Data processing procedure | Builder commands in `RUNBOOK.md` sections 2.1, 2.2 and `docs/data-guide.md` | Partial: commands exist; no written procedure or build record |
| Integrity protection | SHA-256 per layer and pack; `docs/features/evidence-integrity.md` | Exists |
| Data traceability to origin | Manifest fields; brief provenance | Partial: no source issue date; empty values accepted |
| Tool assessment for data tools | None | Planned |
| Data error reporting | None | Planned |

## Requirement counts

| Level | Count | Notes |
|---|---|---|
| Stakeholder needs (STK) | 14 | |
| Safety requirements (SAF) | 14 | 1 proposed (not built) |
| System requirements (SYS) | 30 | 1 proposed |
| High-level requirements (REQ) | 70 | 1 proposed; 16 areas |
| Low-level requirements (LLR) | 42 | Zones 18, heights 11, ground risk 13; 4 marked derived |

## Next

`00-project-record/gap-analysis.md` section 2 lists the code-touching work
(StrictDoc install, trace tags in tests and code, a trace check tool,
coding-standard enforcement and the rest), all planned and awaiting the
owner.
