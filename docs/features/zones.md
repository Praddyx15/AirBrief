# Zone engine v2: DGCA bands from the perimeter, your own zones, ED-269/ED-318, any-region packs

The airspace check used to measure aerodrome rings from the OurAirports reference point minus an
assumed radius, with invented rings around small airports and heliports, and user zones existed
only in the API. Zone engine v2:

- measures the DGCA 2021 bands from the **airport perimeter** (its mapped boundary, else its
  runways), so the bands hug the runways instead of drawing circles;
- applies them only to **operational** aerodromes, with a per-aerodrome switch;
- reads **your own zones** from any dataset (traced polygons, a KML of event areas) and from
  **ED-269 / ED-318** zone files, with validity periods, daily schedules and vertical limits,
  checked against a **planned window** and the planned height;
- exports zones as **ED-318** GeoJSON;
- builds a data pack for **any area** (`--bbox`), with the WorldPop file of its country.

Everything stays **evidence**: which band and zone apply, by how much a height is over a ceiling.
AirBrief never grants or requests permission and has no live NOTAM feed; red zones are not
published as open data, so every airspace result carries the notice *"Red zones are not published
as open data … verify on Digital Sky"*.

## Where to find it

- **Airspace** panel:
  - the amber **Red zones are not published as open data** notice with the **Verify on Digital
    Sky** link (always shown, also in the results);
  - *Zone rules* → **Rules** (DGCA 2021 / Conservative (illustrative) / Custom, which opens a JSON
    box pre-filled with the DGCA rules) and **Planned window** (date and local start/end; sent in
    UTC);
  - *Zones from layers* → one switch per dataset with polygons among this browser's own files
    (five, plus the chosen ones, then **Show all**); a chosen dataset shows **Columns of …**: *Zone kind*, *Otherwise* (the kind when the
    column is missing or unknown), *Ceiling (m AGL)*, *Layer*, *Valid from (UTC)*, *Valid to (UTC)*;
  - *Aerodrome status* → after a check, one **Operational: IDENT · name** switch per nearby
    aerodrome with bands.
- **Airspace results**: the notice, **Aerodrome bands** chips (band, zone, ceiling, height flown
  and margin), *Active* and *Validity* columns in the zones table, **Zones that do not apply**
  (outside the window or clear of the flight's heights), and the bands drawn on the map around the
  airport outline.
- **Exports**: *Zones (ED-318)* in an airspace analysis' export menu (not a per-feature run's: it
  has no zones layer) and in a dataset's export menu when the dataset has polygons. The dataset
  entry says that a polygon without a zone column is exported as red (prohibited).
- **Upload**: an ED-269 `.json` or ED-318 `.geojson` file is recognised and stored as polygons with
  flat zone properties (a `geozone_file` note says so).

## Rule profiles (`zone_profile`)

| Profile | What it is |
|---|---|
| `dgca_2021` (default) | DGCA bands measured from the perimeter of an operational airport (below) |
| `eu_open` | The EU open category (Regulation (EU) 2019/947): no rings around airports, green up to 120 m and authorisation above (UAS.OPEN.010); the zones are the Member State's own, from the pack's national zone file, plus your layers |
| `faa_part107` | US, 14 CFR Part 107: no rings around airports, green up to 121.92 m (400 ft, 107.51(b)) and yellow above; controlled airspace is the pack's FAA UAS Facility Map, where every cell needs ATC authorisation (107.41) up to the cell's ceiling and beyond ([below](#us-packs-faa-uas-facility-map-and-digital-obstacle-file), [`docs/rules/faa.md`](../rules/faa.md)) |
| `conservative_illustrative` | The rules used before profiles: 0–8 km permission and 8–12 km up to 60 m for large and medium airports, 0–3 km for small airports, 0–1 km for heliports, measured from the reference point minus 2 / 1 / 0.5 / 0.1 km |
| `nz_part101` | New Zealand, Part 101 and CATI 101-1 (Dec 2025): green up to 121.92 m (400 ft) and yellow above; a yellow band, permission needed, on and within 4 km of the boundary of every airport, heliport and seaplane base in the pack ([`docs/rules/nz.md`](../rules/nz.md)) |
| `au_part101` | Australia, CASR Part 101 and the Part 101 MOS: green up to 121.92 m (400 ft) and yellow above; a red no-fly band 0–3 NM from the outline of the 42 controlled aerodromes of the Designated Airspace Handbook instrument (`idents`) ([`docs/rules/au.md`](../rules/au.md)) |
| `uk_caa` | UK open category and the CAA Drone Code: green up to 120 m and yellow above; no rings around airports: the Flight Restriction Zones (aerodromes, prisons, National Security Act sites) and the restricted, danger and prohibited areas are the pack's NATS dataset ([below](#uk-packs-nats-uas-restrictions), [`docs/rules/uk.md`](../rules/uk.md)) |
| `br_decea` | Brazil, ICA 100-40 (2026): green up to 120 m and yellow above; around every airport and heliport the FRZ height steps, from the ground within 1.74 km and above 100, 200 and 300 ft out to 3.57 km, measured from the outline; in the sectors off each runway end, 20° either side of the centreline, from the ground to 3.55 km and steps out to 6.32 km ([`docs/rules/br.md`](../rules/br.md)) |
| `custom` | The analysis' own `zone_rules` (sending `zone_rules` alone makes the profile `custom`; the brief flags custom rules) |

**The default follows the pack.** A pack can name its rules (`rule_profile` in its manifest,
`python -m seed.datapack --seal <pack> --rule-profile eu_open`); a run without `zone_profile` gets
the rules of the pack chosen for its area, else `dgca_2021`, and the profile is stored with the
run. A new `--bbox` pack names its country's rules (`country_profile`): `faa_part107` for the US,
`eu_open` for the EU members and Switzerland, `uk_caa` for the UK, `nz_part101` for New Zealand,
`au_part101` for Australia, `br_decea` for Brazil, `dgca_2021` for India;
elsewhere it names none, says so, and the checks there fall back to `dgca_2021` until it is sealed
with `--rule-profile`. The web app preselects the same rules in the airspace, flight-audit and eVTOL forms (the pack
covering the map view) until the user picks others, and the map's rings follow.

**Country text.** Each rule set says whose rules it is (`jurisdiction`: `IN` for the DGCA and
conservative rules, `EU` for `eu_open`, `US` for `faa_part107`, `GB` for `uk_caa`, `NZ` for `nz_part101`, `AU` for `au_part101`, `BR` for `br_decea`). Under India's rules the airspace
results carry the red-zones banner, Digital Sky in the disclaimer and "check it on DGCA Digital
Sky" when an area could not be assessed; under US rules they say that only the facility map and
your layers were checked (not TFRs, prohibited or restricted areas or national security UAS flight
restrictions) and point to the FAA UAS Facility Maps and B4UFLY; under any other rules they point
to the national authority's official map instead, and the web app hides the red-zones banner, the Digital Sky link and the eVTOL choice
about the DGCA 0–5 km band. A Zurich pack (`--iso3 CHE`, which brings the FOCA zones and `eu_open`)
shows the FOCA zones and no DGCA text.

**Source of the DGCA 2021 bands**: the Drone Rules, 2021 (G.S.R. 589(E), 25 August 2021) and the
drone airspace map the Ministry of Civil Aviation published under them on 24 September 2021 (PIB
press release "Ministry of Civil Aviation releases India's airspace map for drone operations"). Each
value, its source and the review of 2026-11-09 are in [`docs/rules/dgca.md`](../rules/dgca.md). It
defines, from the **perimeter of an operational airport**:

| Band | Zone | AirBrief |
|---|---|---|
| 0–5 km | not defined by the published text (red or yellow depends on the airport) | `verify_official_map`: yellow, **permission required**, labelled *verify on Digital Sky*; never `pass` |
| 5–8 km | yellow from the ground | yellow, permission required |
| 8–12 km | green up to 60 m (200 ft), yellow above | green with a 60 m ceiling; flown above it, yellow (permission), with the margin |
| elsewhere | green up to 120 m (400 ft), yellow above | default zone green, 120 m; above it yellow (permission), except inside a band or a user, dataset or pack zone with a ceiling of its own, where that ceiling decides (a green zone without one is yellow above 120 m too) |

What is **assumed, not published**: the perimeter (OpenStreetMap boundary, else runways, else an
assumed radius), which airports are *operational* (below), and that heliports and closed fields
have no band. Results stored before profiles have no `zone_profile`: they ran with the conservative
rules, and the brief and the form read them that way; new analyses always store their profile.
The flight audit and eVTOL siting and corridor take the same `zone_profile`
([`zones-followups.md`](zones-followups.md)).

## Aerodrome outline (`distance_from`)

With `ZoneRules.distance_from = "perimeter"` (DGCA) each band is measured, in a local
azimuthal-equidistant frame centred on the aerodrome, from:

1. `perimeter`: its boundary polygon (pack layer `aerodrome_perimeters`, from OSM
   `aeroway=aerodrome`, matched by `icao`/`iata` tag or by containing the reference point);
2. `runway_hull`: the convex hull of its runway ends buffered by half the widest runway (pack
   layer `runways` from OurAirports `runways.csv`, without the `estimated` ones; 45 m wide when
   unknown), with the note `perimeter_from_runways`;
3. `reference_point`: the reference point minus `assumed_radius_km`, with the warning
   `perimeter_approximated` (the band may be out by up to half the airport's length).

Band polygons are `outline.buffer(outer) − outline.buffer(inner)` (32 segments per quarter circle),
so a long two-runway airport gets stadium-shaped bands. A point is in a band when
`inner_km ≤ distance < outer_km`; inside the outline the distance is 0. Hits report `distance_km`
(geometry to outline) and `distance_from`.

**Approach sectors.** A rule can have more bands off the runway ends
(`AerodromeZoneRule.approach`: `half_angle_deg`, `vertex_inset_m`, `rings`), as Brazil's does. A
sector is the wedge `half_angle_deg` either side of a runway's extended centreline, opened from a
point `vertex_inset_m` inside the runway end; every runway of the pack's `runways` layer gets one
off each end. Its rings are measured from the nearest runway end (`distance_from: runway_end`,
`distance_km` the geometry's distance to it) and drawn as that ring cut to the wedges (map ids
`<ident>-approach-<n>`). Where a sector and the rings around the outline overlap, the more
restrictive state counts, as for any two zones.

The pack builder writes a runway whose ends OurAirports doesn't give, but whose number or heading
and length it does, as a line through the reference point along that heading, marked
`estimated` in `runways.geojson`. An estimated runway never makes the outline (`runway_hull` needs
real ends); its sectors are 10° wider either side (`ESTIMATED_RUNWAY_MARGIN_DEG`) and their label
says the direction is estimated. An aerodrome with no runway in the pack gets the sector's rings in
every direction, measured from its outline, and the label says so. A pack built before this has no
estimates: build it again to get them.

**Operational**: the rule's types apply unless `aerodrome_operational` says otherwise per ident.
DGCA 2021 treats large and medium airports as operational, and small airports only with
OurAirports `scheduled_service = yes` (unknown counts as operational). `NearestAerodrome` reports
`operational` and `scheduled_service`; aerodromes switched off get the warning
`aerodrome_not_operational`.

## Zones from datasets, time windows and vertical limits

`zone_dataset_ids` (at most 10) name datasets whose polygons become zones; `zone_mappings` maps a
dataset id to its columns (`zone_field`, `default_zone` (red), `ceiling_field`,
`valid_from_field`, `valid_to_field`, `layer`). Without a mapping: kind from `zone`, `colour`,
`color` or `restriction` (`red`/`yellow`/`amber`/`green` or an ED code), ceiling from
`ceiling_agl_m`, `ceiling_m` or `ceiling`, validity from `valid_from`/`valid_to` (ISO 8601, UTC
when no offset), and the flat properties an imported zone file stores (`lower_limit_m`,
`upper_limit_m`, `vertical_reference`, `schedule`, `restriction`, `authority`, `reason`).

The airspace check and the flight audit both take them. The API reads the datasets when the
analysis is created (possession of an id is read access, as for any dataset): only polygons whose
bounding box comes within ~1 km of the checked geometry (for a flight audit, of the flown track
and its training area, or the footprint buffer if that is wider), at
most **5,000** zones in all (`422 too_many_zones`), stored in the analysis as `dataset_zones`
(whatever a request sends there is replaced). The request's own `user_zones` stay capped at 200.
The zone engine looks zones up through an STRtree, so 5,000 zones over a 176,000-cell grid run in
about 11 s.

**Planned window** (`planned_start_utc`, `planned_end_utc`, both or neither, at most 31 days):
a zone applies when one of its active intervals overlaps the window. Intervals are half-open:
`[valid_from, valid_to)` cut to the daily `schedule` periods (`HH:MM` UTC, an end before the start
runs past midnight, `ANY` is every day). A zone that ends as the window starts, or starts as it
ends, does not apply. Zones that do not apply are listed in `inactive_zones` with `active: false`
and an `inactive_reason`, and are not drawn on the map. Without a window every zone counts, with
the note `zone_window_not_checked` when some have validity limits.

**Vertical band**: the flight may be anywhere from the ground to the planned height, so a zone
applies where `lower ≤ planned AGL` and `upper ≥ 0` (heights above the ground at the point).
`AMSL` limits become heights above ground with the pack DEM at the point; `WGS84` (ellipsoid)
limits likewise, against the DEM ground plus the geoid height `N` of the pack's `geoid` grid at
the point ([`offline.md`](offline.md)). A pack without a grid widens the band by the EGM96 geoid
range instead (lower −85.4 m, upper +106.2 m; note `vertical_reference_approximated`). Unknown
ground or height: the zone applies. A zone the
flight cannot reach is listed as not applying ("Above the planned height: the zone starts at …").

## ED-269 / ED-318 (`airbrief_core/io/geozones.py`)

The ED-318 text is sold by EUROCAE, so the readers follow what authorities publish. **Checked
against**: the Swiss FOCA INTERLIS model `UASGeographicalZone_V1` (ED-269: `uomDimensions`,
`lowerLimit`/`lowerVerticalReference`, `upperLimit`/`upperVerticalReference`,
`horizontalProjection`, `applicability` with `permanent`/`startDateTime`/`endDateTime`/`schedule`
of `day`/`startTime`/`endTime`, `zoneAuthority`) and ENAIRE's exchange specification
S431-24-INS-001-1.1 for ED-318 (`type` codes USPACE, PROHIBITED, REQ_AUTHORIZATION, CONDITIONAL,
NO_RESTRICTION; `variant`; `reason` codes; `lower`/`upper` with `lowerReference`/`upperReference`
AGL, AMSL or WGS84 and `uom` M or FT; RFC 3339 times; `startEvent`/`endEvent`). **Assumed, not
verified**: an ED-269 circle is `{"type": "Circle", "center": [lon, lat], "radius": r}`, an ED-318
circle a Point with `"extent": {"subType": "Circle", "radius": r}`, ED-318 limits sit in
`geometry.layer` (or in the properties), and a radius uses the volume's unit. Test with your
authority's real files before relying on them.

| Restriction | Zone |
|---|---|
| PROHIBITED | red |
| REQ_AUTHORISATION / REQ_AUTHORIZATION | yellow, permission |
| CONDITIONAL | yellow, note "Conditional: …" |
| USPACE / U-SPACE | yellow, note "U-space airspace" |
| NO_RESTRICTION | green |

Circles become 64-sided polygons built in a local frame (area within 0.2 % of πr²), with any
radius up to 500 km; feet become metres (× 0.3048, 2 decimals); a vertical limit of `99999` or
`UNL` is unlimited; a lower limit of 0 AGL is "from the ground". Schedule times are kept in UTC:
a time with an offset moves to the day before or after when it crosses midnight (Monday
00:00+02:00 is Sunday 22:00 UTC). A zone with several volumes or applicability periods becomes one zone each ("name (1/4)").
A schedule driven by sunrise/sunset events is read as all day (noted). A lower limit in another
reference than the upper one cannot be converted without terrain, so it becomes "from the
ground" (a wider band, never a narrower one).

**Hostile input**: at most 5,000 zones per file, counted after the split into volumes ×
applicability periods and checked before any zone is built; 100 volumes and 10 periods per zone, 20
schedule entries, 1,000,000 vertices in all (each applicability period counts its own copy of
the volumes), 32 levels of nesting (checked iteratively before
parsing), circle radius up to 500 km, WGS84 coordinates only; any malformed zone is refused with
`invalid_params` and its index (`invalid_zone_file` on upload; past 5,000 parts the index is the
zone that crossed it and `details.limit` is 5,000).

**Real national files** (checked 2026-10-30, 2026-11-09 and 2026-11-13; `pytest --run-network -k "swiss or national"`
downloads the public ones and puts each through the whole upload pipeline):

| Publisher | Format and layout | Size | Result |
|---|---|---|---|
| FOCA, Switzerland (`data.geo.admin.ch/ch.bazl.einschraenkungen-drohnen`), open use with the source named | ED-269 1.0: `{title, description, features}`, limits as `upperLimit`/`uomDimensions` | 17 MB, 1,256 zones | Read. One zone (Geneva's police sites) has 63 volumes, hence the per-zone cap of 100; five self-crossing rings are repaired and flagged |
| IAA, Ireland (`iaa.ie`, UAS geographic zones), no licence stated, "reference only" | ED-318: FeatureCollection with `datasetMetadata`, limits in `geometry.layer` in `ft`, `reason` as one string | 7 MB, 83 zones | Read as 90 parts (seven zones have applicability periods) |
| ENAIRE, Spain (`aip.enaire.es`, ZGUAS), all rights reserved, credit required | ED-318 as exported from ArcGIS: the zone in `properties.UASZone`, limits in `properties.verticalLayer` with `UOM`, `reasons`, HTML in `message`, empty strings for missing values | Aero 12 MB / 1,672 zones; Urbano 4 zones; Infra 98 MB / 14,163 zones | Aero and Urbano read. Infra (`ZGUAS_Infra.zip`, 18 MB zipped) is over the upload limits (50 MB, 5,000 zones, 1,000,000 vertices) and reads through the pack builder's limits, with about 700 MB of memory. One of its zones has an empty schedule entry, read as no schedule |
| DAC, Luxembourg (`drones.geoportail.lu/zones`), CC0 | ED-269 with a UTF-8 byte order mark | 80 kB, 43 zones | Read |
| Traficom, Finland (`eservices.traficom.fi/Ilmatilasovellus/api/uas-reservations/json`), no terms stated | ED-269: `{title, description, features}`, the issue date in the title ("Finnish UASZoneVersion 2026-11-13") | 1.7 MB, 739 zones (2026-11-13) | Read; `published` comes from the title |
| DFS, Germany (`dipul.bund.de`, samples for testing only; the full data is for manufacturers) | ED-318 in a service reply `{uasZones, genericReply}`; ED-269 as bare JSON lists, one per category | 7 MB, 975 zones; 27 files | Read |

Searched on 2026-11-13 without a file AirBrief may use: the Netherlands (the PDOK service was
withdrawn on 30 June 2026; the copy left elsewhere has no licence and GoDrone's terms forbid
downloading), Belgium and Poland (maps only, no file), Austria and Denmark (files for personal use
only), Czechia (DroneMap: an account, and use limited to your own pre-flight preparation) and
Norway (no file found). Their zones can still be uploaded by someone entitled to the data.

None of them use the same layout, so the reader takes each as it comes: an ED-318 service reply
or a bare ED-269 list is unwrapped, ENAIRE's nested zone is lifted, limits are taken from
`geometry.layer`, `properties.verticalLayer` or flat properties (`uom`, `UOM` or
`uomDimensions`), `reason` or `reasons`, HTML is stripped from messages, and a schedule that only
says "every day, all day" is dropped. ED-318 files spell the code `REQ_AUTHORIZATION`, ED-269 files
`REQ_AUTHORISATION`; both read the same. The Spanish text looked garbled in one report: it is
not, the accents are JSON `\u` escapes. Heights in ENAIRE's messages are sometimes measured from
the aerodrome's reference point while the data says AGL; AirBrief follows the data and shows the
message beside it.

**What counts as a zone file**: a JSON document whose features carry an ED restriction and an
`identifier`, or a geometry with `layer` or `extent` (ED-318), or an ED-269 `features` list. A
plain GeoJSON with a property that merely says "Prohibited" stays plain GeoJSON, and so does
AirBrief's own GeoJSON export of imported zones: its flat properties (`zone`, `lower_limit_m`,
`schedule`, …) are read back as they are when the dataset is used for zones.

**Export** (`to_ed318`): one Feature per zone with `identifier` (`AA00001`…), `name`, `type`
(the restriction, in ED-318's spelling: `REQ_AUTHORIZATION`, `USPACE`), `variant: COMMON`, `message`, `reason`, `zoneAuthority`,
`limitedApplicability`, and `geometry.layer` in metres. What ED-318 cannot say exactly (the zone
kind and ceiling, the restriction as given, the full name, note, authority and reason) is also
kept in `extendedProperties.airbrief`, so `parse_ed318(to_ed318(zones)) == zones`. The airspace
export turns a band that changes zone at its ceiling into two volumes ("VOBL 8–12 km up to 60 m"
and "… above 60 m"). An analysis export also has a top-level `airbrief` member with the evidence
notice, the synthetic-data watermark (when the analysis read the synthetic pack) and the analysis
id; ED-318 readers ignore it. A dataset export is the user's own polygons and has none; it reads
them as **Zones from layers** does, so a polygon without a zone column is exported as red
(`PROHIBITED`), and a dataset without polygons is refused with `422 no_zone_polygons`.

## Outputs

- `ZoneHit` adds `active`, `valid_from`, `valid_to`, `agl_margin_m` (ceiling, or an AGL zone's
  lower limit, minus the planned height above ground), `basis` (`rule` / `verify_official_map`),
  `distance_from`, `inactive_reason`.
- `AirspaceResult` adds `zone_profile`, `band_evidence` (per band reached and "elsewhere": the
  samples in it — route profile samples, else an area's grid cells, else vertices — the highest
  planned height above ground and its margin), `inactive_zones` and `assessment_banner`.
- The summary adds a sentence for a 0–5 km band ("… within 5 km of the perimeter of VOBL, which
  the published rule does not define: verify on Digital Sky.") and for a band flown above its
  ceiling ("In the 8–12 km band of VOBL the flight reaches 75 m above ground, 15 m above its 60 m
  green ceiling: yellow zone above it, permission required.").
- The route profile's free-flight limit keeps the band's ceiling where the flight is above it, so
  the stretches above the ceiling are found.
- The brief shows the rules and the bands, and its `non_default_parameters` cross-check names
  zones from datasets (`zone_dataset_ids`, airspace and flight audit), aerodromes marked not operational
  (`aerodrome_operational`) and a planned window that may leave time-limited zones out.

## API

- `POST /api/analyses/` (airspace): `zone_profile`, `planned_start_utc`, `planned_end_utc`,
  `aerodrome_operational`, `zone_dataset_ids`, `zone_mappings` (plus `zone_rules`, `user_zones`).
  Errors: `404 not_found` and `409 dataset_not_ready` for a zone dataset, `422 invalid_params`
  (a dataset without polygons, a bad mapping or window), `422 too_many_zones`.
- `POST /api/analyses/` (flight audit): `zone_dataset_ids` and `zone_mappings` as above; the web
  app's flight-audit form has the same "Zones from layers" section as the airspace panel.
- `GET /api/analyses/{id}/export/?format=ed318` (airspace and flight audit) and
  `GET /api/files/{id}/export/?format=ed318` (the dataset's polygons; `422 no_zone_polygons`
  when it has none).
- `GET /api/meta/` adds `zone_profiles` (each rule set with its `reference`) and
  `default_zone_profile`.
- `GET /api/context/?…&profile=dgca_2021|conservative_illustrative|eu_open|faa_part107|nz_part101|au_part101|uk_caa|br_decea` draws the context rings
  with a rule set (default: the pack's `rule_profile`, else DGCA 2021, as the analyses); the web app
  passes the Rules of the open airspace, flight-audit or eVTOL panel.
- Proto (`contracts/proto/uaop/airspace/v1/airspace.proto`): additive fields only (ZoneHit 13–19,
  NearestAerodrome 9–10, AirspaceAssessment 34–37, new message BandEvidence).

## Data packs: perimeters, runways and any region

New layers, hashed and sealed like the others: `aerodrome_perimeters.geojson` (polygons with
`ident`, `match`) and `runways.geojson` (lines with `airport_ident`, `width_m`, `length_m`,
`surface`). `aerodromes.csv` gains the `scheduled_service` column. The synthetic demo pack has an
elongated VOBL boundary (4.8 × 2.6 km, two north–south runways), boundaries for VOBG and VOYK and
only a runway for VOJK (the hull fallback).

Build a pack for any area of at most 2° × 2°:

    python -m seed.datapack --bbox 85.1,27.5,85.6,27.9 --name kathmandu --iso3 NPL [--lite] [--dest DIR]

`--name` is required; `--iso3` (ISO 3166-1 alpha-3) picks the WorldPop file
`https://data.worldpop.org/GIS/Population/Global_2000_2020_1km_UNadj/2020/{ISO3}/{iso3}_ppp_2020_1km_Aggregated_UNadj.tif`
(the pattern was checked for IND and NPL); without it the pack has no population layer (ground
risk then needs another pack). A larger bbox is refused with a message: Overpass time limits and
DEM size make it slow and fragile, so split it into several packs. Aerodrome boundaries are
queried over the bbox plus the aerodrome margin (0.3°). `--region bengaluru` stays a named preset.
For DEPLOYMENT/RUNBOOK: after building or editing a pack, `python -m seed.datapack --seal <pack>`
records the new hashes; an existing pack without the new layers still works, with every DGCA
band measured from the reference point (`perimeter_approximated`) until it is rebuilt.

A national zone file can go into a pack's `zones` layer, so every airspace check and flight
audit in that area uses it without an upload:

    python -m seed.datapack --seal data/datapacks/zurich \
      --zones https://data.geo.admin.ch/ch.bazl.einschraenkungen-drohnen/einschraenkungen-drohnen/einschraenkungen-drohnen_4326.json \
      --zones-credit "Federal Office of Civil Aviation FOCA, open use with source"

The file (ED-269 JSON, ED-318 GeoJSON, or a zip with one of them; a path or a URL) is read with
the same adapters as an upload, but with the limits for a publisher's file
(`TRUSTED_ZONE_LIMITS`: 50,000 zones, 1,000 volumes per zone, 10,000,000 vertices, against an
upload's 5,000, 100 and 1,000,000); crossed rings are repaired, and only the zones that
reach into the pack's bbox are kept (20 of FOCA's 1,360 for Zurich). It replaces the layer, and
the manifest records the format, the URL or file name, the number of zones in the file, the date
and the credit, which also goes into the pack's attribution. `--zones` works on a new `--bbox` or
`--region` build too. ENAIRE's infrastructure file (98 MB, 14,163 zones) fits these limits; the
same file as an upload is still refused.

The layer also records what the file says about itself (`geozone_metadata`): `published`, the
date the file gives (`YYYY-MM-DD`), with `published_from` saying where it was read
(`datasetMetadata.issued` or `validFrom`, at the top or in the first feature's properties; the
service reply's `requestProcessedTimeStamp`, i.e. when DFS produced it; a date in the document's
`name` or `title`; last, a date in the file name), and the `provider`. A file that gives no date
gets none; the import date is `imported_utc` either way. The brief's provenance shows the date
next to the zones layer's credit, and Settings shows the file, its date and its terms under the
pack.

`--zones-redistributable` records that the publisher's terms let the pack, zones included, be
passed on (`redistributable: true`); without it the layer says `false`, the safe reading. The
rule per publisher, from the table below: FOCA (open use with the source named) and DAC
Luxembourg (CC0) may be passed on; IAA (no licence, "reference only"), ENAIRE (all rights
reserved) and the DFS samples (for testing only) may not.

`python -m seed.datapack --refetch <pack> --layers zones` reads the zone file again from the URL
it was imported from, with the same credit and terms, and seals the pack: the way to pick up a
publisher's new issue. A layer imported from a local file has no URL to go back to, so the
command refuses and says to import it again with `--seal <pack> --zones <file>`.

## US packs: FAA UAS Facility Map and Digital Obstacle File

A `--bbox` pack in the US (`--iso3 USA`, or a territory: PRI, GUM, VIR, ASM, MNP) takes the FAA's
own data and rules:

    python -m seed.datapack --bbox=-122.5,37.35,-122.0,37.7 --name bay-area --iso3 USA

(West of Greenwich the bbox starts with a minus, so it needs the `--bbox=` form.)

- **Zones: the FAA UAS Facility Map.** Every grid cell (30 × 30 arc-seconds, about 0.9 × 0.7 km
  at 37° N) meeting the bbox, from the layer the FAA's UAS Data Delivery System publishes, becomes
  one pack zone: yellow, `restriction: REQ_AUTHORIZATION`, its `ceiling_agl_m` the cell's
  `CEILING` (0 to 400 ft in steps of 50, × 0.3048). The cells are controlled airspace (class B, C,
  D or the surface area of E), where 14 CFR 107.41 needs prior ATC authorisation at **any**
  height, and the FAA says the maps "DO NOT authorize operations in these areas at the depicted
  altitudes": the ceiling is the most the FAA may authorise there without further coordination.
  So an authorisation zone with a ceiling needs permission from the ground, and the ceiling is the
  reference the flight is measured against: flown at 60 m in a 50 ft cell, the hit is yellow,
  permission required, `agl_margin_m` −44.76 m. A 0 ft cell has ceiling 0: any height needs
  further FAA coordination. The note names the airspace class, the airports and the map's
  effective date; the cell also keeps `ceiling_ft`, `airports`, `airspace_class`,
  `map_effective` and `faa_globalid`. Exported as ED-318, a cell is `REQ_AUTHORIZATION`.
- **Obstacles: the Digital Obstacle File.** The FAA's Daily DOF (one 20 MB zip for the whole US,
  downloaded at most once a day into `<dest>/.cache`) adds its obstacles in the bbox to the
  OpenStreetMap ones, with the published height above ground (`height_source: published`), the
  top above sea level (`amsl_m`), the file's id as the name (`DOF 06-039407`) and whether the FAA
  verified it (`verified`; unverified ones are kept, marked). Both sources stay: an obstacle in
  both is listed twice rather than dropped.
- **Rules:** the manifest records `rule_profile: faa_part107`, so runs in the area default to it
  (`--rule-profile` still overrides).
- **If the FAA does not answer**, the build reports `[zones] FAILED` or `[dof] FAILED` and exits
  with 1. A pack without the facility map has **no** zones layer, never an empty one, which would
  read as "no controlled airspace here"; its airspace runs note `layer_missing_zones`. Fetch the
  layers later with `python -m seed.datapack --refetch <pack> --layers zones,dof`. `--refetch`
  of the OpenStreetMap `obstacles` keeps the DOF ones.

Not checked under US rules, and said so in every result: temporary flight restrictions,
prohibited and restricted areas, national security UAS flight restrictions (14 CFR 99.7) and
controlled airspace without a facility map. Sources, terms and the value-by-value reading are in
[`docs/rules/faa.md`](../rules/faa.md) and `DATA_LICENSES.md`.

## Packs that fetch their country's zone files

Where an authority publishes all its UAS zones as files, a `--bbox` pack of that country reads
them into its zones layer at build time (`NATIONAL_ZONE_FILES` in `airbrief_core/data/sources.py`):

| `--iso3` | Files | Terms | Passed on |
|---|---|---|---|
| `CHE` | FOCA, geographical UAS zones of Switzerland (ED-269) | Open use, the source named | yes |
| `LUX` | Direction de l'Aviation Civile, UAS geographical zones (ED-269) | CC0 | yes |
| `IRL` | Irish Aviation Authority, UAS geographical zones (ED-318); each issue has its own file name, so the build takes the one the IAA's page links | No licence stated, "reference only" | no |
| `ESP` | ENAIRE's three ZGUAS files: aeronautical, urban and infrastructure (ED-318); the last is 98 MB and takes about 700 MB of memory to read | All rights reserved, credit required | no |

The layer keeps each publisher's credit and date, the files' URLs and the country (`national`),
so `--refetch <pack> --layers zones` reads the country's files again (the IAA's current issue
included). It says `redistributable: true` only when every file's terms allow it: `--export`
refuses an Irish or Spanish pack, which whoever needs it builds. With the rules of the country
(`eu_open` for all four), such a pack needs no other step. If a file can't be read, the pack has
no zones layer, and the build prints the command to add it later:
`--refetch <pack> --layers zones --iso3 <country>`.

## UK packs: NATS UAS restrictions

A `--bbox` pack in the UK (`--iso3 GBR`) takes its zones from NATS:

    python -m seed.datapack --bbox=-0.6,51.4,-0.3,51.55 --name heathrow --iso3 GBR

- **Zones: UK AIP ENR 5.1.** NATS publishes every permanent restriction that applies to unmanned
  aircraft as one AIXM 5.1 file per AIRAC cycle. The build looks up the file of the cycle in force
  on the NATS datasets page, reads it (`airbrief_core/io/aixm.py`: arcs and circles densified
  every 2°, coast-following edges from the dataset's own coastline, heights in feet) and keeps the
  zones reaching into the pack. Flight Restriction Zones and Runway Protection Zones, of
  aerodromes, prisons and National Security Act sites, and the other restricted areas are yellow,
  permission needed (`REQ_AUTHORISATION`) up to their upper limit; prohibited areas are red;
  danger areas are yellow with a note to check whether they are active. Each zone's note keeps
  the dataset's remark (who gives permission) and, for a danger area, its activation times. A
  flight level is read as 100 ft per level above mean sea level, and the note says so.
  `published` is the cycle's date.
- **Rules:** the manifest records `rule_profile: uk_caa`.
- **Not passed on:** NATS's terms forbid redistributing the dataset in its original form, so the
  layer says `redistributable: false` and `--export` refuses the pack; whoever needs it builds it.
- **A new cycle:** `python -m seed.datapack --refetch <pack> --layers zones` looks up the file in
  force now (each cycle has its own name) and seals the pack. If NATS can't be reached, the build
  reports `[zones] FAILED` and the pack has no zones layer, never an empty one.

Not checked under UK rules: temporary restrictions (NOTAM, AIP Supplements) and the distances from
people and built-up areas. Sources, terms and the value-by-value reading are in
[`docs/rules/uk.md`](../rules/uk.md).

## Limits and caveats

- The DGCA rule's "perimeter" is not defined in the notification; OSM boundaries can be missing,
  partial or include land outside the airside area. Military airfields are often unmapped.
- "Operational" is a proxy; set each aerodrome that matters by hand and check Digital Sky.
- 0–5 km is never given a colour: it is "verify" and always needs permission.
- Packs built before the `geoid` layer widen ellipsoid limits by the whole geoid range
  (`python -m seed.datapack --seal <pack> --geoid` adds the grid).
- Schedule times with an offset are moved to UTC without shifting their weekday.
- Imported zone files keep their own licences; AirBrief bundles none.
- US: the facility map is a 56-day product and "not updated in real time"; outside its cells
  AirBrief sees open airspace up to 400 ft, though military fields the FAA processes by hand
  may have no cells.

## Manual acceptance check (synthetic `demo` pack)

1. Airspace, Rules **DGCA 2021**, a route from `77.7066, 13.2950` to `77.7066, 13.2995` (8.3 to
   8.8 km north of the VOBL boundary) at **75 m** AGL: the chip *VOBL 8–12 km* says "ceiling 60 m,
   yellow zone above; flown 75 m, 15 m over", the verdict is caution, and the summary says "15 m above its
   60 m green ceiling". Export *Zones (ED-318)*: it has "VOBL 8–12 km up to 60 m" and "… above
   60 m".
2. A point at `77.7066, 13.2256` (3 km north of the reference point, 0.6 km from the boundary):
   the zone is *Verify on Digital Sky*, permission required, never pass.
3. Rules **Conservative**: the same route shows *VOBL 8–12 km* measured from the reference point
   (10.7 to 11.2 km from it, minus 2 km).
4. Upload an ED-269 file with a 500 m circle (`"restriction": "REQ_AUTHORISATION"`, valid
   08:00–12:00 UTC) over the Bengaluru survey area, choose it under *Zones from layers*, set a
   planned window 09:00–09:30 UTC: the zone is a yellow, active hit; move the window to 13:00:
   it is listed under *Zones that do not apply*.
