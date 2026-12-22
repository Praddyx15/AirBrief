# ICD: data sources and the data pack

AB-ICD-DATA, issue 1, 2026-11-21. Two interfaces: public sources to the pack
builder (`seed`), and the data pack to the `core`. Sources, licences and
addresses: `DATA_LICENSES.md` and `airbrief_core/data/sources.py`. Quality
requirements per layer: `../data-quality-requirements.md`.

## 1. Sources to the pack builder

| Source | Form received | Notes |
|---|---|---|
| OurAirports | CSV (airports, runways) over HTTPS | No version in the file |
| Copernicus DEM | Cloud-optimised GeoTIFF tiles, 1 degree, GLO-30 (GLO-90 fallback) | Heights above the EGM2008 geoid |
| WorldPop (GHSL by hand) | GeoTIFF per country, 1 km, 2020 | People per cell |
| OpenStreetMap | Overpass API JSON, with a fallback mirror | The mirror that answered is recorded per layer |
| EGM2008 | GeoTIFF grid, 2.5 minutes | From the PROJ data host |
| National zones | ED-269 or ED-318 JSON (several States), AIXM 5.1 (UK, per AIRAC cycle), a feature service (US facility maps) | Read by `io/geozones.py`, `io/aixm.py` |
| FAA Digital Obstacle File | CSV in a zip | US packs only |
| Protomaps | PMTiles extract, fonts and sprites | Display only |

Rules: HTTPS; a pack area of at most 2 degrees by 2 degrees
(`MAX_REGION_SPAN_DEG`); downloads resume, and a partial file older than one
hour is fetched again (`data/fetch.py`); a layer that fails can be fetched
alone later; some layers may be skipped by choice (`SKIPPABLE`).

Not received from any source: NOTAM, temporary restrictions, weather.

## 2. Data pack to the core

A folder `data/datapacks/<name>/` with `manifest.json` and the layer files.

| Manifest field | Meaning |
|---|---|
| `name` (1 to 64 characters), `version`, `created_utc` | Identity and build time (may be empty) |
| `synthetic` | Invented data: results are watermarked |
| `bbox` | `[min_lon, min_lat, max_lon, max_lat]`, min less than max, within the globe |
| `layers{key: {file, source, licence, sha256, source_url, ...}}` | One entry per layer; `file` must be a relative path inside the pack (drive letters, roots and `..` refused); extra keys are kept |
| `attribution[]`, `description`, `region` | Shown with the data |
| `content_sha256` | SHA-256 over the sorted lines `<sha256>  <file>` |
| `rule_profile` | The zone profile analyses in this area default to |

Layer keys: `dem`, `population`, `aerodromes`, `obstacles`, `pois`, `water`,
`zones`, `assemblies`, `power`, and the further keys of `LAYER_KEYS` in
`airbrief_core/data/datapack.py` (`landcover`, `aerodrome_perimeters`,
`runways`, `geoid`, `basemap`; full list to confirm there).

Integrity states (`verify_pack`): `verified` (every hash matches and the
content hash is present), `unverified` (no content hash and no failed file),
`mismatch` (a missing, unreadable or changed file, a layer without a hash in
a sealed pack, or a content hash that does not match). A `mismatch` pack is
refused at analysis time.

Pack selection: the registry picks a pack for the bounding box of the
inputs, preferring the configured default (`DEFAULT_DATAPACK`).

Packaged packs (a zip installed with `seed.datapack --install`) are described
in `docs/features/offline.md`.

## 3. Open points

- No field for the issue or effective date of each layer's source data
  (PR-001).
- `source`, `licence` and `created_utc` may be empty (PR-011).
- A file rewritten with the same size and modification time is not re-hashed
  until restart (PR-006).
