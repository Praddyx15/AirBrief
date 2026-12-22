# Plans

AB-PLANS, issue 1, 2026-11-21. The five plans in one file, because the
project is one small team and one repository: approval aspects (1),
development (2), verification (3), configuration management (4), quality
assurance (5). Each section says what is done today and what is planned.
**No plan here has been submitted to or agreed with an authority, and nothing
claims compliance.**

## 1. Plan for software aspects of approval (ground software)

### 1.1 System and classification

AirBrief is ground software that processes aeronautical and geographic data
to brief unmanned aircraft operations before flight
(`../03-system/conops.md`). It is not airborne, not in a command loop and not
part of an air traffic service.

| Standard | Use here |
|---|---|
| RTCA DO-200B (aeronautical data processing) | The key standard: data quality requirements per layer, the pack builder as the data-processing chain, integrity from origin to use. Applied as a frame; the product is not an approved data supplier and no letter of acceptance is sought (to decide with the authority) |
| RTCA DO-278A (ground software) | The software process frame: plans, standards, requirements, design, verification, configuration management, quality assurance |
| SAE ARP4754B, ARP4761A | Method at system and safety level: needs, system requirements, hazard assessment, FMEA (editions to confirm) |
| JARUS SORA 2.5 | Where the product computes ground-risk evidence. The product outputs evidence, never a GRC, ARC or SAIL (ADR-0005) |
| RTCA DO-178C | Does not apply: no airborne software |

Classification was checked against the code on 2026-11-21: the core has no
vehicle interface, no command output and no flight-time function; exports
exclude flight lines and mission files by design.

### 1.2 Proposed levels

From `../04-safety/hazard-assessment.md` section 4: AL3 for the airspace,
heights, ground-risk and data-pack parts of the core; AL4 for the API, web
application and tool server; AL5 for the remaining analyses; DPAL 2 for
aerodrome, zone, terrain, geoid and obstacle layers and DPAL 3 for the rest.
**Proposals, to be agreed with the authority**; the mapping of classes to
levels is to confirm.

### 1.3 Lifecycle and data

Lifecycle data is indexed in `../README.md`. The development was done before
this set existed; requirements and design below system level are being
written from the code as built (reverse engineering, which DO-278A allows
with conditions; to confirm the conditions with the authority).

### 1.4 The data-processing angle (DO-200B)

| Topic | Today | Planned |
|---|---|---|
| Data quality requirements | `../03-system/data-quality-requirements.md` (proposal) | Agree currency periods; add per-layer effective dates (SYS-021) |
| Processing procedure | The builder's commands in `RUNBOOK.md` 2.1, 2.2 and `docs/data-guide.md` | A written procedure for build, check and release of a pack, with a record per build |
| Integrity | SHA-256 per file, pack content hash, refusal on mismatch | Source-side checksums where publishers offer them |
| Traceability | Source, licence and answering address per layer; hashes on the brief | Source issue date; a list of transformations per layer |
| Tools | Rasterio, PROJ, Shapely, H3 and the builder itself transform data | Tool qualification need to be assessed per tool (to decide) |
| Error reporting to sources | None | A way to report data errors found back to the source |

### 1.5 Open points for the authority

Which authority and which route; whether the product gets any safety credit;
acceptability of open data for the airspace function; the level mapping.

## 2. Software development plan

- **Process.** Changes go through pull requests against `docs/SPEC.md` as
  the contract: code and SPEC are changed together (`CONTRIBUTING.md`). A new
  feature gets a note in `docs/features/` with a repeatable check; a decision
  with lasting effect gets an ADR.
- **Requirements.** From this issue on, a behaviour change updates the HLR
  (and LLR where one exists) in the same change
  (`../02-standards/requirements-standard.md`). Planned: enforcement by a
  trace check.
- **Languages and environment.** Python 3.11+ (core, API, builder),
  TypeScript (web application, Node 20+), C++ (optional kernel). Dependencies
  pinned through `requirements/constraints.txt` and
  `frontend/package-lock.json`. Database schema by Alembic migrations.
- **Standards.** `../02-standards/` (requirements standard; pointers to the
  coding rules). Planned: a design standard and a written C++ standard.
- **Transition criteria.** Planned: a change is ready for review when lint,
  types and tests pass and its requirements are updated; ready to merge when
  reviewed by someone other than its author.

## 3. Software verification plan

- **What exists.** A pytest suite of about 85 files under `tests/core` and
  `tests/api`, with markers for native and network tests; frontend unit tests
  and browser tests; known-answer references in `RUNBOOK.md` section 6;
  guides in `testing/`. CI runs lint, types and tests on each pull request
  (`.github/workflows/ci.yml`).
- **Requirements-based testing.** Each HLR and LLR names the test file that
  appears to cover it. Planned: `covers:` tags in the tests, a check that
  every active requirement is named by a test and every tag names a live
  requirement, and a generated matrix.
- **Methods.** Test by default; Inspection for wording and import rules;
  Analysis for data quality and resource limits; Demonstration for the web
  application where a browser test does not exist.
- **Coverage.** Coverage configuration exists in `pyproject.toml`; no
  coverage record is kept per baseline (planned). Structural coverage goals
  follow the agreed level (to decide).
- **Robustness.** Existing suites on input validation, abuse limits and
  review regressions. Planned: a case for each "not confirmed" cell of the
  FMEA.
- **Independence.** Planned: reviews and test design by someone other than
  the author for AL3 items.
- **Nothing was run in this phase.** No test result is claimed.

## 4. Software configuration management plan

- **Items.** Source, tests, documents and this lifecycle set are in one git
  repository; data packs are built outside it and identified by name,
  version, creation time and content hash; release packs are published with
  the release.
- **Identification.** Package version in `pyproject.toml` (1.2.0), result
  `SCHEMA_VERSION`, `BRIEF_SCHEMA_VERSION`; documents here carry an id, issue
  and date.
- **Baselines.** Planned: a baseline is a tagged commit with its test,
  coverage and trace records. The working tree held about 300 uncommitted
  changes when this set was written, so this set describes the working tree,
  not a baseline.
- **Change control.** Pull requests; `CHANGELOG.md`. Planned: change requests
  linked to problem reports.
- **Problem reporting.** `../10-configuration/problem-reports.md`.
- **Environment.** Planned: a configuration index listing toolchain and
  dependency versions per baseline, and a software bill of materials.
- **Archive and release.** `.github/workflows/release.yml`, `DEPLOYMENT.md`,
  `DOCKER.md`; backup and restore are described there (to confirm) and
  tested in `tests/api/test_backup_restore.py`.

## 5. Software quality assurance plan

- **Today.** Automated gates in CI (lint, types, tests, secret scanning
  configuration in `.gitleaks.toml`); the contribution rules.
- **Planned.** Review checklists per data item; a review record per change to
  requirements, design or safety documents; periodic audits that the process
  in sections 2 to 4 was followed; a conformity review before a release that
  claims any level; independence of the person doing them.
- **Deviations.** Recorded as problem reports with a decision.
