# Offline: geoid heights and a basemap from the data pack

Two data-pack layers make a pack work with no internet at all:

- **`geoid`** — the EGM2008 geoid heights over the pack's area. Drones log GNSS heights above the
  WGS84 ellipsoid, while terrain models (Copernicus) and aviation limits use heights above mean
  sea level; the two differ by the geoid height `N`, about −86 m at Bengaluru. With the grid a
  height **above the ellipsoid** is a fourth height reference, flown tracks can be read that way,
  and ED-269/ED-318 zone limits given above the ellipsoid are compared exactly instead of being
  widened by the whole geoid range.
- **`basemap`** — vector map tiles (a PMTiles archive) cut from a published OpenStreetMap world
  build. The API serves them to the web map, so the map paints without reaching any outside host.

Both are evidence inputs. Results report the geoid height used and say when it was missing;
nothing here says go or no-go.

## Where to find it

- **Airspace** and **Survey** panels → *Height reference* → **Ellipsoid (GNSS)**
  ([`heights.md`](heights.md)). The report shows the *Geoid height (N)* used.
- **Flight audit** → *Advanced* → *Track heights* → **Above the ellipsoid (GNSS)**
  ([`tracks.md`](tracks.md)).
- **Settings** → *Basemap* → **Offline**, or the command palette (Ctrl/⌘ K) → *Basemap: offline,
  from the data packs*. `NEXT_PUBLIC_BASEMAP=pmtiles` makes it the default.
- API: `GET /api/datapacks/{name}/basemap/` (HTTP range requests), and `geoid`/`basemap` in the
  `layers` of each pack in `GET /api/meta/`.

## Building the layers

`python -m seed.datapack --region …` and `--bbox …` build both (the geoid always, the basemap
unless `--basemap none`). A pack built earlier gets them with
`python -m seed.datapack --seal <pack> --geoid` and `--seal <pack> --basemap latest`
(`--basemap-zoom N`, default 14). The synthetic demo pack has small invented versions.
Which packs need a basemap at all, and the other layers' sizes: [`../data-guide.md`](../data-guide.md).

### Geoid

The grid is `us_nga_egm08_25.tif` on the PROJ data CDN: EGM2008 geoid heights on 2.5′ nodes
(8,640 × 4,321, float32, tiled 256 × 256, 80.6 MB). `fetch.read_remote_window` opens it through
GDAL's `/vsicurl/`, so only the blocks over the pack are downloaded, and copies the nodes over the
bbox plus two on every side, **without resampling** (`rasterio.merge` would put them on a grid
aligned with the bbox, moving a 4.6 km grid by up to half a cell). The file's pixel-is-point
nodes become pixel centres, as `RasterSampler` expects; `DataPack.geoid()` samples them
bilinearly, which is what PROJ does with the same grid. A 2° × 2° pack holds about 52 × 52 nodes
(about 10 kB).

`N` is the height of the geoid above the ellipsoid: `h_AMSL = h_ellipsoid − N`.

- **Plans** (`height_reference: "ellipsoid"`): `N` at the take-off point turns the planned value
  into one AMSL level, `L = h − N`; from there the plan reads as AMSL. `takeoff.geoid_height_m`
  holds `N` and the note `geoid_applied` states it.
- **Tracks** (`track_heights: "ellipsoid"`): `alt − N` at every fix (fixes beyond the grid take `N`
  interpolated along the track); `geoid_applied` gives the range of `N`.
- **Zone limits** with `vertical_reference: "WGS84"`: compared with the DEM ground plus `N` at each
  point, instead of widening the band by the EGM96 range (−106.2 to +85.4 m).
- **Without a grid** (an older pack): AMSL plans keep the note `vertical_reference_approximated`,
  ellipsoid plans and tracks are read with `N = 0` and carry the same code as a warning, and
  ellipsoid zone limits are widened as before.

### Basemap

`seed/basemap.py` reads a Protomaps daily world build (`https://build.protomaps.com/<date>.pmtiles`,
the newest listed in `builds.json` unless `--basemap URL` names one) with HTTP range requests,
through the PMTiles v3 reader in `airbrief_core/data/pmtiles.py`:

1. the 127-byte header and the root directory;
2. every tile touching the bbox from the build's lowest zoom to `--basemap-zoom` (default 14): its
   tile id (Hilbert order per zoom), then its entry, fetching each leaf directory once;
3. the tile data in merged ranges (tiles less than 256 kB apart share a request, at most 16 MB
   each), spooled to a temporary file;
4. a new archive: the tiles as stored (gzip-compressed Mapbox Vector Tiles), identical tiles once,
   consecutive identical tiles as one run, leaf directories when the root would pass 16 kB, the
   build's metadata (attribution, layer list, OSM replication time) plus the extract's source,
   bbox and zoom.

Measured on the 2026-11-12 build (basemap version 4.15.2):

| Area | Zoom | Tiles | Archive | Downloaded | Time |
|---|---|---|---|---|---|
| Bengaluru region, 0.75° × 0.70° | 0–14 | 1,634 | 20.2 MB | 22.7 MB in 22 requests | 38 s |
| City centre, 0.03° × 0.03° | 0–14 | 29 | 2.5 MB | 2.6 MB | 42 s (mostly the leaf directories) |

Each further zoom level roughly doubles the size; the web map draws zoom 14 tiles larger beyond 14.

The API route answers `Range` requests with 206 and the bytes asked for (Starlette's
`FileResponse`), 416 beyond the end, a strong `ETag` that is the layer's SHA-256 (exposed to
CORS, so the reader notices a rebuilt pack), 304 for a matching `If-None-Match` and
`Cache-Control: public, max-age=3600`.

The web map registers the `pmtiles` protocol (`maplibregl.addProtocol`) and draws every installed
pack's archive with the `@protomaps/basemaps` layers, dark or light with the theme, credited
"© OpenStreetMap". Synthetic packs are drawn under real ones. With no pack holding a basemap the
map shows the plain background and says so.

### Place names

The labels (place, road and water names in English, POI icons) need fonts and a sprite sheet.
`seed.datapack` fetches them from Protomaps' `basemaps-assets` once, into
`data/datapacks/.basemap-assets/` beside the packs (a dot folder, never read as a pack): with
every basemap it adds, or on its own with `python -m seed.datapack --label-assets`. That is
1,033 files, about 19 MB: four fontstacks (Noto Sans Regular, Medium and Italic, and Noto Sans
Devanagari, pre-shaped for names in Devanagari) in 256 glyph ranges each, the light and dark
sprites at 1× and 2×, and the fonts' licence. The folder is written whole or not at all.

The API serves them under `/api/basemap-assets/` (only those fontstacks, glyph ranges and sprite
names) and `/api/meta/` says `basemap_labels: true` once they are there; the web map then adds
the label layers above every pack's ground. Without them the map draws as before, unlabelled.
Copy the `.basemap-assets` folder along with the packs to another machine.

## Data and licences

| Layer | Source | Licence |
|---|---|---|
| `geoid` | EGM2008, US National Geospatial-Intelligence Agency, 2.5′ grid generated with GeographicLib and published in PROJ-data (`us_nga_README.txt`) | Public domain |
| `basemap` | Protomaps basemap builds: OpenStreetMap data (and Natural Earth, public domain) | ODbL 1.0, a Produced Work: "© OpenStreetMap" |

Details in [`DATA_LICENSES.md`](../../DATA_LICENSES.md). The synthetic pack's grid and tiles are
generated (MIT).

## Validation

- **EGM2008 known answers** (`tests/core/test_geoid.py`): the four grid nodes around each point
  copied from the CDN file, interpolated by `RasterSampler`, against PROJ 9's own reading of the
  same grid (`EPSG:4979` → `EPSG:4326+3855`): Bengaluru (77.5946°E, 12.9716°N) **−86.157 m**;
  NGA's EGM96 test points 38.628155°N 90.220845°W **−31.702 m**, 46.874319°N 102.448729°E
  **−44.413 m**, 0.466744°S 0.0023°E **17.429 m**, each within 1 mm, and within 1 m of NGA's
  published EGM96 values there (−31.628, −43.575, 17.329 m). A network test reads the window from
  the CDN and checks Bengaluru again.
- **Heights**: on the synthetic grid (a plane, so interpolation is exact) 870 m above the
  ellipsoid at the city centre is 956.16 m AMSL; without a grid it stays 870 m with a warning.
  An ellipsoid zone starting at 1,100 m begins about 268 m above the ground there; widened, it
  would reach a flight at 263 m.
- **PMTiles** (`tests/core/test_pmtiles.py`): tile ids from the reference implementations
  (12/3423/1763 → 19,078,479), directory bytes, write and read back with runs, duplicates and
  leaf directories, the synthetic tiles decoded (layer names, extent 4096, the land polygon's
  winding), and a network extract from the newest build.
- **API** (`tests/api/test_basemap_api.py`): 206 ranges byte for byte, 416, ETag and 304, If-Range.

## Limits and caveats

- One `N` per planned flight: EGM2008 changes by about 0.05 m per km at Bengaluru, more over
  high mountains. Tracks use `N` at every fix.
- EGM2008 is itself an approximation of mean sea level (decimetres); a barometric altitude is
  not a geoid height either.
- Place names need the `.basemap-assets` folder (above); they are in English where OpenStreetMap
  has an English name, else in the local name, and scripts other than Latin and Devanagari may
  show gaps. The basemap's content is the build's OpenStreetMap data on the day of the build. Protomaps keeps daily builds for a week: record the build used (the
  manifest's `url` and `osm_replication_time`).
- A pack crossing the antimeridian is not supported by the geoid window (the grid ends at
  179.98°E).
- The static demo (`NEXT_PUBLIC_DEMO=1`) has no API, so its *Offline* basemap shows the plain
  background.

## Manual acceptance check

With the API on the synthetic `demo` pack (`python -m seed.datapack --synthetic`):

1. `curl -s -r 0-6 http://localhost:8000/api/datapacks/demo/basemap/` prints `PMTiles`;
   `curl -sI -r 0-6 …` shows `206`, `Content-Range: bytes 0-6/<size>` and an `ETag` equal to
   `"` + `layers.basemap.sha256` of `manifest.json` + `"`.
2. `python -c "from airbrief_core.data import DataPack; print(float(DataPack('data/datapacks/demo').geoid().sample(77.5946, 12.9716)))"`
   prints **−86.16**.
3. Settings → Basemap → **Offline**, open a dataset: land over the pack's area and its lakes in the
   theme's colours, "© OpenStreetMap" in the attribution. Block outside hosts (or go offline) and
   reload: the map still paints.
4. **Climbing line (3D)** → **Airspace** → Height reference **Ellipsoid (GNSS)**, **863.84 m** →
   the flight level is **950 m AMSL**, as with AMSL 950 m ([`heights.md`](heights.md) step 1b), and
   the note gives N = −86.16 m.
