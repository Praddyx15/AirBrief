# Functional hazard assessment

AB-FHA, issue 1, 2026-11-21. An assessment in the manner of SAE ARP4761A,
sized for this product: the system functions, how each can fail (loss,
erroneous or misleading, untimely), what that does, how severe it is, and the
assurance level proposed for the items that implement it. Clause references
to ARP4761A and ARP4754B are left out until the current editions are held (to
confirm). **Nothing here is agreed: severities and levels are proposals to be
agreed with the authority.**

Inputs: ConOps (`../03-system/conops.md`), system architecture, `docs/SPEC.md`
and the code as read on 2026-11-21. Outputs: the failure conditions below,
the safety requirements (`safety-requirements.sdoc`, SAF-001 to 014) and the
data-pipeline FMEA (`fmea.md`). Security is covered by `SECURITY.md` and the
feature notes on abuse limits and outbound requests; it is linked here only
where a failure condition can be caused on purpose.

## 1. The hazard

The product is ground software and controls nothing. Its hazard is
**a briefing that is wrong, stale or incomplete and is believed**, so that a
flight is made into restricted airspace, too close to terrain or obstacles,
or over more people than assumed. The harm chain always passes through a
person: the pilot who reads the result, and the duty to check the official
source (ConOps A1).

## 2. Severity classes and assurance levels

Effects are judged on the operation that follows the briefing: people and
property on the ground and other airspace users.

| Class | Meaning here | DO-278A AL (mapping to confirm) | DO-200B DPAL (to confirm) |
|---|---|---|---|
| Catastrophic | The briefing error alone could cause loss of life | AL1 | 1 |
| Hazardous | Large reduction in safety margins with no independent check left | AL2 | 1 |
| Major | Significant reduction in margins: a restriction or a population is missed, and only the pilot's independent check stands in the way | AL3 | 2 |
| Minor | Slight reduction: a figure is off, or a past exceedance is missed; another cue would normally reveal it | AL5 | 3 |
| No safety effect | The function is lost and the user knows it | AL6 | 3 |

AL4 is proposed below for items that carry results without computing them.

Assumptions (each one changes the result if it is false):

- A1. The pilot checks the official airspace source before flight, and the
  product says so on every airspace result.
- A2. The product is not used in flight and nothing acts on it automatically.
- A3. Operations briefed are those of small unmanned aircraft under national
  rules or a SORA-based authorisation; the authority reviews the operator's
  own risk assessment, not this product's output.
- A4. Data packs are open data without quality agreements
  (`../03-system/data-quality-requirements.md`).

Without A1 the misleading conditions below would rise to Hazardous.

## 3. Failure conditions

| Id | Function | Failure | Effect | Detection and mitigation as built | Class (proposed) | Safety req. |
|---|---|---|---|---|---|---|
| FC-01 | Airspace classification | Misleading: a prohibited or permission-required zone is not reported, or reported as free | Flight into restricted airspace | Most-restrictive rule; unknown treated as restricted; pack integrity; evidence notice; pilot's official check (A1) | Major | SAF-001, 002, 004, 009, 010, 013 |
| FC-02 | Airspace classification | Misleading: zone or aerodrome data is out of date and presented as current | As FC-01 | Pack creation date on the brief only. **No age warning** (PR-001) | Major | SAF-011 (not built) |
| FC-03 | Airspace classification | Misleading: an incomplete assessment (no pack, no aerodrome layer, geometry outside the pack) reads as complete | As FC-01 | `assessment_complete = false`, verdict no better than caution, notice in the web application | Major | SAF-003 |
| FC-04 | Airspace classification | Loss: no result | Briefing delayed; user knows | Coded error | No safety effect | |
| FC-05 | Heights and terrain | Misleading: height above ground wrong (wrong reference, terrain missing or coarse, surface model taken as bare ground, geoid ignored) | Flight above a ceiling or into terrain or obstacles | Issues for missing terrain, unknown take-off elevation, approximated vertical reference; terrain model labelled | Major | SAF-005, 009 |
| FC-06 | Ground risk | Misleading: population under the footprint understated, buffer too small, or class too low | Flight over more people than assessed; a risk assessment built on a wrong figure | Formula terms and table reference in the result; partial-coverage issues; beyond-table reported; authority reviews the operator's assessment (A3) | Major | SAF-006, 010 |
| FC-07 | Ground risk | Loss: no result (no population layer) | User knows | `datapack_missing` | No safety effect | |
| FC-08 | Line of sight | Misleading: an area reported visible is hidden, or a radio path reported clear is blocked | Loss of sight or link in flight; the aircraft's own lost-link behaviour applies | Method and limits stated; surface-model label | Minor | SAF-005 |
| FC-09 | Environment | Misleading: daylight, wind estimate or declination wrong | Flight in twilight or beyond a wind limit; visible to the pilot on site | Method stated; figures, not verdicts | Minor | |
| FC-10 | Flight audit | Misleading: an exceedance in a flown track is missed | A past breach goes unnoticed; a latent effect on training or compliance | One run rule for every limit; incomplete-airspace caution | Minor | SAF-002, 003 |
| FC-11 | Brief and exports | Misleading: the brief does not match the analyses, the data or the inputs it claims, or is changed afterwards | A recipient relies on evidence that is not what was computed | Hashes of parameters, result, input and pack; `datapack_changed`; optional signature; verifier | Minor | SAF-012, 013 |
| FC-12 | Any analysis on a synthetic pack | Misleading: invented data taken as real | As FC-01 and FC-06 | Watermark on results, exports and brief | Major | SAF-008 |
| FC-13 | Drone show checks | Misleading: a separation conflict or an audience distance shortfall is missed | Collision in a show or debris into an audience | Known-answer tests; fail on any conflict; native kernel equivalence | Major | SAF-014 |
| FC-14 | All outputs | The result is read as a permission or as the official map | Flight without the authorisation actually needed | No go or no-go output; verdict wording; disclaimers; "verify on the official map" bands never pass | Major | SAF-004, 007 |
| FC-15 | Survey, spraying, eVTOL figures | Misleading: planning figures wrong | Poor plan; battery margin is the nearest safety link and is checked on site | Worked examples as tests | Minor | |

## 4. Proposed levels per item

| Item | Carries | Proposed DO-278A level | Reason |
|---|---|---|---|
| `core`: zones, airspace, heights, ground risk, shows, readers of zone files, data pack reader and integrity | FC-01 to 03, 05, 06, 12, 13 | AL3 | Computes the evidence behind the Major conditions |
| `core`: environment, line of sight, survey, eVTOL, flight audit, brief | FC-08 to 11, 15 | AL5 | Minor conditions; shares a process with the above, so in practice developed to the same rules |
| `native` | Same functions as the core where used | AL3, or AL5 with the Python path as an independent check (to decide) | ADR-0007 |
| `api` | Carries parameters and results; stores analyses; resolves zone datasets | AL4 | Does not compute; corruption is caught by the hashes for briefs, but zone-dataset resolution is its own (to review) |
| `web` | Shows results, notices and watermark | AL4 | A notice not shown is FC-03 or FC-14 |
| `mcp` | Carries results to an automated client | AL4 | As `api` |
| `seed` (pack builder) and `data` | The data-processing chain | DO-200B DPAL 2 for aerodrome, zone, terrain, geoid and obstacle layers; DPAL 3 for the rest | `../03-system/data-quality-requirements.md` |

These are starting proposals for a discussion with the authority. If the
authority treats the product as a planning aid with no safety credit, every
level falls to AL5 or AL6; if it gives credit for the airspace result in
place of the official check (A1 removed), AL2 would be argued for the
airspace chain and open data would not be acceptable as its source.

## 5. Open safety items

1. FC-02 has no built mitigation (PR-001). It is the highest-priority item.
2. The authority and the regulatory route are not chosen; all levels wait on
   that.
3. No fault tree has been drawn; FC-01 (zone missed) is the one top event
   where a tree would help (planned).
4. The derived requirements flagged in the LLR documents have not been
   reviewed against this assessment (planned).
