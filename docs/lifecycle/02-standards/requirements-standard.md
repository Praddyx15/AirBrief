# Requirements standard

AB-RS, issue 1, 2026-11-21. How requirements are written and kept, at every
level, in StrictDoc. Reviews cite the rule ids (RS-nn). No tool checks these
rules yet: the trace check tool and the StrictDoc install are planned
(`00-project-record/gap-analysis.md`), so every rule here is a review item in
this phase.

## 1. Levels

| Level | Id form | Document | States | Parent | Verified by |
|---|---|---|---|---|---|
| Stakeholder need | `STK-nnn` | `03-system/stakeholder-needs.sdoc` | What a stakeholder needs, in their words | None; SOURCE names the ConOps section | Validation with the stakeholder |
| Safety requirement | `SAF-nnn` | `04-safety/safety-requirements.sdoc` | What must hold to keep a failure condition at its class | None; SOURCE names the hazard-assessment failure condition or FMEA row | Through its SYS children; analysis |
| System requirement | `SYS-nnn` | `03-system/system-requirements.sdoc` | What the system does, allocated to items | One or more STK or SAF | Tests of its HLR children; analysis |
| Software high-level requirement (HLR) | `REQ-<AREA>-nnn` | `05-requirements/hlr.sdoc` | Behaviour of one software item, observable at its interfaces | Exactly one SYS (more only with a reason in COMMENT) | Requirements-based tests |
| Software low-level requirement (LLR) | `LLR-<ITEM>-nnn` | `05-requirements/llr-<item>.sdoc` | Detail from which code is written directly: inputs, outputs, limits, error behaviour | One or more HLR | Tests; review or analysis only with a stated reason |
| Data quality requirement | `DQR-<LAYER>` | `03-system/data-quality-requirements.md` (a table, not StrictDoc, in this phase) | Accuracy, resolution, assurance level, timeliness, completeness, traceability and format of one data layer | SYS-019 to SYS-021 | Analysis of the source; pack-builder tests |

AREA is two to four capitals: `ING` ingest and measurement, `ZON` airspace and
zones, `HGT` heights and terrain, `GRK` ground risk, `ENV` environment, `LOS`
line of sight, `PLN` survey, eVTOL and shows, `AUD` flight audit, `BAT`
per-feature runs, `BRF` brief and exports, `DPK` data packs, `API` REST API
and jobs, `SEC` request guards and access, `MCP` tool-protocol server, `WEB`
web app, `NAT` native kernel. ITEM for an LLR matches its file name
(`llr-zon.sdoc` holds `LLR-ZON-nnn`).

## 2. Rules

| Rule | Text |
|---|---|
| RS-01 | Every requirement is a `[REQUIREMENT]` node of the grammar `02-standards/requirements.sgra`, with its fields in grammar order and choice values from the grammar |
| RS-02 | UIDs are unique across all documents and never reused. A dropped requirement keeps its UID with `STATUS: Deleted` |
| RS-03 | Parent levels: SYS to STK or SAF; HLR to SYS; LLR to HLR. Every active or proposed SYS, HLR and LLR has a parent; STK and SAF have a SOURCE |
| RS-04 | SYS, HLR and LLR state a VERIFICATION method (Test, Analysis, Inspection, Demonstration) |
| RS-05 | Until tests carry trace tags, an HLR or LLR verified by Test names in `VERIFICATION_NOTE` the existing test file that appears to cover it. "Appears" is literal: the match was made by reading file names and searching for function names, and is confirmed only when the tag is added to the test (planned) |
| RS-06 | One requirement, one testable statement. Numbers have units and limits; "fast", "robust", "user-friendly" are not requirements |
| RS-07 | Say what, not how, unless the how is the requirement (a format, a published method such as a SORA table, a protocol) |
| RS-08 | State failure behaviour: what is refused, what issue code is added, what the caller sees |
| RS-09 | ALLOCATION names the item(s) from `03-system/system-architecture.md`. HLR and LLR name software items only |
| RS-10 | STATUS: `Active` when it is built and in force; `Proposed` when it is needed and not yet built (allowed without tests); `Deleted` when dropped |
| RS-11 | A requirement its parent does not ask for is marked `DERIVED: Yes` with the reason in COMMENT (which follows DERIVED in grammar order), and goes to the hazard assessment for a look |
| RS-12 | No requirement contradicts `docs/SPEC.md`, an ICD or another requirement. Where SPEC.md is the detailed contract, the HLR points at its section instead of copying the numbers |
| RS-13 | An LLR is written from the code as built and is precise enough to test and to code from. Where the code does less than an HLR asks, the gap is a problem report (`10-configuration/problem-reports.md`), not a softened LLR |
| RS-14 | A requirement that touches safety never ends in a permission: results are evidence (ADR-0005). A requirement that would make the product say go or no-go is refused at review |

## 3. Fields

| Field | Use |
|---|---|
| `UID` | The id |
| `STATUS` | Proposed, Active, Deleted |
| `TITLE` | Short name. Used for STK, SAF and SYS; optional below |
| `STATEMENT` | The requirement. "shall" for SYS and SAF; HLR and LLR in the present tense ("The core refuses...") |
| `RATIONALE` | Why, when it isn't obvious |
| `SOURCE` | Where an STK or SAF comes from |
| `VERIFICATION` | One or more methods |
| `VERIFICATION_NOTE` | The test file that appears to cover it (RS-05), or why it is not tested |
| `ALLOCATION` | Items: `core`, `api`, `web`, `native`, `seed`, `mcp`, `data`, `tools`, `installation`, `procedure` |
| `DERIVED` | Yes or No (RS-11) |
| `COMMENT` | Partial compliance, a linked problem report, history |
| `RELATIONS` | `- TYPE: Parent` / `  VALUE: <UID>` |

## 4. Format

StrictDoc `.sdoc` files: `[DOCUMENT]` header with TITLE, UID, VERSION, DATE
and `MARKUP: Markdown`; `[GRAMMAR]` with `IMPORT_FROM_FILE: @airbrief`;
`[TEXT]` for prose; `[[SECTION]]` and `[[/SECTION]]` for grouping. Multi-line
values between `>>>` and `<<<`. Files are UTF-8 with LF line endings.

The `@airbrief` alias must point at `02-standards/requirements.sgra` in a
StrictDoc configuration file. That file, the StrictDoc install (version to
pin, to confirm) and a first `strictdoc export` are planned for the
code-touching phase. **Until then the `.sdoc` files are hand-written to the
grammar and have not been machine-checked.**

## 5. Coding rules (pointers, not copies)

The repository already has its coding rules; this folder does not restate
them.

| Rule set | Where | Enforced by |
|---|---|---|
| Python conventions (3.11+, type hints, module docstrings, no stubs, units, coordinate order, error codes, core purity) | `docs/SPEC.md` section 1 | Review; partly ruff and mypy |
| Lint | `pyproject.toml` `[tool.ruff]`: line length 100, rules E, F, W, B (E501, B008 ignored) | `ruff check .` in CI (`.github/workflows/ci.yml`) |
| Types | `pyproject.toml` `[tool.mypy]`: `check_untyped_defs`, pydantic plugin; not strict | `mypy airbrief_core api seed` |
| Contribution rules (SPEC is the contract, known-answer test per analysis, evidence wording, accessibility) | `CONTRIBUTING.md` | Review |
| Frontend | `frontend/.eslintrc.json`, `frontend/tsconfig.json` | `npm run lint`, `npm run typecheck` |
| C++ kernel | `native/README.md`, `testing/cpp-native.md` | Compiler warnings; no written standard yet (planned) |

Gaps against a DO-278A code standard are listed in
`00-project-record/gap-analysis.md` (for example: type hints on all functions
are a written rule that no tool enforces).
