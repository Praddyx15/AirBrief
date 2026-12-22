# Concept of operations

AB-CONOPS, issue 1, 2026-11-21. Who uses AirBrief, for what, and where it
stops. Written from `README.md`, `docs/SPEC.md`, the feature notes and
ADR-0005; it adds no new behaviour.

## 1. What the system is

Ground software for pre-flight briefing of unmanned aircraft operations. From
a pin, a drawn area or an uploaded file it reports the airspace zones touched,
the height above ground actually flown, the people under the operation
(JARUS SORA 2.5 ground-risk evidence), daylight, wind, magnetic field, line of
sight, and planning figures for surveys, shows and eVTOL sites; it can audit a
flown track afterwards. Results go onto a one-page evidence brief.

It runs on the operator's own machine or a small server, works offline from
installed data packs, and needs no account. It is never on board, never in
the command loop, and never connected to an air traffic service.

**It produces evidence, not decisions** (ADR-0005, ADR-0010): no go or no-go,
no permission, no final GRC, ARC or SAIL, no waypoints or mission file.

## 2. Stakeholders

| Stakeholder | Interest |
|---|---|
| Remote pilot or operator | Know the restrictions, heights, people and visibility before flying |
| Recipient of the brief (client, insurer, authority) | Evidence that can be checked: sources, hashes, the rules used |
| Aviation authority | The official source stays the authority; the tool must not look like one |
| Host or administrator | Run it safely on a machine or network; keep data packs current |
| Integrator | Call it from other software (REST API, tool-protocol server, FlightMD link) |
| Data providers | Licence and attribution terms are kept (`DATA_LICENSES.md`) |
| People on the ground and other airspace users | Not put at risk by a briefing that is wrong, stale or incomplete |

## 3. Operating environment

- A workstation or server with Python 3.11+ and a browser; SQLite by default,
  PostgreSQL optional (ADR-0003). Deployment: `DEPLOYMENT.md`, `DOCKER.md`.
- Data packs under `data/datapacks/`: built on the machine by the pack builder
  (`seed/`) from public sources, or installed from a packaged file. Network
  access is needed only to build or fetch a pack and for the optional online
  basemap.
- An optional C++ kernel speeds up some computations (ADR-0007); the Python
  path is the reference.

## 4. Scenarios

1. **Brief from a pin or area.** The pilot places a pin or draws an area,
   picks the rule profile for the country, runs airspace, ground risk and the
   other checks, and exports the brief.
2. **Brief from a file.** A Shapefile, KML/KMZ, GeoJSON, GPX or CSV is
   uploaded, measured, and the checks run on selected features, or once per
   feature for up to 1,000 features.
3. **Own zones.** The operator adds zone files (ED-269, ED-318, a mapped
   dataset) with validity times and vertical limits; a planned time window
   selects the ones in force.
4. **Offline in the field.** A pack built beforehand serves terrain,
   population, zones and the basemap with no network.
5. **After the flight.** A track or a FlightMD report is audited against the
   ceiling, zones, a training area and a distance limit.
6. **Handing over.** The brief (JSON, HTML, a zip bundle with provenance
   hashes and an optional signature) goes to a third party, who can verify it
   (`airbrief_core/verify.py`).
7. **Automated client.** Another program asks the same questions through the
   REST API or the MCP server and gets the same evidence.

## 5. Limits of use (assumptions the safety work depends on)

- A1. The pilot remains responsible for checking the official airspace source
  of the State (for example the national digital map or AIP) before flight.
  Every airspace result says so.
- A2. Data packs come from open sources that are not authoritative
  aeronautical data and carry no data quality agreement
  (`data-quality-requirements.md`).
- A3. Temporary restrictions (NOTAM, short-notice closures) are not in any
  pack unless the operator adds them as zones.
- A4. The product is not used in flight and nothing on the aircraft acts on
  its output.
- A5. The synthetic demo pack is for demonstration only and is watermarked.

If A1 or A4 stops being true the hazard assessment must be redone.

## 6. Modes

Development (local clients only, open listing) and production (owner tokens,
no global listing); in-process jobs or a standalone worker; with or without a
data pack ("not assessed" results); with or without the native kernel. Detail:
`docs/SPEC.md` section 4, `RUNBOOK.md`, `docs/features/deployment-hardening.md`.
