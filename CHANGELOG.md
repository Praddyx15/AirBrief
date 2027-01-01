# Changelog

## Unreleased

- `GET /api/analyses/` no longer returns each analysis' `params`, `result` and `feature_indices`,
  and doesn't read them. An item has a short `summary` instead; the whole analysis comes from
  `GET /api/analyses/{id}/`, now with an `ETag`. **If your client reads results from the list**,
  send `full=true` with a `limit` of at most 10. While a job runs, the web app asks for the status
  of running analyses only and fetches a result once. Migrations `0005` and `0006` add the summary
  to stored analyses ([`RUNBOOK.md`](RUNBOOK.md) has the disk space SQLite needs for it).
- A FlightMD report that declares schema 1.10 or later is no longer taken for a 1.0 or 1.1 one.
- An MCP server, for AI assistants: `python -m airbrief_core.mcp_server` (the `mcp` extra) lists
  the analyses and data packs, measures a file, runs any analysis on a pin, an area or a file the
  user points at, audits a FlightMD report and builds the brief, with the API's validation, limits
  and choice of pack. Local and read-only. [`docs/MCP.md`](docs/MCP.md) has how to add it to an
  assistant.
- New Zealand's rules (`nz_part101`, from CATI 101-1 of December 2025): 400 ft, and a band needing
  permission on and within 4 km of every aerodrome's boundary. [`docs/rules/nz.md`](docs/rules/nz.md)
  says where each value comes from.
- Australia's rules (`au_part101`, CASR Part 101 and its Manual of Standards): 400 ft, and a
  no-fly zone 3 NM around the 42 controlled aerodromes the Designated Airspace Handbook instrument
  names. [`docs/rules/au.md`](docs/rules/au.md) says where each value comes from. A rule can now
  name its aerodromes (`idents`).
- The UK's rules (`uk_caa`): 120 m, and the zones of a UK pack (`--iso3 GBR`) are the NATS UAS
  restrictions of UK AIP ENR 5.1, fetched for the AIRAC cycle in force: Flight Restriction Zones
  of aerodromes, prisons and National Security Act sites, and the restricted, danger and
  prohibited areas. AirBrief reads AIXM 5.1 for this. NATS's terms keep such a pack from being
  passed on. [`docs/rules/uk.md`](docs/rules/uk.md) says where each value comes from.
- A Swiss or Luxembourg pack (`--iso3 CHE` or `LUX`) fetches its authority's own zone file at build
  time (FOCA's, open use with the source named; the DAC's, CC0), so it no longer needs a separate
  `--zones` step. Such a pack can still be exported.
- An Irish or Spanish pack (`--iso3 IRL` or `ESP`) fetches the IAA's current zone file, or ENAIRE's
  three ZGUAS files, the same way. Their terms don't allow passing them on, so `--export` refuses
  such a pack. When a country's files can't be read, `--refetch <pack> --layers zones --iso3 <country>`
  adds them later.
- Brazil's rules (`br_decea`, ICA 100-40 of 2026): 120 m, and the Flight Restriction Zone's height
  steps around airports and heliports, from the ground within 1.74 km to 300 ft at 3.57 km, and
  further in the approach and departure sectors off each runway end (the ground to 3.55 km, steps
  to 6.32 km). A rule can now have such sectors (`approach`). [`docs/rules/br.md`](docs/rules/br.md)
  says where each value comes from.
- A new pack knows which way a runway points even when OurAirports has no coordinates for its
  ends: from its heading, or its number and the magnetic declination there. Only approach sectors
  use such an estimate, 10° wider either side, and say so.
- A new pack takes its country's rules: the US, the EU members and Switzerland, the UK, New
  Zealand, Australia, Brazil and India. Elsewhere the build says there is no rule set yet, instead of quietly
  using India's.
- A build waits less when Overpass is down: the whole area is asked for once, with a wait that
  fits its size, and after one layer got no answer the next get a single quick try. A build
  stopped from the app leaves no half-written folder behind.
- When the public Overpass servers are down, `--overpass <URL>` (or `OVERPASS_URL`, which the API
  passes to the builds it starts) asks another one first: your own, or a paid one with its key in
  the path. Packs and logs name it by its host only.

## 1.2.0

- Build a data pack from the web app: Layers → *Build a data pack* (or `Ctrl K`) takes the map
  view or a drawn area, a name and a country, with presets for what each check needs, and shows
  each layer as it arrives. On in development; `ALLOW_PACK_BUILDS` turns it on for a server.
- Packs build when OpenStreetMap's servers are busy: a layer that times out is asked for again in
  four parts, and water and land cover come from the pack's own offline map when Overpass doesn't
  answer (`--refetch --from-basemap` does that on purpose).
- Ready-made packs: `python -m seed.datapack --install <zip or release URL>` installs a pack zip
  after checking its hash and every file; `--export` makes one, once every layer's licence is
  checked to allow passing it on, with the notices those licences ask for. Bengaluru, Zurich and
  San Francisco come attached to the release.
- `--skip` leaves layers out of a pack. [`docs/data-guide.md`](docs/data-guide.md) says which data
  each check needs and what it takes on disk.

## 1.1.0

- Place names on the offline map: towns, neighbourhoods, roads, rivers and parks, with their icons,
  in English where OpenStreetMap has an English name. The fonts and sprites come once from
  Protomaps into `data/datapacks/.basemap-assets/` (with every new basemap, or
  `python -m seed.datapack --label-assets`), and AirBrief's own API serves them, so they work
  with no internet too.

## 1.0.0

What changed since 0.1, grouped by what you notice.

### Airspace and zones
- Rules per country. Each rule set says whose rules it is; a data pack can name its rules, and
  every check, form and map ring in its area uses them. New: `eu_open` (the EU open category) and
  `faa_part107` (US Part 107). India's text (red zones, Digital Sky) only appears under India's rules.
- US data packs: FAA UAS Facility Map cells as zones (authorisation needed, the cell's ceiling as
  the most the FAA may authorise) and the FAA Digital Obstacle File in the obstacles.
- Zone files in the flight audit, read around the flown track, as in the airspace check.
- National zone files: bigger files through the pack builder (Spain's 14,163 zones), the date the
  publisher gives the file, whether its terms let the pack be passed on, and `--refetch --layers
  zones` for a new issue. Finland's file is read.

### Heights and maps
- A geoid grid in every pack (EGM2008), so plans and tracks above the ellipsoid convert exactly;
  the "approximated" note goes away where a grid exists.
- An offline basemap in the pack (Protomaps, OpenStreetMap), served by the API: the map works with
  no internet.
- Power lines as a context layer on the map.
- A lighter map: moving the mouse no longer re-renders it.

### Ground risk and the brief
- Land cover in the packs, and up to ten landing candidates in the contingency volume, scored by
  slope, land cover and population, each with its reasons. Candidates for the pilot to judge.
- A Containment and contingency section in the brief.
- Environment shows which terrain model set the height, and its wind presets come from the API.

### FlightMD
- A FlightMD report links back to the brief it was planned with (`/w/report?brief=<hash>`).
- AirBrief's design tokens are the copy FlightMD checks its own against.
- Running the two side by side: `docs/features/with-flightmd.md`.

### Under the hood
- Unit tests for the web helpers (Vitest), and one table of coordinate cases shared by the
  Python and TypeScript parsers.
- A per-feature run in the static demo.
- Every word the web app shows is in `frontend/messages/en/`, with typed keys; a missing key
  fails the type check. Still English only.

### Fixes
- `--refetch --layers zones` reads only from an http(s) address; a file path in someone else's
  pack is refused.
- The offline basemap is served only from inside its pack's folder.
- A pack whose zone-file details have the wrong types no longer breaks `/api/meta/`.
- A failed flight audit says every check that failed; it used to name only the height, so a
  flight that left its training area read "Stayed at or below 120 m above ground" under Fail.
- "An area needs at least 3 points" (it said "A area").
- A flight audit opened from FlightMD uses the rules of the data pack under the flight. Before the
  map reached the track it took India's, so a Zurich flight was audited under DGCA 2021.
- The "Above a band's free-flight ceiling" choice shows only under rules with bands around airports.
