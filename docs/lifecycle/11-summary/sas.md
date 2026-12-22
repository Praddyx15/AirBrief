# Software accomplishment summary (draft)

AB-SAS, issue 1, 2026-11-21. A short and honest account of where the
lifecycle data stands. **No certification, approval, compliance or agreed
assurance level is claimed.** This draft describes the working tree on the
date above, not a released baseline.

## 1. System

AirBrief, package version 1.2.0: ground software for pre-flight airspace and
ground-risk briefing of unmanned aircraft operations
(`../03-system/conops.md`). It outputs evidence, not decisions.

Frame applied: DO-200B for the data, DO-278A for the software process,
ARP4754B and ARP4761A method at system and safety level, JARUS SORA 2.5 for
the ground-risk evidence. DO-178C does not apply.

## 2. Proposed levels

AL3 for the airspace, heights, ground-risk and data-pack parts of the core;
AL4 for the API, web application and tool server; AL5 for the other analyses;
DPAL 2 or 3 per data layer. All are proposals to be agreed with the
authority; the authority and the route are not yet chosen.

## 3. State

| Item | State |
|---|---|
| Plans | **Exists**, one combined file; not agreed, partly forward-looking |
| Requirements standard and grammar | **Exists**; not tool-checked |
| Design and code standards | **Partial**: pointers to existing rules; several rules unenforced (PR-012) |
| ConOps, stakeholder needs (14), system requirements (30) | **Exists**; needs not validated with stakeholders |
| System architecture, ICDs (5) | **Exists**, pointing to `docs/SPEC.md` |
| Data quality requirements | **Exists** as a proposal; currency not built (PR-001) |
| Hazard assessment (15 failure conditions), FMEA (16 rows), safety requirements (14) | **Exists**; not reviewed independently; no fault tree |
| High-level requirements (70) | **Exists**, written from SPEC and the feature notes |
| Low-level requirements (42) and low-level design | **Partial**: zones, heights and ground risk only, and not every function of those |
| High-level design | **Exists**: SPEC, ADRs, plus `06-design/hld.md` |
| Source code, executable | **Exists** (unchanged by this phase) |
| Verification cases | **Exists** as the test suites; **not traced**: requirements name test files as text |
| Verification results | **Open**: nothing was run in this phase; no results kept per baseline |
| Traceability | **Partial**: parent links in `.sdoc`, not machine-checked; no code or test tags; no matrix |
| Configuration management records | **Open**: no baseline, no configuration index, no bill of materials |
| Quality assurance and review records | **Open** |
| Problem reports | **Exists**: 13 open, found by reading, none reproduced or fixed |

## 4. Known limits that bear on safety

1. Out-of-date data is not detected (PR-001; failure condition FC-02).
2. The airspace data is open data without quality agreements; the result
   must be checked against the official source, and the product says so.
3. Two places take the less restrictive answer for an unknown input (PR-002,
   PR-003), pending confirmation that the inputs cannot occur.
4. The SORA table values in the code were not checked against the published
   text in this phase.

## 5. What remains

The code-touching phase in `../00-project-record/gap-analysis.md` section 2
(StrictDoc install, trace tags in tests and code, the trace check tool,
enforcement of the coding rules, the remaining LLR and LLD, verification
results, baselining), all awaiting the owner's decision.
