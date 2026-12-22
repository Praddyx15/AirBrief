"""Build data packs.

Real data (needs internet, free and keyless)::

    python -m seed.datapack --region bengaluru [--lite] [--dest DIR] [--name NAME]
    python -m seed.datapack --bbox 85.1,27.5,85.6,27.9 --name kathmandu [--iso3 NPL] [--lite]
    python -m seed.datapack --bbox=-122.5,37.35,-122.0,37.7 --name bay-area --iso3 USA

``--bbox`` builds a pack for any area of at most 2° × 2° (``--name`` required; a bbox starting with
a minus, west of Greenwich, needs the ``--bbox=`` form); ``--iso3`` names the country whose
WorldPop file gives the population layer (none without it).

* aerodromes — OurAirports ``airports.csv`` filtered to the region bbox + 0.3°;
* aerodrome_perimeters — OpenStreetMap ``aeroway=aerodrome`` boundaries (ways and multipolygon
  relations) matched to those aerodromes by the ``icao``/``iata`` tags, else by containing the
  reference point;
* runways    — OurAirports ``runways.csv`` (ends and width) of those aerodromes: the fallback
  outline when OSM has no boundary;
* dem        — Copernicus GLO-30 COG tiles (GLO-90, 3 arc-seconds, with ``--lite``) read windowed
  over HTTPS and merged with ``rasterio.merge``, clipped to the bbox;
* population — WorldPop 2020 1 km of the region's country (people per pixel), window over the bbox;
* obstacles / pois / water / assemblies — OpenStreetMap through the Overpass API with mirror
  fallback (assemblies: stadiums, sports centres with a capacity, theme parks, marketplaces);
* power      — OpenStreetMap power lines, minor lines and cables (ways) plus substations and plants,
  with the largest ``voltage`` tag value in kV;
* landcover  — OpenStreetMap ``landuse``, ``natural`` and ``leisure`` areas of at least 2,500 m² in
  six classes (built-up, farmland, forest, grass or open ground, water, other; see
  ``airbrief_core.data.landcover``), read by the ground-risk landing candidates;
* zones      — empty (add your own restricted areas), or with ``--zones FILE_OR_URL`` the zones of a
  national ED-269 or ED-318 file that reach into the area, read like an uploaded zone file;
* geoid      — the EGM2008 2.5′ geoid heights over the bbox, nodes copied from the PROJ data CDN's
  GeoTIFF (read windowed over HTTPS, not resampled);
* basemap    — a PMTiles extract of the newest Protomaps daily build (OpenStreetMap vector tiles)
  over the bbox, zoom 0–14 (``--basemap-zoom``); ``--basemap URL`` picks another build and
  ``--basemap none`` leaves it out. The Bengaluru region is 1,634 tiles, 20.2 MB (2026-11-12 build).

A pack built before these two layers existed gets them with ``--seal <pack> --geoid`` and
``--seal <pack> --basemap latest``.

A ``--bbox`` pack with ``--iso3 USA`` (or a US territory) takes the FAA's layers and rules
(``rule_profile: faa_part107``):

* zones      — the FAA UAS Facility Map cells meeting the area, each a yellow zone that needs ATC
  authorisation at any height, with the cell's ceiling (:func:`facility_map_zones`);
* obstacles  — with the FAA Daily Digital Obstacle File's obstacles in the area added, at their
  published heights (the 20 MB zip is downloaded at most once a day into the cache).

Deterministic offline demo pack (no network)::

    python -m seed.datapack --synthetic [--name demo] [--dest DIR]

The default destination is ``$DATAPACK_DIR`` or ``data/datapacks``; the pack is written to
``<dest>/<name>``. Packs are assembled in a temporary sibling folder and swapped in at the end,
so an interrupted run never leaves a half-written pack behind. Downloads are cached in
``<dest>/.cache``; an interrupted download resumes if it is retried within the hour.

Every manifest carries the SHA-256 of each layer file and the pack's ``content_sha256``; the API
refuses a pack whose files no longer match. After editing a layer by hand (for example adding
restricted areas to ``zones.geojson``), record the new hashes::

    python -m seed.datapack --seal data/datapacks/<name>

The same with a national zone file, which replaces the zones layer (``--zones`` also works on a
new ``--bbox`` or ``--region`` build)::

    python -m seed.datapack --seal data/datapacks/<name> --zones <file-or-url> --zones-credit "<publisher, terms>"

The public Overpass servers are often busy, so a region build can finish with an OpenStreetMap
layer missing (``[pois] FAILED``, exit 1). Fetch only the missing ones later; the pack is sealed
again afterwards::

    python -m seed.datapack --refetch data/datapacks/<name> [--layers pois,water]

The FAA layers of a US pack are read again the same way, ``--layers zones,dof``. When the public
servers are down, ``--overpass URL`` (or ``OVERPASS_URL``) asks another one first: your own, or a
paid one. The pack names it by its host only.
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import math
import os
import re
import shutil
import stat
import sys
import time
import zipfile
from collections.abc import Callable, Iterable, Mapping, Sequence
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any, NamedTuple

import numpy as np
import shapely
from shapely.geometry import LineString, Polygon, mapping
from shapely.geometry.polygon import orient
from shapely.ops import linemerge, polygonize

from airbrief_core.data.aerodromes import ACTIVE_TYPES, write_aerodromes_csv
from airbrief_core.data.assemblies import parse_capacity
from airbrief_core.data.datapack import (
    DEFAULT_FILES,
    MANIFEST_NAME,
    DataPackManifest,
    LayerEntry,
    seal_manifest,
    write_manifest,
)
from airbrief_core.data.landcover import OSM_LAND_COVER, land_cover_of
from airbrief_core.data.power import POWER_LINE_KINDS, POWER_SITE_KINDS, parse_voltage_kv
from airbrief_core.data.raster import geographic_cell_area_km2
from airbrief_core.data.sources import (
    FAA_ISO3,
    LABEL_ASSETS_DIR,
    LABEL_FONTS,
    NATIONAL_ZONE_FILES,
    NATS_DATASETS_URL,
    PASSABLE_ZONE_FILES,
    REGIONS,
    SKIPPABLE,
    SOURCES,
    Region,
    check_overpass_url,
    check_region_bbox,
    overpass_endpoints,
    overpass_label,
    worldpop_source,
    worldpop_url,
)
from airbrief_core.errors import AirBriefError, DataPackError
from airbrief_core.models.presets import ZONE_RULE_PROFILES, country_profile

from .basemap import BASEMAP_MAX_ZOOM, basemap_areas, extract_basemap, latest_build_url, synthetic_basemap
from .packfile import export_pack, install_pack

COORD_DECIMALS = 7
DEM_NODATA = -32767.0
POP_NODATA = -99999.0
FT_TO_M = 0.3048
LEVEL_HEIGHT_M = 3.2
MIN_BUILDING_HEIGHT_M = 15.0
MIN_WATER_AREA_M2 = 2000.0
MIN_LANDCOVER_AREA_M2 = 2500.0

Say = Callable[[str], None]


def _layer(**fields: Any) -> LayerEntry:
    """A manifest layer entry; extra keys (units, feature_count, tiles, ...) are kept as metadata."""
    return LayerEntry.model_validate(fields)


def _say(message: str) -> None:
    try:
        print(message, flush=True)
    except UnicodeEncodeError:
        print(message.encode("ascii", "replace").decode("ascii"), flush=True)


def _round_geom(geom: Any) -> Any:
    return shapely.transform(geom, lambda c: np.round(c, COORD_DECIMALS))


def _feature(fid: str, geom: Any, props: dict[str, Any]) -> dict[str, Any]:
    return {"type": "Feature", "id": fid, "geometry": mapping(_round_geom(geom)), "properties": props}


def _write_geojson(path: Path, features: Iterable[dict[str, Any]]) -> int:
    feats = list(features)
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {"type": "FeatureCollection", "features": feats}
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(payload, separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(tmp, path)
    return len(feats)


def _write_geotiff(path: Path, array: np.ndarray, transform: Any, nodata: float, *, description: str, units: str) -> None:
    import rasterio

    height, width = array.shape
    profile: dict[str, Any] = {
        "driver": "GTiff",
        "width": width,
        "height": height,
        "count": 1,
        "dtype": "float32",
        "crs": "EPSG:4326",
        "transform": transform,
        "nodata": nodata,
        "compress": "deflate",
        "predictor": 3,
    }
    if width >= 256 and height >= 256:
        profile.update(tiled=True, blockxsize=256, blockysize=256)
    path.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(path, "w", **profile) as dst:
        dst.write(array.astype(np.float32), 1)
        dst.set_band_description(1, description)
        dst.update_tags(1, units=units)


def _geodesic_circle(lon: float, lat: float, radius_m: float, n: int = 48) -> Polygon:
    from airbrief_core.geo.geodesic import GEOD

    az = np.linspace(0.0, 360.0, n, endpoint=False)
    lo, la, _ = GEOD.fwd(np.full(n, lon), np.full(n, lat), az, np.full(n, radius_m))
    return orient(Polygon(zip(np.asarray(lo).tolist(), np.asarray(la).tolist(), strict=True)), 1.0)


def _approx_area_m2(geom: Any) -> float:
    """Area in m² from a local equirectangular scale (good enough for size filters)."""
    lat = geom.centroid.y if not geom.is_empty else 0.0
    return float(geom.area) * 111_320.0 * 110_574.0 * math.cos(math.radians(lat))


def _prepare_dir(dest: Path, name: str) -> tuple[Path, Path]:
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,63}", name):
        raise SystemExit(f"Invalid pack name {name!r}: use letters, digits, '-', '_' or '.'")
    dest.mkdir(parents=True, exist_ok=True)
    final = dest / name
    work = dest / f".{name}.partial"
    if work.exists():
        shutil.rmtree(work)
    work.mkdir(parents=True)
    return final, work


def _make_writable_and_retry(func: Callable[..., Any], path: str, _exc: BaseException) -> None:
    # Windows refuses to delete read-only entries: clear the flag and try once more.
    os.chmod(path, stat.S_IWRITE | stat.S_IREAD | stat.S_IEXEC)
    func(path)


def _remove_tree(path: Path, attempts: int = 5) -> None:
    """Delete a folder, retrying briefly (Windows can hold just-closed files for a moment)."""
    for attempt in range(attempts):
        try:
            if sys.version_info >= (3, 12):
                shutil.rmtree(path, onexc=_make_writable_and_retry)
            else:  # pragma: no cover - Python 3.11
                shutil.rmtree(path, onerror=lambda f, p, e: _make_writable_and_retry(f, p, e[1]))
            return
        except FileNotFoundError:
            return
        except OSError:
            if attempt == attempts - 1:
                raise
            time.sleep(0.2 * (attempt + 1))


def _swap_in(work: Path, final: Path) -> Path:
    """Move a finished pack into place without ever leaving ``final`` half-deleted.

    The old pack is renamed aside, the new one renamed in, and only then is the old one deleted
    (left for the next run if that fails), so a locked file on Windows cannot lose the pack.
    """
    previous = final.parent / f".{final.name}.previous"
    if previous.exists():
        _remove_tree(previous)
    if final.exists():
        if final.is_dir() and ((final / "manifest.json").exists() or not any(final.iterdir())):
            final.replace(previous)
        else:
            raise SystemExit(f"Refusing to overwrite {final}: it exists and is not a data pack")
    try:
        work.replace(final)
    except OSError:
        if previous.exists() and not final.exists():
            previous.replace(final)  # put the old pack back
        raise
    if previous.exists():
        try:
            _remove_tree(previous)
        except OSError as exc:
            print(f"note: could not delete the previous pack at {previous} ({exc}); the next run removes it", file=sys.stderr)
    return final


_NUM = r"(\d+(?:\.\d+)?)"
_RE_METRES = re.compile(rf"^~?\s*{_NUM}\s*(m|meter|meters|metre|metres)?$")
_RE_FEET = re.compile(rf"^~?\s*{_NUM}\s*(ft|feet|foot|')$")
_RE_FEET_INCHES = re.compile(rf"^~?\s*(\d+)\s*'\s*{_NUM}\s*(\"|'')?$")


def parse_height(value: Any) -> float | None:
    """Parse an OSM ``height``-style value into metres.

    Accepts ``"45"``, ``"45 m"``, ``"45.5m"``, ``"150 ft"``, ``"150'"``, ``"12'6\\""`` and lists
    separated by ``;`` (largest wins). Returns None for unparseable or implausible (≤0 or ≥1000 m)
    values.
    """
    if value is None:
        return None
    if isinstance(value, int | float):
        number = float(value)
        return number if math.isfinite(number) and 0.0 < number < 1000.0 else None
    text = str(value).strip().lower()
    if not text:
        return None
    best: float | None = None
    for part in re.split(r"[;|]", text):
        s = part.strip().replace(",", ".")
        h: float | None = None
        if m := _RE_METRES.match(s):
            h = float(m.group(1))
        elif m := _RE_FEET.match(s):
            h = float(m.group(1)) * FT_TO_M
        elif m := _RE_FEET_INCHES.match(s):
            h = float(m.group(1)) * FT_TO_M + float(m.group(2)) * 0.0254
        if h is not None and 0.0 < h < 1000.0 and (best is None or h > best):
            best = h
    return round(best, 2) if best is not None else None


def parse_levels(value: Any) -> float | None:
    """Parse ``building:levels`` (first number; plausible range 1–199)."""
    if value is None:
        return None
    m = re.search(r"\d+(?:[.,]\d+)?", str(value))
    if not m:
        return None
    levels = float(m.group(0).replace(",", "."))
    return levels if 0.0 < levels < 200.0 else None


SYNTHETIC_BBOX: tuple[float, float, float, float] = (77.30, 12.70, 77.95, 13.30)
SYNTHETIC_CREATED_UTC = "2026-01-01T00:00:00Z"
SYNTHETIC_SEED = 20261008
SYNTHETIC_DEM_RES = 0.0005
SYNTHETIC_POP_RES = 0.005
SYNTHETIC_GEOID_RES = 1.0 / 24.0
CITY_CENTRE = (77.5946, 12.9716)
SURVEY_AREA = (77.48, 12.90, 77.50, 12.91)

SYNTHETIC_AERODROMES: tuple[dict[str, Any], ...] = (
    {"ident": "VOBL", "type": "large_airport", "name": "Kempegowda International Airport", "latitude_deg": 13.1986,
     "longitude_deg": 77.7066, "elevation_ft": 3002, "iso_country": "IN", "municipality": "Bengaluru",
     "iata_code": "BLR", "scheduled_service": "yes"},
    {"ident": "VOBG", "type": "medium_airport", "name": "HAL Airport", "latitude_deg": 12.9499,
     "longitude_deg": 77.6682, "elevation_ft": 2912, "iso_country": "IN", "municipality": "Bengaluru",
     "scheduled_service": "no"},
    {"ident": "VOYK", "type": "medium_airport", "name": "Yelahanka Air Force Station", "latitude_deg": 13.1355,
     "longitude_deg": 77.6061, "elevation_ft": 3045, "iso_country": "IN", "municipality": "Bengaluru",
     "scheduled_service": "no"},
    {"ident": "VOJK", "type": "small_airport", "name": "Jakkur Aerodrome", "latitude_deg": 13.0781,
     "longitude_deg": 77.5975, "elevation_ft": 2990, "iso_country": "IN", "municipality": "Bengaluru",
     "scheduled_service": "no"},
)

# (lon, lat, peak people/km², sigma km)
_POP_HUBS: tuple[tuple[float, float, float, float], ...] = (
    (77.5946, 12.9716, 17_000.0, 5.0),  # city centre (+ floor + nearby hubs ≈ 20,000/km²)
    (77.5830, 12.9300, 9_000.0, 2.5),  # Jayanagar
    (77.5550, 12.9900, 8_500.0, 2.5),  # Rajajinagar
    (77.7500, 12.9698, 9_000.0, 2.5),  # Whitefield
    (77.7010, 12.9560, 7_500.0, 2.0),  # Marathahalli
    (77.6700, 12.8450, 8_000.0, 2.5),  # Electronic City
    (77.5920, 13.0358, 7_000.0, 2.0),  # Hebbal
    (77.5960, 13.1007, 6_500.0, 2.5),  # Yelahanka
    (77.4840, 12.9140, 5_000.0, 2.0),  # Kengeri
)
_POP_FLOOR = 250.0

SYNTHETIC_KNOLL = (77.3830, 13.0200, 60.0, 200.0)
"""A knoll west of the city: centre lon, lat, height (m) and Gaussian sigma (m). Its flanks slope
about 10° some 150–250 m from the top; the land around it is flat (below 0.5°)."""


def _gauss_deg(lons: np.ndarray, lats: np.ndarray, lon0: float, lat0: float, sigma_deg: float) -> np.ndarray:
    return np.exp(-((lons - lon0) ** 2 + (lats - lat0) ** 2) / (2.0 * sigma_deg**2))


def synthetic_elevation(lons: Any, lats: Any) -> np.ndarray:
    """Analytic terrain (m AMSL) of the synthetic pack: smooth hills, roughly 890–970 m, and one
    steep knoll (:data:`SYNTHETIC_KNOLL`)."""
    lo = np.asarray(lons, dtype=np.float64)
    la = np.asarray(lats, dtype=np.float64)
    x = (lo - SYNTHETIC_BBOX[0]) / (SYNTHETIC_BBOX[2] - SYNTHETIC_BBOX[0])
    y = (la - SYNTHETIC_BBOX[1]) / (SYNTHETIC_BBOX[3] - SYNTHETIC_BBOX[1])
    z = 915.0 + 14.0 * np.sin(2.0 * math.pi * 1.7 * x + 0.4) * np.cos(2.0 * math.pi * 1.3 * y - 0.3)
    z += 24.0 * _gauss_deg(lo, la, 77.42, 12.79, 0.035)  # south-west ridge
    z += 16.0 * _gauss_deg(lo, la, 77.83, 13.21, 0.050)  # north-east upland
    z += 10.0 * _gauss_deg(lo, la, 77.58, 13.10, 0.030)  # northern knoll
    z -= 18.0 * _gauss_deg(lo, la, 77.66, 12.93, 0.050)  # south-east valley (lakes)
    z += 8.0 * (y - 0.5)
    k_lon, k_lat, k_height, k_sigma = SYNTHETIC_KNOLL
    dx = (lo - k_lon) * 111_320.0 * math.cos(math.radians(k_lat))
    dy = (la - k_lat) * 110_570.0
    z += k_height * np.exp(-(dx * dx + dy * dy) / (2.0 * k_sigma * k_sigma))
    return z


def synthetic_density(lons: Any, lats: Any) -> np.ndarray:
    """Analytic population density (people/km²) of the synthetic pack (centre peak ≈ 20,000)."""
    lo = np.asarray(lons, dtype=np.float64)
    la = np.asarray(lats, dtype=np.float64)
    d = np.full(np.broadcast(lo, la).shape, _POP_FLOOR)
    for lon0, lat0, peak, sigma_km in _POP_HUBS:
        dx = (lo - lon0) * 111.32 * math.cos(math.radians(lat0))
        dy = (la - lat0) * 110.57
        d = d + peak * np.exp(-(dx * dx + dy * dy) / (2.0 * sigma_km * sigma_km))
    return d


def _synthetic_dem(path: Path) -> dict[str, Any]:
    from rasterio.transform import from_origin

    min_lon, min_lat, max_lon, max_lat = SYNTHETIC_BBOX
    res = SYNTHETIC_DEM_RES
    width = int(round((max_lon - min_lon) / res))
    height = int(round((max_lat - min_lat) / res))
    lons = min_lon + (np.arange(width) + 0.5) * res
    lats = max_lat - (np.arange(height) + 0.5) * res
    grid_lon, grid_lat = np.meshgrid(lons, lats)
    z = synthetic_elevation(grid_lon, grid_lat).astype(np.float32)
    _write_geotiff(path, z, from_origin(min_lon, max_lat, res, res), DEM_NODATA, description="elevation", units="m")
    return {"units": "m", "vertical_datum": "synthetic (≈ AMSL)", "resolution_deg": res,
            "min_m": round(float(np.min(z)), 1), "max_m": round(float(np.max(z)), 1)}


def _synthetic_population(path: Path) -> dict[str, Any]:
    from rasterio.transform import from_origin

    min_lon, min_lat, max_lon, max_lat = SYNTHETIC_BBOX
    res = SYNTHETIC_POP_RES
    width = int(round((max_lon - min_lon) / res))
    height = int(round((max_lat - min_lat) / res))
    rows = np.arange(height, dtype=np.float64)
    lat_top = max_lat - rows * res
    lat_bot = max_lat - (rows + 1.0) * res
    area_km2 = geographic_cell_area_km2(lat_top, lat_bot, res)[:, None]
    lons = min_lon + (np.arange(width) + 0.5) * res
    lats = (lat_top + lat_bot) / 2.0
    grid_lon, grid_lat = np.meshgrid(lons, lats)
    density = synthetic_density(grid_lon, grid_lat)
    people = (density * area_km2).astype(np.float32)
    _write_geotiff(path, people, from_origin(min_lon, max_lat, res, res), POP_NODATA, description="population", units="people/pixel")
    return {"units": "people/pixel", "resolution_deg": res, "total_people": round(float(people.sum()), 0),
            "peak_density_per_km2": round(float(density.max()), 1)}


def synthetic_geoid_height(lons: Any, lats: Any) -> np.ndarray:
    """Geoid height N (m) of the synthetic pack: a plane through −86.16 m at the city centre, 4.7 m
    higher per degree north and 0.3 m lower per degree east (EGM2008 is close to that there)."""
    lo = np.asarray(lons, dtype=np.float64)
    la = np.asarray(lats, dtype=np.float64)
    return -86.16 + 4.7 * (la - CITY_CENTRE[1]) - 0.3 * (lo - CITY_CENTRE[0])


def _synthetic_geoid(path: Path) -> dict[str, Any]:
    from rasterio.transform import from_origin

    min_lon, min_lat, max_lon, max_lat = SYNTHETIC_BBOX
    res = SYNTHETIC_GEOID_RES
    # nodes (pixel centres) on multiples of 2.5′ like EGM2008's, one beyond the pack on every side
    lons = np.arange(math.floor(min_lon / res) - 1, math.ceil(max_lon / res) + 2) * res
    lats = np.arange(math.ceil(max_lat / res) + 1, math.floor(min_lat / res) - 2, -1) * res
    grid_lon, grid_lat = np.meshgrid(lons, lats)
    n = synthetic_geoid_height(grid_lon, grid_lat).astype(np.float32)
    transform = from_origin(lons[0] - res / 2.0, lats[0] + res / 2.0, res, res)
    _write_geotiff(path, n, transform, DEM_NODATA, description="geoid height", units="m")
    return {"units": "m", "model": "synthetic (close to EGM2008 near Bengaluru)", "resolution_deg": res,
            "min_m": round(float(np.min(n)), 2), "max_m": round(float(np.max(n)), 2)}


def _inside_bbox(lon: float, lat: float, bbox: Sequence[float], margin: float = 0.0) -> bool:
    return bbox[0] + margin <= lon <= bbox[2] - margin and bbox[1] + margin <= lat <= bbox[3] - margin


def _synthetic_obstacles(rng: np.random.Generator) -> list[dict[str, Any]]:
    from shapely.geometry import Point

    fixed = [
        (77.4885, 12.9046, "mast", 65.0, "Synthetic mast near survey area"),
        (77.4962, 12.9078, "building", 42.0, "Synthetic office block near survey area"),
        (77.4931, 12.9019, "communication_tower", 48.0, "Synthetic telecom tower near survey area"),
    ]
    kinds = np.array(["building", "communication_tower", "mast", "power_tower", "chimney"])
    probs = np.array([0.45, 0.20, 0.15, 0.12, 0.08])
    height_ranges = {
        "building": (30.0, 180.0),
        "communication_tower": (40.0, 120.0),
        "mast": (30.0, 90.0),
        "power_tower": (30.0, 60.0),
        "chimney": (30.0, 80.0),
    }
    feats: list[dict[str, Any]] = []
    for i, (lon, lat, kind, height, name) in enumerate(fixed, start=1):
        feats.append(_feature(f"obs-{i:04d}", Point(lon, lat), {
            "kind": kind, "height_m": height, "name": name, "source": "synthetic"}))
    n_random = 150 - len(fixed)
    count = 0
    while count < n_random:
        if count < 90:
            lon = float(rng.normal(CITY_CENTRE[0], 0.07))
            lat = float(rng.normal(CITY_CENTRE[1], 0.07))
        else:
            lon = float(rng.uniform(SYNTHETIC_BBOX[0], SYNTHETIC_BBOX[2]))
            lat = float(rng.uniform(SYNTHETIC_BBOX[1], SYNTHETIC_BBOX[3]))
        kind = str(rng.choice(kinds, p=probs))
        lo_h, hi_h = height_ranges[kind]
        height = round(float(rng.uniform(lo_h, hi_h)), 1)
        if not _inside_bbox(lon, lat, SYNTHETIC_BBOX, 0.005):
            continue
        count += 1
        idx = len(feats) + 1
        feats.append(_feature(f"obs-{idx:04d}", Point(lon, lat), {
            "kind": kind, "height_m": height,
            "name": f"Synthetic {kind.replace('_', ' ')} {idx}", "source": "synthetic"}))
    return feats


def _synthetic_pois(rng: np.random.Generator) -> list[dict[str, Any]]:
    from shapely.geometry import Point

    feats: list[dict[str, Any]] = []

    def add(lon: float, lat: float, kind: str, name: str, line: str | None) -> None:
        props: dict[str, Any] = {"kind": kind, "name": name, "source": "synthetic"}
        if line:
            props["line"] = line
        feats.append(_feature(f"poi-{len(feats) + 1:03d}", Point(lon, lat), props))

    for i, lon in enumerate(np.linspace(77.50, 77.75, 11), start=1):
        add(float(lon), 12.9760 + float(rng.normal(0.0, 0.0015)), "metro_station", f"Synthetic Purple {i:02d}", "Purple line (synthetic)")
    for i, lat in enumerate(np.linspace(12.86, 13.07, 11), start=1):
        add(77.5750 + float(rng.normal(0.0, 0.0015)), float(lat), "metro_station", f"Synthetic Green {i:02d}", "Green line (synthetic)")
    add(77.5700, 12.9780, "rail_station", "Synthetic City Railway Station", None)
    add(77.6000, 12.9930, "rail_station", "Synthetic Cantonment Station", None)
    add(77.5500, 13.0230, "rail_station", "Synthetic Yesvantpur Junction", None)
    return feats


def _synthetic_water(rng: np.random.Generator) -> list[dict[str, Any]]:
    from airbrief_core.geo.geodesic import distance_m

    lakes: list[tuple[float, float, float, str]] = [
        (77.6650, 12.9350, 1100.0, "Synthetic Bellandur lake"),
        (77.5900, 13.0450, 600.0, "Synthetic Hebbal lake"),
        (77.6200, 12.9830, 450.0, "Synthetic Ulsoor lake"),
        (77.6150, 12.9050, 550.0, "Synthetic Madiwala lake"),
    ]
    survey_c = ((SURVEY_AREA[0] + SURVEY_AREA[2]) / 2.0, (SURVEY_AREA[1] + SURVEY_AREA[3]) / 2.0)
    keep_out = [survey_c, CITY_CENTRE] + [(a["longitude_deg"], a["latitude_deg"]) for a in SYNTHETIC_AERODROMES]
    attempts = 0
    while len(lakes) < 12 and attempts < 10_000:
        attempts += 1
        lon = float(rng.uniform(SYNTHETIC_BBOX[0] + 0.02, SYNTHETIC_BBOX[2] - 0.02))
        lat = float(rng.uniform(SYNTHETIC_BBOX[1] + 0.02, SYNTHETIC_BBOX[3] - 0.02))
        radius = float(rng.uniform(250.0, 900.0))
        if any(float(distance_m(lon, lat, kx, ky)) < 3000.0 + radius for kx, ky in keep_out):
            continue
        if any(float(distance_m(lon, lat, lx, ly)) < radius + lr + 500.0 for lx, ly, lr, _ in lakes):
            continue
        lakes.append((lon, lat, round(radius, 0), f"Synthetic lake {len(lakes) + 1}"))
    feats = []
    for i, (lon, lat, radius, name) in enumerate(lakes, start=1):
        feats.append(_feature(f"water-{i:02d}", _geodesic_circle(lon, lat, radius), {
            "kind": "lake", "name": name, "radius_m": radius, "source": "synthetic"}))
    return feats


def _synthetic_zones() -> list[dict[str, Any]]:
    from shapely.geometry import box

    zone = orient(box(77.5840, 12.9735, 77.5975, 12.9855), 1.0)
    return [_feature("zone-01", zone, {
        "name": "Demo restricted zone (synthetic)",
        "zone": "red",
        "ceiling_agl_m": None,
        "note": "Synthetic demo zone for testing — not a real airspace restriction.",
        "source": "synthetic",
    })]


# (lon, lat, radius m, kind, name, capacity): fixed, so adding them leaves the RNG stream untouched.
# The stadium is about 0.8 km east of the bengaluru_survey sample area (inside the 1 km Step #8
# assembly check); the market without a capacity tag sits south-west of the city centre.
SYNTHETIC_ASSEMBLIES: tuple[tuple[float, float, float, str, str, int | None], ...] = (
    (77.5055, 12.9010, 120.0, "stadium", "Synthetic Kengeri stadium", 45_000),
    (77.5775, 12.9645, 80.0, "marketplace", "Synthetic city market", None),
)


def _synthetic_assemblies() -> list[dict[str, Any]]:
    feats: list[dict[str, Any]] = []
    for i, (lon, lat, radius, kind, name, capacity) in enumerate(SYNTHETIC_ASSEMBLIES, start=1):
        feats.append(_feature(f"assembly-{i:02d}", _geodesic_circle(lon, lat, radius), {
            "kind": kind, "name": name, "capacity": capacity, "source": "synthetic"}))
    return feats


SYNTHETIC_SUBSTATION = (77.4830, 12.8985, 0.0004, 0.0003)
"""Synthetic 220/33 kV substation: centre lon, lat and half-sizes in degrees (≈ 87 × 66 m)."""

SYNTHETIC_POWER_LINES: tuple[tuple[str, str, str, tuple[tuple[float, float], ...]], ...] = (
    # A 220 kV line from the substation that crosses the Bengaluru survey sample area.
    ("line", "220000", "Synthetic 220 kV line (Kengeri–Peenya)",
     ((77.4834, 12.8988), (77.4920, 12.9050), (77.5200, 12.9160), (77.5600, 12.9300))),
    # A 33 kV feeder about 40 m east of the survey area's east edge (lon 77.497).
    ("line", "33000", "Synthetic 33 kV feeder",
     ((77.4834, 12.8982), (77.49737, 12.8962), (77.49737, 12.9035))),
)


def _synthetic_power() -> list[dict[str, Any]]:
    from shapely.geometry import box

    feats: list[dict[str, Any]] = []
    for i, (kind, voltage, name, coords) in enumerate(SYNTHETIC_POWER_LINES, start=1):
        feats.append(_feature(f"power-{i:02d}", LineString(coords), {
            "kind": kind, "name": name, "voltage": voltage, "voltage_kv": parse_voltage_kv(voltage),
            "operator": "Synthetic grid company", "source": "synthetic"}))
    lon, lat, half_lon, half_lat = SYNTHETIC_SUBSTATION
    station = orient(box(lon - half_lon, lat - half_lat, lon + half_lon, lat + half_lat), 1.0)
    feats.append(_feature(f"power-{len(feats) + 1:02d}", station, {
        "kind": "substation", "name": "Synthetic 220/33 kV substation", "voltage": "220000;33000",
        "voltage_kv": parse_voltage_kv("220000;33000"), "operator": "Synthetic grid company",
        "source": "synthetic"}))
    return feats


# (west, south, east, north, OSM key, value, name): fixed boxes, so adding them leaves the RNG stream
# untouched. A meadow covers flat ground and the flanks of the knoll, with a village east of it:
# one volume holds a flat field, a slope and a built-up area of the same population. Around the
# Bengaluru survey sample: farmland, a playing field, a grove and a township.
SYNTHETIC_LANDCOVER: tuple[tuple[float, float, float, float, str, str, str], ...] = (
    (77.3650, 13.0130, 77.3890, 13.0270, "landuse", "meadow", "Synthetic west meadow"),
    (77.3905, 13.0150, 77.3985, 13.0250, "landuse", "residential", "Synthetic hill village"),
    (77.4800, 12.8960, 77.4910, 12.9140, "landuse", "farmland", "Synthetic Kengeri farmland"),
    (77.4910, 12.9000, 77.4950, 12.9040, "landuse", "grass", "Synthetic Kengeri playing field"),
    (77.4950, 12.8960, 77.5010, 12.9040, "natural", "wood", "Synthetic eucalyptus grove"),
    (77.4910, 12.9040, 77.5010, 12.9140, "landuse", "residential", "Synthetic Kengeri township"),
)


def _synthetic_landcover() -> list[dict[str, Any]]:
    from shapely.geometry import box

    feats: list[dict[str, Any]] = []
    for i, (west, south, east, north, key, value, name) in enumerate(SYNTHETIC_LANDCOVER, start=1):
        area = orient(box(west, south, east, north), 1.0)
        feats.append(_feature(f"landcover-{i:02d}", area, {
            "land_cover": OSM_LAND_COVER[key][value], "tag": f"{key}={value}", "name": name,
            "area_m2": round(_approx_area_m2(area), 0), "source": "synthetic"}))
    return feats


# Synthetic aerodrome outlines, in metres along and across the long axis from the reference point:
# (ident, half length, half width or None for no boundary, heading of the axis in degrees,
#  runways as (offset across, half length, width)). VOBL is long and narrow like a two-runway
# airport, so its bands hug the runways; VOJK has a runway but no boundary (the hull fallback).
SYNTHETIC_AIRFIELDS: tuple[tuple[str, float, float | None, float, tuple[tuple[float, float, float], ...]], ...] = (
    ("VOBL", 2400.0, 1300.0, 0.0, ((-600.0, 2000.0, 45.0), (600.0, 2000.0, 60.0))),
    ("VOBG", 1800.0, 500.0, 90.0, ((0.0, 1650.0, 60.0),)),
    ("VOYK", 1600.0, 600.0, 90.0, ((0.0, 1400.0, 45.0),)),
    ("VOJK", 450.0, None, 60.0, ((0.0, 400.0, 18.0),)),
)
_CHAMFER_M = 300.0


def _airfield_frame(ident: str) -> Any:
    from airbrief_core.geo.frame import LocalFrame

    row = next(a for a in SYNTHETIC_AERODROMES if a["ident"] == ident)
    return LocalFrame(row["longitude_deg"], row["latitude_deg"])


def _axis_points(heading: float, pts: Sequence[tuple[float, float]]) -> list[tuple[float, float]]:
    """(along, across) metres → (east, north) for an axis ``heading`` degrees from north."""
    h = math.radians(heading)
    return [(a * math.sin(h) + c * math.cos(h), a * math.cos(h) - c * math.sin(h)) for a, c in pts]


def _synthetic_perimeters() -> list[dict[str, Any]]:
    feats: list[dict[str, Any]] = []
    for ident, half_len, half_wid, heading, _runways in SYNTHETIC_AIRFIELDS:
        if half_wid is None:
            continue
        c = _CHAMFER_M
        corners = [(half_len, half_wid - c), (half_len - c, half_wid), (-half_len + c, half_wid), (-half_len, half_wid - c),
                   (-half_len, -half_wid + c), (-half_len + c, -half_wid), (half_len - c, -half_wid), (half_len, -half_wid + c)]
        outline = _airfield_frame(ident).to_wgs84(Polygon(_axis_points(heading, corners)))
        feats.append(_feature(f"perimeter-{ident}", orient(outline, 1.0), {
            "ident": ident, "match": "ident", "kind": "aerodrome", "source": "synthetic"}))
    return feats


def _synthetic_runways() -> list[dict[str, Any]]:
    feats: list[dict[str, Any]] = []
    for ident, _half_len, _half_wid, heading, runways in SYNTHETIC_AIRFIELDS:
        frame = _airfield_frame(ident)
        for i, (across, half, width) in enumerate(runways, start=1):
            line = frame.to_wgs84(LineString(_axis_points(heading, [(-half, across), (half, across)])))
            feats.append(_feature(f"runway-{ident}-{i}", line, {
                "airport_ident": ident, "length_m": round(2 * half, 1), "width_m": width, "surface": "ASP",
                "source": "synthetic"}))
    return feats


# @relation(LLR-BLD-001, scope=function)
def build_synthetic_pack(dest: Path, name: str = "demo") -> Path:
    """Write the deterministic synthetic pack to ``dest/name`` and return that folder.

    Identical inputs give identical layer files (fixed RNG seed and fixed ``created_utc``).
    """
    dest = Path(dest)
    final, work = _prepare_dir(dest, name)
    try:
        rng = np.random.default_rng(SYNTHETIC_SEED)
        synth = SOURCES["synthetic"]
        layers: dict[str, LayerEntry] = {}

        def entry(key: str, **extra: Any) -> LayerEntry:
            return LayerEntry(file=DEFAULT_FILES[key], source="synthetic", licence=synth.licence, **extra)

        layers["dem"] = entry("dem", **_synthetic_dem(work / DEFAULT_FILES["dem"]))
        layers["population"] = entry("population", **_synthetic_population(work / DEFAULT_FILES["population"]))
        n = write_aerodromes_csv(work / DEFAULT_FILES["aerodromes"], SYNTHETIC_AERODROMES)
        layers["aerodromes"] = entry("aerodromes", feature_count=n, note="Approximate public reference points")
        n = _write_geojson(work / DEFAULT_FILES["obstacles"], _synthetic_obstacles(rng))
        layers["obstacles"] = entry("obstacles", feature_count=n, height_reference="above ground level")
        n = _write_geojson(work / DEFAULT_FILES["pois"], _synthetic_pois(rng))
        layers["pois"] = entry("pois", feature_count=n)
        water = _synthetic_water(rng)
        n = _write_geojson(work / DEFAULT_FILES["water"], water)
        layers["water"] = entry("water", feature_count=n)
        n = _write_geojson(work / DEFAULT_FILES["zones"], _synthetic_zones())
        layers["zones"] = entry("zones", feature_count=n)
        n = _write_geojson(work / DEFAULT_FILES["assemblies"], _synthetic_assemblies())
        layers["assemblies"] = entry("assemblies", feature_count=n)
        n = _write_geojson(work / DEFAULT_FILES["power"], _synthetic_power())
        layers["power"] = entry("power", feature_count=n, voltage_units="kV")
        n = _write_geojson(work / DEFAULT_FILES["landcover"], _synthetic_landcover())
        layers["landcover"] = entry("landcover", feature_count=n)
        n = _write_geojson(work / DEFAULT_FILES["aerodrome_perimeters"], _synthetic_perimeters())
        layers["aerodrome_perimeters"] = entry("aerodrome_perimeters", feature_count=n)
        n = _write_geojson(work / DEFAULT_FILES["runways"], _synthetic_runways())
        layers["runways"] = entry("runways", feature_count=n, units="m")
        layers["geoid"] = entry("geoid", **_synthetic_geoid(work / DEFAULT_FILES["geoid"]))
        layers["basemap"] = entry("basemap", **synthetic_basemap(work / DEFAULT_FILES["basemap"], SYNTHETIC_BBOX, water))

        manifest = DataPackManifest(
            name=name,
            version="1",
            created_utc=SYNTHETIC_CREATED_UTC,
            synthetic=True,
            bbox=list(SYNTHETIC_BBOX),
            layers=layers,
            attribution=[synth.attribution],
            description="Deterministic synthetic pack around Bengaluru for demos and tests. Not real data.",
            region="bengaluru",
        )
        write_manifest(work, seal_manifest(work, manifest))
        return _swap_in(work, final)
    except BaseException:
        shutil.rmtree(work, ignore_errors=True)
        raise


def _overpass_bbox(bbox: Sequence[float]) -> str:
    min_lon, min_lat, max_lon, max_lat = bbox
    return f"{min_lat:.5f},{min_lon:.5f},{max_lat:.5f},{max_lon:.5f}"


def _overpass_header(bbox: Sequence[float], timeout_s: int = 180) -> str:
    return f"[out:json][timeout:{timeout_s}][maxsize:1073741824][bbox:{_overpass_bbox(bbox)}];"


def obstacles_query(bbox: Sequence[float]) -> str:
    """Overpass QL for towers, masts, chimneys, communication/power towers and tall buildings."""
    levels = '"^0*[1-9][0-9]+([.,][0-9]+)?$"'
    return (
        _overpass_header(bbox)
        + "("
        + 'nwr["man_made"~"^(tower|mast|chimney|communications_tower|water_tower|crane|flare)$"];'
        + 'nwr["tower:type"="communication"];'
        + 'node["power"~"^(tower|portal)$"];'
        + 'way["building"]["height"];'
        + 'relation["building"]["height"];'
        + f'way["building"]["building:levels"~{levels}];'
        + f'relation["building"]["building:levels"~{levels}];'
        + ");out center tags;"
    )


def pois_query(bbox: Sequence[float]) -> str:
    """Overpass QL for rail/metro stations and bus stations."""
    return (
        _overpass_header(bbox)
        + "("
        + 'nwr["railway"~"^(station|halt)$"];'
        + 'nwr["public_transport"="station"];'
        + 'nwr["amenity"="bus_station"];'
        + ");out center tags;"
    )


def water_query(bbox: Sequence[float]) -> str:
    """Overpass QL for water bodies (ways and multipolygon relations) with full geometry."""
    return (
        _overpass_header(bbox)
        + "("
        + 'way["natural"="water"];'
        + 'relation["natural"="water"];'
        + 'way["landuse"="reservoir"];'
        + 'relation["landuse"="reservoir"];'
        + 'way["water"~"^(lake|reservoir|pond|basin|lagoon)$"];'
        + ");out geom;"
    )


def assemblies_query(bbox: Sequence[float]) -> str:
    """Overpass QL for outdoor assembly venues (SORA Step #8): stadiums, sports centres with a
    capacity, theme parks and marketplaces, with full geometry."""
    return (
        _overpass_header(bbox)
        + "("
        + 'nwr["leisure"="stadium"];'
        + 'nwr["leisure"="sports_centre"]["capacity"];'
        + 'nwr["tourism"="theme_park"];'
        + 'nwr["amenity"="marketplace"];'
        + ");out geom;"
    )


def power_query(bbox: Sequence[float]) -> str:
    """Overpass QL for power lines, minor lines and cables (ways) and substations and plants
    (nodes, ways, relations), with full geometry."""
    return (
        _overpass_header(bbox)
        + "("
        + 'way["power"~"^(line|minor_line|cable)$"];'
        + 'nwr["power"~"^(substation|plant)$"];'
        + ");out geom;"
    )


def landcover_query(bbox: Sequence[float]) -> str:
    """Overpass QL for the land-cover areas of ``OSM_LAND_COVER`` (ways and relations), with full
    geometry."""
    parts = "".join(f'wr["{key}"~"^({"|".join(values)})$"];' for key, values in OSM_LAND_COVER.items())
    return _overpass_header(bbox) + "(" + parts + ");out geom;"


_DEFAULT_HEIGHTS = {
    "power_tower": 35.0,
    "communication_tower": 45.0,
    "mast": 30.0,
    "chimney": 40.0,
    "water_tower": 25.0,
    "tower": 25.0,
    "crane": 40.0,
    "flare": 30.0,
}


def _element_point(el: dict[str, Any]) -> tuple[float, float] | None:
    if "lat" in el and "lon" in el:
        return float(el["lon"]), float(el["lat"])
    centre = el.get("center")
    if isinstance(centre, dict) and "lat" in centre and "lon" in centre:
        return float(centre["lon"]), float(centre["lat"])
    return None


def _obstacle_kind(tags: dict[str, str]) -> str:
    man_made = tags.get("man_made", "")
    if tags.get("power") in ("tower", "portal"):
        return "power_tower"
    if man_made == "communications_tower" or tags.get("tower:type") == "communication":
        return "communication_tower"
    if man_made in ("mast", "chimney", "water_tower", "crane", "flare"):
        return man_made
    if man_made == "tower":
        return "tower"
    if "building" in tags:
        return "building"
    return "tower"


def obstacles_from_overpass(payload: dict[str, Any]) -> list[dict[str, Any]]:
    """Convert Overpass elements to obstacle features with a parsed ``height_m``.

    Height: ``height`` tag (m or ft) → ``building:levels`` × 3.2 m → a per-kind default.
    Buildings without a usable height, or lower than 15 m, are dropped.
    """
    from shapely.geometry import Point

    feats: list[dict[str, Any]] = []
    seen: set[str] = set()
    for el in payload.get("elements", []):
        tags = el.get("tags") or {}
        pt = _element_point(el)
        if pt is None:
            continue
        fid = f"osm-{el.get('type', 'x')[0]}{el.get('id')}"
        if fid in seen:
            continue
        kind = _obstacle_kind(tags)
        height = parse_height(tags.get("height")) or parse_height(tags.get("building:height"))
        height_source = "tag"
        if height is None:
            levels = parse_levels(tags.get("building:levels"))
            if levels is not None:
                height = round(levels * LEVEL_HEIGHT_M, 1)
                height_source = "levels"
        if height is None:
            if kind == "building":
                continue
            height = _DEFAULT_HEIGHTS.get(kind, 25.0)
            height_source = "default"
        if kind == "building" and height < MIN_BUILDING_HEIGHT_M:
            continue
        seen.add(fid)
        props: dict[str, Any] = {
            "kind": kind,
            "height_m": height,
            "height_source": height_source,
            "name": tags.get("name") or tags.get("name:en"),
            "osm_type": el.get("type"),
            "osm_id": el.get("id"),
            "source": "osm",
        }
        feats.append(_feature(fid, Point(*pt), props))
    return feats


def _poi_kind(tags: dict[str, str]) -> str:
    if tags.get("amenity") == "bus_station" or (tags.get("bus") == "yes" and "railway" not in tags):
        return "bus_station"
    if (
        tags.get("station") in ("subway", "light_rail", "monorail")
        or tags.get("subway") == "yes"
        or tags.get("light_rail") == "yes"
    ):
        return "metro_station"
    if tags.get("railway") in ("station", "halt") or tags.get("train") == "yes":
        return "rail_station"
    return "station"


def pois_from_overpass(payload: dict[str, Any]) -> list[dict[str, Any]]:
    """Convert Overpass elements to station features, de-duplicating by name, kind and ~300 m."""
    from shapely.geometry import Point

    feats: list[dict[str, Any]] = []
    kept: list[tuple[str, str, float, float]] = []
    for el in payload.get("elements", []):
        tags = el.get("tags") or {}
        pt = _element_point(el)
        if pt is None:
            continue
        kind = _poi_kind(tags)
        name = tags.get("name:en") or tags.get("name") or ""
        dup = False
        for kname, kkind, klon, klat in kept:
            if kkind == kind and kname == name and abs(klon - pt[0]) < 0.003 and abs(klat - pt[1]) < 0.003:
                dup = True
                break
        if dup:
            continue
        kept.append((name, kind, pt[0], pt[1]))
        props = {
            "kind": kind,
            "name": name or None,
            "osm_type": el.get("type"),
            "osm_id": el.get("id"),
            "source": "osm",
        }
        feats.append(_feature(f"osm-{el.get('type', 'x')[0]}{el.get('id')}", Point(*pt), props))
    return feats


def _line_from_geometry(points: Sequence[dict[str, Any]]) -> LineString | None:
    coords = [(float(p["lon"]), float(p["lat"])) for p in points if p and "lon" in p and "lat" in p]
    if len(coords) < 2:
        return None
    return LineString(coords)


def _assemble_rings(lines: list[LineString]) -> Any:
    if not lines:
        return None
    merged = linemerge(lines)
    polys = list(polygonize(list(shapely.get_parts(merged))))
    if not polys:
        return None
    return shapely.union_all(polys)


def _area_geometry(el: dict[str, Any]) -> Any:
    """The valid, counter-clockwise (multi)polygon of a closed way or of a multipolygon relation
    (outer and inner member ways assembled with ``linemerge`` + ``polygonize``, inners
    subtracted), or None."""
    geom: Any = None
    if el.get("type") == "way":
        line = _line_from_geometry(el.get("geometry") or [])
        if line is None or len(line.coords) < 4 or line.coords[0] != line.coords[-1]:
            return None
        geom = Polygon(line.coords)
    elif el.get("type") == "relation":
        outers: list[LineString] = []
        inners: list[LineString] = []
        for member in el.get("members") or []:
            if member.get("type") != "way":
                continue
            line = _line_from_geometry(member.get("geometry") or [])
            if line is None:
                continue
            (inners if member.get("role") == "inner" else outers).append(line)
        outer = _assemble_rings(outers)
        if outer is None:
            return None
        inner = _assemble_rings(inners)
        geom = outer.difference(inner) if inner is not None else outer
    if geom is None or geom.is_empty:
        return None
    if not geom.is_valid:
        geom = shapely.make_valid(geom)
        parts = [p for p in shapely.get_parts(geom) if p.geom_type in ("Polygon", "MultiPolygon")]
        if not parts:
            return None
        geom = shapely.union_all(parts)
    return orient(geom, 1.0) if geom.geom_type == "Polygon" else shapely.MultiPolygon(
        [orient(p, 1.0) for p in geom.geoms]
    )


def water_from_overpass(payload: dict[str, Any]) -> list[dict[str, Any]]:
    """Convert ``out geom`` Overpass output to water polygons.

    Closed ways become polygons; multipolygon relations are assembled from their outer and inner
    member ways with ``linemerge`` + ``polygonize`` (inners subtracted). Bodies under 2000 m² are
    dropped.
    """
    feats: list[dict[str, Any]] = []
    for el in payload.get("elements", []):
        tags = el.get("tags") or {}
        geom = _area_geometry(el)
        if geom is None or _approx_area_m2(geom) < MIN_WATER_AREA_M2:
            continue
        kind = tags.get("water") or ("reservoir" if tags.get("landuse") == "reservoir" else "water")
        props = {
            "kind": kind,
            "name": tags.get("name:en") or tags.get("name"),
            "osm_type": el.get("type"),
            "osm_id": el.get("id"),
            "source": "osm",
        }
        feats.append(_feature(f"osm-{el['type'][0]}{el.get('id')}", geom, props))
    return feats


def _assembly_kind(tags: dict[str, str]) -> str | None:
    if tags.get("leisure") == "stadium":
        return "stadium"
    if tags.get("leisure") == "sports_centre":
        return "sports_centre"
    if tags.get("tourism") == "theme_park":
        return "theme_park"
    if tags.get("amenity") == "marketplace":
        return "marketplace"
    return None


def _assembly_geometry(el: dict[str, Any]) -> Any:
    """Point (node), polygon (closed way or multipolygon relation) or a representative point."""
    from shapely.geometry import MultiPoint, Point

    kind = el.get("type")
    if kind == "node":
        pt = _element_point(el)
        return Point(*pt) if pt is not None else None
    if kind == "way":
        line = _line_from_geometry(el.get("geometry") or [])
        if line is None:
            return None
        if len(line.coords) >= 4 and line.coords[0] == line.coords[-1]:
            return Polygon(line.coords)
        return line.centroid
    if kind == "relation":
        outers: list[LineString] = []
        inners: list[LineString] = []
        points: list[tuple[float, float]] = []
        for member in el.get("members") or []:
            line = _line_from_geometry(member.get("geometry") or [])
            if line is not None:
                (inners if member.get("role") == "inner" else outers).append(line)
            elif "lat" in member and "lon" in member:
                points.append((float(member["lon"]), float(member["lat"])))
        outer = _assemble_rings(outers)
        if outer is not None:
            inner = _assemble_rings(inners)
            return outer.difference(inner) if inner is not None else outer
        if outers:
            return shapely.union_all(outers).centroid
        if points:
            return MultiPoint(points).centroid
    return None


def assemblies_from_overpass(payload: dict[str, Any]) -> list[dict[str, Any]]:
    """Convert ``out geom`` Overpass output to assembly venues with ``kind``, ``name`` and ``capacity``.

    Nodes become points, closed ways and multipolygon relations polygons (inners subtracted),
    anything else its centroid. ``capacity`` is the parsed OSM ``capacity`` tag (people) or null.
    """
    feats: list[dict[str, Any]] = []
    seen: set[str] = set()
    for el in payload.get("elements", []):
        tags = el.get("tags") or {}
        kind = _assembly_kind(tags)
        if kind is None:
            continue
        fid = f"osm-{str(el.get('type', 'x'))[0]}{el.get('id')}"
        if fid in seen:
            continue
        geom = _assembly_geometry(el)
        if geom is None or geom.is_empty:
            continue
        if not geom.is_valid:
            geom = shapely.make_valid(geom)
        if geom.geom_type == "Polygon":
            geom = orient(geom, 1.0)
        seen.add(fid)
        props = {
            "kind": kind,
            "name": tags.get("name:en") or tags.get("name"),
            "capacity": parse_capacity(tags.get("capacity")),
            "osm_type": el.get("type"),
            "osm_id": el.get("id"),
            "source": "osm",
        }
        feats.append(_feature(fid, geom, props))
    return feats


def _power_site_geometry(el: dict[str, Any]) -> Any:
    """Point (node), polygon (closed way or multipolygon relation) or centre point of a site."""
    from shapely.geometry import Point

    if el.get("type") == "node" and "lon" in el and "lat" in el:
        return Point(float(el["lon"]), float(el["lat"]))
    if el.get("type") == "way":
        line = _line_from_geometry(el.get("geometry") or [])
        if line is not None and len(line.coords) >= 4 and line.coords[0] == line.coords[-1]:
            return Polygon(line.coords)
        if line is not None:
            return line.centroid
    if el.get("type") == "relation":
        outers: list[LineString] = []
        inners: list[LineString] = []
        for member in el.get("members") or []:
            if member.get("type") != "way":
                continue
            line = _line_from_geometry(member.get("geometry") or [])
            if line is not None:
                (inners if member.get("role") == "inner" else outers).append(line)
        outer = _assemble_rings(outers)
        if outer is not None:
            inner = _assemble_rings(inners)
            return outer.difference(inner) if inner is not None else outer
    bounds = el.get("bounds")
    if isinstance(bounds, dict) and {"minlon", "minlat", "maxlon", "maxlat"} <= bounds.keys():
        return Point((float(bounds["minlon"]) + float(bounds["maxlon"])) / 2.0,
                     (float(bounds["minlat"]) + float(bounds["maxlat"])) / 2.0)
    return None


def power_from_overpass(payload: dict[str, Any]) -> list[dict[str, Any]]:
    """Convert ``out geom`` Overpass output to power features.

    Lines (``power`` = line, minor_line, cable) become LineStrings; substations and plants become
    points or polygons. ``voltage_kv`` is the largest value of the ``voltage`` tag in kV (OSM gives
    volts, ``;``-separated per circuit: ``"132000;33000"`` → 132), or null when missing.
    """
    feats: list[dict[str, Any]] = []
    seen: set[str] = set()
    for el in payload.get("elements", []):
        tags = el.get("tags") or {}
        kind = str(tags.get("power") or "")
        if kind not in POWER_LINE_KINDS and kind not in POWER_SITE_KINDS:
            continue
        fid = f"osm-{str(el.get('type', 'x'))[0]}{el.get('id')}"
        if fid in seen:
            continue
        if kind in POWER_LINE_KINDS:
            if el.get("type") != "way":
                continue
            geom: Any = _line_from_geometry(el.get("geometry") or [])
        else:
            geom = _power_site_geometry(el)
        if geom is None or geom.is_empty:
            continue
        if not geom.is_valid:
            geom = shapely.make_valid(geom)
        if geom.geom_type == "Polygon":
            geom = orient(geom, 1.0)
        seen.add(fid)
        props = {
            "kind": kind,
            "name": tags.get("name:en") or tags.get("name"),
            "voltage": tags.get("voltage"),
            "voltage_kv": parse_voltage_kv(tags.get("voltage")),
            "operator": tags.get("operator"),
            "location": tags.get("location"),
            "osm_type": el.get("type"),
            "osm_id": el.get("id"),
            "source": "osm",
        }
        feats.append(_feature(fid, geom, props))
    return feats


def landcover_from_overpass(payload: dict[str, Any]) -> list[dict[str, Any]]:
    """Convert ``out geom`` Overpass output to land-cover polygons with ``land_cover``, ``tag``,
    ``name`` and ``area_m2``.

    Areas are built as for water; the class comes from ``land_cover_of`` (elements with no
    land-cover tag are skipped) and areas under 2,500 m² are dropped.
    """
    feats: list[dict[str, Any]] = []
    seen: set[str] = set()
    for el in payload.get("elements", []):
        tags = el.get("tags") or {}
        found = land_cover_of(tags)
        fid = f"osm-{str(el.get('type', 'x'))[0]}{el.get('id')}"
        if found is None or fid in seen:
            continue
        geom = _area_geometry(el)
        if geom is None:
            continue
        area = _approx_area_m2(geom)
        if area < MIN_LANDCOVER_AREA_M2:
            continue
        seen.add(fid)
        props = {
            "land_cover": found[0],
            "tag": found[1],
            "name": tags.get("name:en") or tags.get("name"),
            "area_m2": round(area, 0),
            "osm_type": el.get("type"),
            "osm_id": el.get("id"),
            "source": "osm",
        }
        feats.append(_feature(fid, geom, props))
    return feats


def perimeters_query(bbox: Sequence[float]) -> str:
    """Overpass QL for aerodrome boundaries (ways and relations) with full geometry."""
    return _overpass_header(bbox) + 'wr["aeroway"="aerodrome"];out geom;'


def _codes(row: dict[str, Any]) -> set[str]:
    return {str(row.get(k) or "").strip().upper() for k in ("ident", "icao_code", "gps_code")} - {""}


def perimeters_from_overpass(payload: dict[str, Any], aerodromes: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """Aerodrome boundary polygons matched to OurAirports rows (``ident`` property).

    A boundary matches the row whose ident, ICAO or GPS code is its ``icao`` tag, else whose
    IATA code is its ``iata`` tag, else whose reference point it contains. An aerodrome keeps
    the largest boundary that matched it; ``match`` records how (icao, iata or contains).
    """
    from shapely.geometry import Point

    # US boundaries tag faa= rather than icao=; they still match by containing the reference point
    by_icao = {code: row for row in aerodromes for code in _codes(row)}
    by_iata = {str(row.get("iata_code") or "").strip().upper(): row for row in aerodromes}
    by_iata.pop("", None)
    points = [(row, Point(float(row["longitude_deg"]), float(row["latitude_deg"]))) for row in aerodromes]
    best: dict[str, tuple[float, dict[str, Any]]] = {}
    for el in payload.get("elements", []):
        tags = el.get("tags") or {}
        if tags.get("aeroway") != "aerodrome":
            continue
        geom = _assembly_geometry(el)
        if geom is None or geom.is_empty or geom.geom_type not in ("Polygon", "MultiPolygon"):
            continue
        if not geom.is_valid:
            geom = shapely.make_valid(geom)
            if geom.geom_type not in ("Polygon", "MultiPolygon"):
                continue
        row, how = by_icao.get(str(tags.get("icao") or "").strip().upper()), "icao"
        if row is None:
            row, how = by_iata.get(str(tags.get("iata") or "").strip().upper()), "iata"
        if row is None:
            row = next((r for r, pt in points if geom.contains(pt)), None)
            how = "contains"
        if row is None:
            continue
        ident = str(row["ident"]).strip().upper()
        area = _approx_area_m2(geom)
        if ident in best and best[ident][0] >= area:
            continue
        geom = orient(geom, 1.0) if geom.geom_type == "Polygon" else shapely.MultiPolygon([orient(g, 1.0) for g in geom.geoms])
        best[ident] = (area, _feature(f"osm-{str(el.get('type', 'x'))[0]}{el.get('id')}", geom, {
            "ident": ident, "match": how, "name": tags.get("name:en") or tags.get("name"),
            "osm_type": el.get("type"), "osm_id": el.get("id"), "source": "osm"}))
    return [feature for _, feature in sorted(best.values(), key=lambda t: t[1]["properties"]["ident"])]


def _feet_to_m(value: str | None) -> float | None:
    try:
        feet = float(value or "")
    except ValueError:
        return None
    return round(feet * FT_TO_M, 2) if math.isfinite(feet) and feet > 0 else None


_RUNWAY_NUMBER = re.compile(r"^(\d{1,2})[LRC]?$")


def _runway_heading(row: Mapping[str, Any], lon: float, lat: float, year: float) -> float | None:
    """True heading along a runway from its ``le`` end: the published one, else its number (tens
    of degrees magnetic, rounded) turned by the WMM declination at the aerodrome."""
    for end, turn in (("le", 0.0), ("he", 180.0)):
        try:
            return (float(row.get(f"{end}_heading_degT") or "") + turn) % 360.0
        except ValueError:
            pass
    for end, turn in (("le", 0.0), ("he", 180.0)):
        number = _RUNWAY_NUMBER.match((row.get(f"{end}_ident") or "").strip())
        if number and 1 <= int(number[1]) <= 36:
            from airbrief_core.geo.wmm import wmm

            return (int(number[1]) * 10.0 + wmm(lon, lat, 0.0, year).declination_deg + turn) % 360.0
    return None


def runways_from_ourairports(text: str, idents: Iterable[str],
                             positions: Mapping[str, tuple[float, float]] | None = None) -> list[dict[str, Any]]:
    """Open runways of the given aerodromes from OurAirports ``runways.csv``: a line from the
    ``le`` end to the ``he`` end, with ``width_m`` and ``length_m`` (feet converted).

    OurAirports has the ends of few small airfields' runways, but nearly always the runway's
    number and length. With ``positions`` (ident to lon, lat of the reference point) such a runway
    is laid through that point along its heading and marked ``estimated``: good for which way its
    approach sectors point, not for where the airfield's edge is."""
    from pyproj import Geod

    wanted = {i.strip().upper() for i in idents}
    year = datetime.now(UTC).year + 0.5
    geod = Geod(ellps="WGS84")
    feats: list[dict[str, Any]] = []
    for row in csv.DictReader(io.StringIO(text)):
        ident = (row.get("airport_ident") or "").strip().upper()
        if ident not in wanted or (row.get("closed") or "0").strip() == "1":
            continue
        width, length = (_feet_to_m(row.get(k)) for k in ("width_ft", "length_ft"))
        props = {"airport_ident": ident, "le_ident": row.get("le_ident"), "he_ident": row.get("he_ident"),
                 "width_m": width, "length_m": length, "surface": row.get("surface") or None, "source": "ourairports"}
        try:
            ends = [(float(row[f"{e}_longitude_deg"]), float(row[f"{e}_latitude_deg"])) for e in ("le", "he")]
        except (KeyError, TypeError, ValueError):
            centre = (positions or {}).get(ident)
            if centre is None or length is None:
                continue
            heading = _runway_heading(row, centre[0], centre[1], year)
            if heading is None:
                continue
            ends = [geod.fwd(centre[0], centre[1], heading + turn, length / 2.0)[:2] for turn in (180.0, 0.0)]
            props["estimated"] = True
        if ends[0] == ends[1] or not all(math.isfinite(v) for end in ends for v in end):
            continue
        feats.append(_feature(f"runway-{row.get('id') or len(feats)}", LineString(ends), props))
    return feats


def filter_ourairports(text: str, bbox: Sequence[float], margin_deg: float) -> list[dict[str, Any]]:
    """Rows of OurAirports CSV text inside ``bbox`` expanded by ``margin_deg`` (active types only)."""
    min_lon, min_lat, max_lon, max_lat = bbox
    rows: list[dict[str, Any]] = []
    for row in csv.DictReader(io.StringIO(text)):
        if (row.get("type") or "") not in ACTIVE_TYPES:
            continue
        try:
            lat = float(row.get("latitude_deg") or "nan")
            lon = float(row.get("longitude_deg") or "nan")
        except ValueError:
            continue
        if not (math.isfinite(lat) and math.isfinite(lon)):
            continue
        if min_lon - margin_deg <= lon <= max_lon + margin_deg and min_lat - margin_deg <= lat <= max_lat + margin_deg:
            rows.append(row)
    rows.sort(key=lambda r: (r.get("type", ""), r.get("ident", "")))
    return rows


def _us_date(value: Any) -> str | None:
    """``M/D/YYYY`` (the facility map's dates) as ``YYYY-MM-DD``."""
    try:
        return datetime.strptime(str(value).strip(), "%m/%d/%Y").date().isoformat()
    except ValueError:
        return None


def facility_map_zones(features: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    """Pack zones from FAA UAS Facility Map cells (GeoJSON features of ``FAA_UASFM_LAYER_URL``).

    Every cell is controlled airspace (class B, C, D or the surface area of E), where 14 CFR 107.41
    asks for an ATC authorisation at any height. So each cell becomes a yellow zone with the
    restriction ``REQ_AUTHORIZATION``, which needs permission from the ground
    (``analyses.zones.needs_permission``), and the cell's ceiling: the most the FAA may authorise
    there without further coordination, 0 where any height needs it. Raises ``ValueError`` for a
    ceiling in a unit other than feet.
    """
    from shapely.geometry import shape

    from airbrief_core.io.geozones import zone_properties
    from airbrief_core.models.common import UserZone

    zones: list[dict[str, Any]] = []
    for feat in features:
        props = feat.get("properties") or {}
        ceiling_ft = props.get("CEILING")
        if not feat.get("geometry") or isinstance(ceiling_ft, bool) or not isinstance(ceiling_ft, int | float):
            continue
        if str(props.get("UNIT") or "").strip().lower() not in ("feet", "ft"):
            raise ValueError(f"facility map cell {props.get('OBJECTID')} gives its ceiling in '{props.get('UNIT')}', not feet")
        idents = [str(props.get(f"APT{i}_ICAO") or props.get(f"APT{i}_FAAID") or "").strip() for i in range(1, 6)]
        idents = [i for i in idents if i]
        names = [n for n in (str(props.get(f"APT{i}_NAME") or "").strip() for i in range(1, 6)) if n]
        classes = sorted({str(props.get(f"AIRSPACE_{i}") or "").strip() for i in range(1, 6)} - {""})
        effective = _us_date(props.get("MAP_EFF"))
        ceiling_m = round(float(ceiling_ft) * FT_TO_M, 2)
        airspace = f"Class {'/'.join(classes)} airspace" if classes else "Controlled airspace"
        if ceiling_ft > 0:
            limit = (f"facility map ceiling {ceiling_ft:g} ft ({ceiling_m:g} m) AGL, the most the FAA may authorise "
                     "here without further coordination")
        else:
            limit = "facility map ceiling 0 ft: any height here needs further FAA coordination"
        note = (f"{airspace}{' of ' + ', '.join(names) if names else ''}: ATC authorisation needed at any height "
                f"(14 CFR 107.41); {limit}{f' (map of {effective})' if effective else ''}. The map authorises nothing.")
        geom = orient(shape(feat["geometry"]), 1.0)
        zone = UserZone(
            name=f"FAA facility map {ceiling_ft:g} ft: {', '.join(idents) or 'controlled airspace'}"[:120],
            zone="yellow",
            geometry=mapping(geom),
            ceiling_agl_m=ceiling_m,
            note=note,
            restriction="REQ_AUTHORIZATION",
            authority="FAA",
            reason="AIR_TRAFFIC",
        )
        zones.append(_feature(f"uasfm-{props.get('OBJECTID', len(zones))}", geom, {
            **zone_properties(zone), "ceiling_ft": ceiling_ft, "airports": ", ".join(idents) or None,
            "airspace_class": "/".join(classes) or None, "map_effective": effective,
            "faa_globalid": props.get("GLOBALID"), "source": "faa_uasfm"}))
    return zones


def fetch_facility_map(bbox: Sequence[float], say: Say = _say) -> list[dict[str, Any]]:
    """Every FAA UAS Facility Map cell meeting ``bbox``, page by page. Raises ``ValueError`` when the
    service answers with an error or more cells than a national zone file may hold."""
    from airbrief_core.data import fetch
    from airbrief_core.data.sources import facility_map_query_url
    from airbrief_core.io.geozones import TRUSTED_ZONE_LIMITS

    cells: list[dict[str, Any]] = []
    while True:
        page = json.loads(fetch.fetch_bytes(facility_map_query_url(list(bbox), offset=len(cells)), timeout=120, retries=4))
        if not isinstance(page, dict) or "error" in page:
            error = page.get("error") if isinstance(page, dict) else None
            raise ValueError(f"the FAA facility map service answered: {(error or {}).get('message') or page}")
        batch = page.get("features") or []
        cells.extend(batch)
        if len(cells) > TRUSTED_ZONE_LIMITS.zones:
            raise ValueError(f"more than {TRUSTED_ZONE_LIMITS.zones:,} facility map cells in the area")
        if not batch or not (page.get("properties") or {}).get("exceededTransferLimit"):
            return cells
        say(f"[zones] {len(cells)} facility map cells so far")


def facility_map_layer(folder: Path, bbox: Sequence[float], say: Say = _say) -> LayerEntry:
    """Write the FAA UAS Facility Map cells meeting ``bbox`` as the zones layer in ``folder``."""
    src = SOURCES["faa_uasfm"]
    cells = fetch_facility_map(bbox, say)
    zones = facility_map_zones(cells)
    n = _write_geojson(folder / DEFAULT_FILES["zones"], zones)
    dates = [z["properties"]["map_effective"] for z in zones if z["properties"].get("map_effective")]
    fields: dict[str, Any] = {"published": max(dates), "published_from": "MAP_EFF"} if dates else {}
    return _layer(file=DEFAULT_FILES["zones"], source=src.key, licence=src.licence, feature_count=n, zones_in_file=len(cells),
                  provider="FAA", redistributable=True, url=src.url, source_url=src.url,
                  imported_utc=datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"), **fields)


_DOF_KINDS = {
    "T-L TWR": "power_tower",
    "STACK": "chimney",
    "BLDG": "building",
    "BLDG-TWR": "building",
    "CRANE": "crane",
    "WINDMILL": "wind_turbine",
    "CTRL TWR": "control_tower",
    "MET": "met_tower",
}
"""Digital Obstacle File types that have an obstacle kind of their own; any other type becomes its
own name in lower case (``TOWER`` tower, ``UTILITY POLE`` utility_pole)."""


def _dof_kind(dof_type: str) -> str:
    return _DOF_KINDS.get(dof_type) or re.sub(r"[^a-z0-9]+", "_", dof_type.lower()).strip("_") or "obstacle"


def _julian_date(value: str) -> str | None:
    try:
        return datetime.strptime(value.strip(), "%Y%j").date().isoformat()
    except ValueError:
        return None


def read_dof_csv(path: Path) -> Iterable[dict[str, str]]:
    """The rows of the CSV inside the FAA's Daily Digital Obstacle File zip, read as they stream."""

    try:
        archive = zipfile.ZipFile(path)
    except zipfile.BadZipFile as exc:
        raise ValueError(f"{path.name} is not a readable zip ({exc})") from exc
    with archive:
        name = next((n for n in archive.namelist() if n.lower().endswith(".csv")), None)
        if name is None:
            raise ValueError(f"{path.name} holds no CSV file")
        with archive.open(name) as raw:
            yield from csv.DictReader(io.TextIOWrapper(raw, encoding="latin-1", newline=""))


def obstacles_from_dof(rows: Iterable[dict[str, str]], bbox: Sequence[float]) -> list[dict[str, Any]]:
    """Obstacle features of the Digital Obstacle File rows inside ``bbox``: the published height above
    ground (``AGL``, feet) as ``height_m`` with ``height_source`` "published", the top above mean sea
    level as ``amsl_m``, and the file's identifier (``OAS``) as the name. Unverified obstacles (status
    U, whose position and height the FAA has not checked) are kept with ``verified`` false."""
    from shapely.geometry import Point

    min_lon, min_lat, max_lon, max_lat = bbox
    feats: list[dict[str, Any]] = []
    for row in rows:
        try:
            lon, lat, agl_ft = float(row["LONDEC"]), float(row["LATDEC"]), float(row["AGL"])
        except (KeyError, TypeError, ValueError):
            continue
        if not (min_lon <= lon <= max_lon and min_lat <= lat <= max_lat) or not math.isfinite(agl_ft) or agl_ft < 0:
            continue
        oas = (row.get("OAS") or "").strip()
        dof_type = (row.get("TYPE") or "").strip()
        amsl = _feet_to_m(row.get("AMSL"))
        feats.append(_feature(f"dof-{oas or len(feats)}", Point(lon, lat), {
            "kind": _dof_kind(dof_type),
            "height_m": round(agl_ft * FT_TO_M, 2),
            "height_source": "published",
            "name": f"DOF {oas}" if oas else None,
            "amsl_m": amsl,
            "verified": (row.get("VERIFIED STATUS") or "").strip() == "O",
            "dof_type": dof_type,
            "quantity": int(row["QUANTITY"]) if (row.get("QUANTITY") or "").strip().isdigit() else None,
            "lighting": (row.get("LIGHTING") or "").strip() or None,
            "marking": (row.get("MARKING") or "").strip() or None,
            "accuracy": (row.get("ACCURACY") or "").strip() or None,
            "faa_study": (row.get("FAA STUDY") or "").strip() or None,
            "updated": _julian_date(row.get("JDATE") or ""),
            "source": "faa_dof",
        }))
    return feats


def with_dof(folder: Path, entry: LayerEntry | None, dof: list[dict[str, Any]], **fields: Any) -> LayerEntry:
    """The obstacles layer in ``folder`` with ``dof`` as its Digital Obstacle File obstacles: those from
    OpenStreetMap stay, earlier DOF ones are replaced. ``fields`` (where and when the file was read)
    are kept in the layer entry."""
    osm, faa = SOURCES["osm_overpass"], SOURCES["faa_dof"]
    path = folder / DEFAULT_FILES["obstacles"]
    others: list[dict[str, Any]] = []
    if entry is not None and path.exists():
        others = [f for f in json.loads(path.read_text(encoding="utf-8")).get("features", [])
                  if (f.get("properties") or {}).get("source") != "faa_dof"]
    n = _write_geojson(path, [*others, *dof])
    info = entry.model_dump(exclude={"sha256"}) if entry is not None else {}
    info.update(fields)
    info.update(file=DEFAULT_FILES["obstacles"], feature_count=n, dof_feature_count=len(dof))
    if entry is not None and entry.source.startswith(osm.key):
        info.update(source=f"{osm.key}+{faa.key}", licence=f"{osm.licence}; {faa.licence}")
    else:
        info.update(source=faa.key, licence=faa.licence)
    return _layer(**info)


def dof_layer(folder: Path, entry: LayerEntry | None, bbox: Sequence[float], cache: Path, say: Say = _say) -> LayerEntry:
    """Read the FAA's Daily Digital Obstacle File (downloaded once a day into ``cache``) and put the
    obstacles inside ``bbox`` in the obstacles layer in ``folder`` (see :func:`with_dof`)."""
    from airbrief_core.data import fetch

    src = SOURCES["faa_dof"]
    zipped = cache / "DAILY_DOF_CSV.zip"
    # the file changes every day; one copy serves the packs built the same day
    stale = not zipped.exists() or time.time() - zipped.stat().st_mtime > 86_400
    fetch.download(src.url, zipped, timeout=300, retries=4, overwrite=stale)
    dof = obstacles_from_dof(read_dof_csv(zipped), bbox)
    say(f"[dof] {len(dof)} obstacles of the Digital Obstacle File in the area")
    downloaded = datetime.fromtimestamp(zipped.stat().st_mtime, UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    return with_dof(folder, entry, dof, dof_url=src.url, dof_downloaded_utc=downloaded)


def geoid_layer(bbox: Sequence[float], path: Path) -> LayerEntry:
    """Copy the EGM2008 nodes over ``bbox`` (two more on every side) to ``path``."""
    from airbrief_core.data import fetch

    src = SOURCES["egm2008"]
    result = fetch.read_remote_window(src.url, (bbox[0], bbox[1], bbox[2], bbox[3]), margin_px=2)
    # The CDN file is EPSG:4979 (3D WGS 84); its horizontal axes are those of EPSG:4326.
    _write_geotiff(path, result.array, result.transform, DEM_NODATA, description="geoid height", units="m")
    return _layer(file=DEFAULT_FILES["geoid"], source=src.key, licence=src.licence, units="m", model="EGM2008",
                  resolution_deg=abs(float(result.transform.a)), url=src.url, source_url=src.url,
                  min_m=round(float(result.array.min()), 2), max_m=round(float(result.array.max()), 2))


def basemap_layer(source: str, bbox: Sequence[float], path: Path, max_zoom: int, say: Say = _say) -> LayerEntry:
    """Cut the basemap of ``bbox`` out of a Protomaps build (``source``: its URL, or "latest")."""
    url = latest_build_url() if source == "latest" else source
    say(f"[basemap] extract from {url}")
    info = extract_basemap(url, bbox, path, max_zoom=max_zoom, say=say)
    src = SOURCES["protomaps"]
    return _layer(file=DEFAULT_FILES["basemap"], source=src.key, licence=src.licence, url=url, source_url=url, **info)


def _put_layer(root: Path, key: str, build: Callable[[DataPackManifest, Path], LayerEntry], credit: str) -> DataPackManifest:
    manifest = DataPackManifest.model_validate_json((root / MANIFEST_NAME).read_text(encoding="utf-8"))
    if manifest.synthetic:
        raise ValueError(f"'{manifest.name}' is the synthetic pack; it has its own {key} layer")
    # written beside the pack's file first, so a failed download leaves the old layer in place
    partial = root / f".{DEFAULT_FILES[key]}.partial"
    try:
        entry = build(manifest, partial)
        os.replace(partial, root / DEFAULT_FILES[key])
    finally:
        partial.unlink(missing_ok=True)
    attribution = [*manifest.attribution, *([credit] if credit not in manifest.attribution else [])]
    write_manifest(root, manifest.model_copy(update={"layers": {**manifest.layers, key: entry}, "attribution": attribution}))
    return seal_pack(root)


def add_geoid(root: Path) -> DataPackManifest:
    """Give the real pack at ``root`` the EGM2008 geoid grid of its area, then seal it."""
    return _put_layer(root, "geoid", lambda m, path: geoid_layer(m.bbox, path), SOURCES["egm2008"].attribution)


def add_basemap(root: Path, source: str, max_zoom: int, say: Say = _say) -> DataPackManifest:
    """Give the real pack at ``root`` a basemap of its area (see :func:`basemap_layer`), then seal it."""
    return _put_layer(root, "basemap", lambda m, path: basemap_layer(source, m.bbox, path, max_zoom, say),
                      SOURCES["protomaps"].attribution)


def fetch_label_assets(packs: Path, say: Say = _say) -> Path:
    """Fetch the fonts and sprites of the offline map's place names into ``packs/.basemap-assets``,
    once for all the packs there (the API serves them). Returns that folder."""
    from concurrent.futures import ThreadPoolExecutor
    from urllib.parse import quote

    from airbrief_core.data import fetch

    final = packs / LABEL_ASSETS_DIR
    if (final / "complete").is_file():
        return final
    base = SOURCES["protomaps_assets"].url
    files = [f"fonts/{font}/{start}-{start + 255}.pbf" for font in LABEL_FONTS for start in range(0, 65536, 256)]
    files += [f"sprites/v4/{flavor}{scale}.{ext}" for flavor in ("light", "dark") for scale in ("", "@2x")
              for ext in ("json", "png")]
    files.append("fonts/OFL.txt")
    partial = packs / f"{LABEL_ASSETS_DIR}.partial"
    shutil.rmtree(partial, ignore_errors=True)

    def get(rel: str) -> None:
        data = fetch.fetch_bytes(f"{base}/{quote(rel)}", timeout=60, max_bytes=8 * 1024 * 1024)
        dest = partial / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(data)

    say(f"[labels] {len(files)} font and sprite files from {base}")
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(get, files))
    fetched = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    (partial / "complete").write_text(json.dumps({"source": base, "files": len(files), "fetched_utc": fetched}) + "\n",
                                      encoding="utf-8")
    # an incomplete folder from an older run goes; the new one takes its place whole
    shutil.rmtree(final, ignore_errors=True)
    os.replace(partial, final)
    return final


def _labels_after_basemap(packs: Path) -> None:
    try:
        fetch_label_assets(packs)
        _say("[labels] done")
    except (AirBriefError, OSError, ValueError, RuntimeError) as exc:
        # the map works without place names
        _say(f"[labels] FAILED: {exc}; the offline map shows no place names until --label-assets works")


# @relation(LLR-BLD-002, scope=function)
def build_region_pack(
    region: str | Region,
    dest: Path,
    *,
    lite: bool = False,
    name: str | None = None,
    basemap: str | None = "latest",
    basemap_zoom: int = BASEMAP_MAX_ZOOM,
    skip: Iterable[str] = (),
    say: Say = _say,
) -> tuple[Path, dict[str, bool]]:
    """Download real data for a region into ``dest/<name>``.

    Every layer is attempted independently; failures are reported and the pack is written
    with the layers that succeeded. ``basemap`` is the Protomaps build to cut the basemap from
    (its URL, or "latest"); None leaves the basemap out. Returns ``(pack_dir, {layer: ok})``. A
    region in a country under FAA rules (``FAA_ISO3``) also gets the FAA UAS Facility Map as its
    zones (``zones``; the layer is left out when the map can't be read, never written empty), the
    FAA Digital Obstacle File in its obstacles (``dof``) and the ``faa_part107`` rules. Layers
    in ``skip`` (``SKIPPABLE``) are left out of the pack; they don't count as failed.
    """
    from airbrief_core.data import fetch
    from airbrief_core.data.sources import copernicus_tiles_for_bbox

    reg = REGIONS[region] if isinstance(region, str) else region
    skipped = set(skip)
    run: dict[str, int] = {}
    us = reg.iso3 in FAA_ISO3
    uk = reg.iso3 == "GBR"
    national = reg.iso3 if reg.iso3 in NATIONAL_ZONE_FILES else None
    pack_name = name or (f"{reg.name}-lite" if lite else reg.name)
    dest = Path(dest)
    cache = dest / ".cache"
    cache.mkdir(parents=True, exist_ok=True)
    final, work = _prepare_dir(dest, pack_name)
    bbox = reg.bbox
    layers: dict[str, LayerEntry] = {}
    attribution: list[str] = []
    status: dict[str, bool] = {}
    aerodrome_rows: list[dict[str, Any]] = []

    def attempt(key: str, fn: Callable[[], LayerEntry], layer: str | None = None) -> None:
        # ``layer``: the manifest layer fn writes when it isn't ``key`` (the DOF goes into the obstacles)
        if key in skipped:
            say(f"[{key}] skipped")
            return
        say(f"[{key}] ...")
        try:
            entry = fn()
            layers[layer or key] = entry
            status[key] = True
            count = None if layer else entry.model_dump().get("feature_count")
            say(f"[{key}] done" + (f" ({count} features)" if count is not None else ""))
        except (AirBriefError, OSError, ValueError, KeyError, RuntimeError) as exc:
            status[key] = False
            message = exc.message if isinstance(exc, AirBriefError) else str(exc)
            say(f"[{key}] FAILED: {message}")

    def aerodromes() -> LayerEntry:
        src = SOURCES["ourairports"]
        csv_path = fetch.download(src.url, cache / "airports.csv", timeout=120, retries=4)
        rows = filter_ourairports(csv_path.read_text(encoding="utf-8-sig"), bbox, reg.aerodrome_margin_deg)
        aerodrome_rows.extend(rows)
        n = write_aerodromes_csv(work / DEFAULT_FILES["aerodromes"], rows)
        attribution.append(src.attribution)
        return _layer(file=DEFAULT_FILES["aerodromes"], source=src.key, licence=src.licence,
                          feature_count=n, margin_deg=reg.aerodrome_margin_deg, url=src.url)

    def dem() -> LayerEntry:
        src = SOURCES["copernicus_glo90" if lite else "copernicus_glo30"]
        urls = copernicus_tiles_for_bbox(bbox, lite=lite)
        say(f"[dem] reading {len(urls)} Copernicus tile(s) windowed over HTTPS")
        result = fetch.read_remote_mosaic(urls, bbox, nodata=DEM_NODATA)
        if not np.any(result.array != np.float32(DEM_NODATA)):
            raise ValueError("DEM window contains only nodata")
        _write_geotiff(work / DEFAULT_FILES["dem"], result.array, result.transform, DEM_NODATA,
                       description="elevation", units="m")
        attribution.append(src.attribution)
        return _layer(file=DEFAULT_FILES["dem"], source=src.key, licence=src.licence, units="m",
                          vertical_datum="EGM2008 (≈ AMSL)", resolution_deg=abs(float(result.transform.a)),
                          tiles=[u.rsplit("/", 1)[-1] for u in result.sources],
                          missing_tiles=[u.rsplit("/", 1)[-1] for u in result.missing])

    def population() -> LayerEntry:
        assert reg.iso3 is not None
        src = worldpop_source(reg.iso3)
        try:
            result = fetch.read_remote_mosaic([src.url], bbox, nodata=POP_NODATA)
        except AirBriefError as exc:
            say(f"[population] windowed read failed ({exc.message}); downloading the full file")
            local = fetch.download(src.url, cache / src.url.rsplit("/", 1)[-1], timeout=300, retries=5)
            result = fetch.read_remote_mosaic([str(local)], bbox, nodata=POP_NODATA)
        arr = np.where(result.array < 0, np.float32(POP_NODATA), result.array).astype(np.float32)
        _write_geotiff(work / DEFAULT_FILES["population"], arr, result.transform, POP_NODATA,
                       description="population", units="people/pixel")
        attribution.append(src.attribution)
        valid = arr[arr != np.float32(POP_NODATA)]
        return _layer(file=DEFAULT_FILES["population"], source=src.key, licence=src.licence,
                          units="people/pixel", resolution_deg=abs(float(result.transform.a)),
                          total_people=round(float(valid.sum()), 0) if valid.size else 0.0, url=src.url)

    def perimeters() -> LayerEntry:
        if not aerodrome_rows:
            raise ValueError("no aerodromes to match boundaries to")
        m = reg.aerodrome_margin_deg
        wide = (bbox[0] - m, bbox[1] - m, bbox[2] + m, bbox[3] + m)
        return _osm_layer("aerodrome_perimeters", wide, work, attribution, say, query=perimeters_query,
                          convert=lambda payload: perimeters_from_overpass(payload, aerodrome_rows), run=run)

    def runways() -> LayerEntry:
        src = SOURCES["ourairports_runways"]
        csv_path = fetch.download(src.url, cache / "runways.csv", timeout=120, retries=4)
        positions = {str(r["ident"]).strip().upper(): (float(r["longitude_deg"]), float(r["latitude_deg"]))
                     for r in aerodrome_rows}
        feats = runways_from_ourairports(csv_path.read_text(encoding="utf-8-sig"), positions, positions)
        n = _write_geojson(work / DEFAULT_FILES["runways"], feats)
        attribution.append(src.attribution)
        return _layer(file=DEFAULT_FILES["runways"], source=src.key, licence=src.licence, feature_count=n,
                      units="m", url=src.url, source_url=src.url)

    def osm_layer(key: str) -> LayerEntry:
        return _osm_layer(key, bbox, work, attribution, say, basemap=work / DEFAULT_FILES["basemap"], run=run)

    def dof() -> LayerEntry:
        entry = dof_layer(work, layers.get("obstacles"), bbox, cache, say)
        attribution.append(SOURCES["faa_dof"].attribution)
        return entry

    def facility_map() -> LayerEntry:
        entry = facility_map_layer(work, bbox, say)
        attribution.append(SOURCES["faa_uasfm"].attribution)
        return entry

    def uk_zones() -> LayerEntry:
        entry = nats_zones_layer(work, bbox, say)
        attribution.append(SOURCES["nats_uas"].attribution)
        return entry

    def national_zones() -> LayerEntry:
        assert national is not None
        entry = national_zones_layer(work, bbox, national, say)
        attribution.append(SOURCES[NATIONAL_ZONE_FILES[national][0]].attribution)
        return entry

    def geoid() -> LayerEntry:
        entry = geoid_layer(bbox, work / DEFAULT_FILES["geoid"])
        attribution.append(SOURCES["egm2008"].attribution)
        return entry

    def base() -> LayerEntry:
        assert basemap is not None
        entry = basemap_layer(basemap, bbox, work / DEFAULT_FILES["basemap"], basemap_zoom, say)
        attribution.append(SOURCES["protomaps"].attribution)
        return entry

    try:
        attempt("aerodromes", aerodromes)
        attempt("dem", dem)
        attempt("geoid", geoid)
        if reg.iso3 is None:
            say("[population] skipped: no --iso3 given, so the pack has no population layer")
        else:
            attempt("population", population)
        if basemap is not None:
            attempt("basemap", base)
        attempt("obstacles", lambda: osm_layer("obstacles"))
        if us:
            attempt("dof", dof, layer="obstacles")
        attempt("pois", lambda: osm_layer("pois"))
        attempt("water", lambda: osm_layer("water"))
        attempt("assemblies", lambda: osm_layer("assemblies"))
        attempt("power", lambda: osm_layer("power"))
        attempt("landcover", lambda: osm_layer("landcover"))
        attempt("aerodrome_perimeters", perimeters)
        attempt("runways", runways)
        if us:
            attempt("zones", facility_map)
        elif uk:
            attempt("zones", uk_zones)
        elif national:
            attempt("zones", national_zones)
        else:
            _write_geojson(work / DEFAULT_FILES["zones"], [])
            layers["zones"] = _layer(file=DEFAULT_FILES["zones"], source="user", licence="", feature_count=0,
                                     note="Add restricted areas as polygons with name, zone, ceiling_agl_m")
            status["zones"] = True

        rules = country_profile(reg.iso3)
        if rules is None:
            say(f"Note: no rule set for {reg.iso3 or 'this area'} yet: checks here default to DGCA 2021 (India); "
                "choose one with --seal <pack> --rule-profile")
        manifest = DataPackManifest(
            name=pack_name,
            version="1",
            created_utc=datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
            synthetic=False,
            bbox=list(bbox),
            layers=layers,
            attribution=attribution,
            description=f"{reg.title}{' (lite)' if lite else ''}: {reg.description}",
            region=reg.name,
            rule_profile=rules,
        )
        write_manifest(work, seal_manifest(work, manifest))
        return _swap_in(work, final), status
    except BaseException:
        shutil.rmtree(work, ignore_errors=True)
        raise


# kinds in the basemap's water layer that are not open water
_BASEMAP_NOT_WATER = {"swimming_pool", "fountain", "reef"}


def water_from_basemap(path: Path, bbox: Sequence[float]) -> list[dict[str, Any]]:
    """Water polygons from a pack's Protomaps basemap (its ``water`` layer), for when Overpass is
    down: the tiles' pieces joined again, small bodies dropped as for Overpass water. No names."""
    pieces = [g for props, g in basemap_areas(path, bbox, "water") if props.get("kind") not in _BASEMAP_NOT_WATER]
    feats: list[dict[str, Any]] = []
    for i, geom in enumerate(shapely.get_parts(shapely.unary_union(pieces)) if pieces else []):
        if geom.geom_type != "Polygon" or _approx_area_m2(geom) < MIN_WATER_AREA_M2:
            continue
        feats.append(_feature(f"basemap-water-{i}", geom, {"kind": "water", "name": None, "source": "protomaps"}))
    return feats


def landcover_from_basemap(path: Path, bbox: Sequence[float]) -> list[dict[str, Any]]:
    """Land-cover polygons from a pack's Protomaps basemap (its ``landuse`` layer): a ``kind`` is
    read as the OSM tag of that name (``wood`` as natural=wood, ``park`` as leisure=park) and
    classed by ``land_cover_of``; kinds it doesn't know are left out, as Overpass never asks for
    them."""
    by_tag: dict[tuple[str, str], list[Any]] = {}
    for props, geom in basemap_areas(path, bbox, "landuse"):
        kind = props.get("kind")
        found = land_cover_of({"natural": kind, "landuse": kind, "leisure": kind}) if isinstance(kind, str) else None
        if found is not None:
            by_tag.setdefault(found, []).append(geom)
    feats: list[dict[str, Any]] = []
    for (land_cover, tag), pieces in by_tag.items():
        for i, geom in enumerate(shapely.get_parts(shapely.unary_union(pieces))):
            area = _approx_area_m2(geom)
            if geom.geom_type != "Polygon" or area < MIN_LANDCOVER_AREA_M2:
                continue
            props = {"land_cover": land_cover, "tag": tag, "name": None, "area_m2": round(area, 0), "source": "protomaps"}
            feats.append(_feature(f"basemap-{tag.replace('=', '-')}-{i}", geom, props))
    return feats


BASEMAP_FALLBACK: dict[str, Callable[[Path, Sequence[float]], list[dict[str, Any]]]] = {
    "water": water_from_basemap,
    "landcover": landcover_from_basemap,
}
"""The OSM layers a pack's own basemap can stand in for when Overpass doesn't answer."""


def _quarters(bbox: Sequence[float]) -> list[tuple[float, float, float, float]]:
    min_lon, min_lat, max_lon, max_lat = bbox
    mid_lon, mid_lat = (min_lon + max_lon) / 2, (min_lat + max_lat) / 2
    return [(min_lon, min_lat, mid_lon, mid_lat), (mid_lon, min_lat, max_lon, mid_lat),
            (min_lon, mid_lat, mid_lon, max_lat), (mid_lon, mid_lat, max_lon, max_lat)]


def _overpass_timeout(bbox: Sequence[float]) -> float:
    """Seconds to wait on each mirror for the whole area: a small area answers in well under a
    minute when Overpass is well, a 2° × 2° city can take the full four minutes."""
    w, s, e, n = (float(v) for v in bbox)
    return min(240.0, 120.0 + 240.0 * max(0.0, (e - w) * (n - s)))


def _overpass_payload(
    key: str,
    bbox: Sequence[float],
    say: Say,
    query: Callable[[Sequence[float]], str] | None = None,
    run: dict[str, int] | None = None,
) -> tuple[dict[str, Any], str]:
    """Overpass output for the OSM layer ``key`` over ``bbox``. When every mirror fails on the
    whole area (busy servers time out on a dense city) it is asked for again in four quarters,
    and elements that reach into several come back once. ``run`` is shared by the layers of one
    build: once a layer got no answer, the next ones get one quick try without quarters, and
    after two layers in a row got none, Overpass is not asked again (a success resets both)."""
    from airbrief_core.data import fetch

    failures = run.get("overpass_failures", 0) if run is not None else 0
    if failures >= 2:
        raise DataPackError("fetch_failed", "Overpass did not answer for the last two layers of this run")
    query = query or OSM_LAYERS[key][0]
    try:
        if failures:
            payload, endpoint = fetch.overpass_query(query(bbox), timeout=60, rounds=1)
        else:
            payload, endpoint = fetch.overpass_query(query(bbox), timeout=_overpass_timeout(bbox), rounds=1)
        if run is not None:
            run["overpass_failures"] = 0
        return payload, endpoint
    except DataPackError as exc:
        if failures:
            assert run is not None
            run["overpass_failures"] = failures + 1
            raise
        say(f"[{key}] {exc.message}; asking for the area in four parts")
    elements: dict[tuple[str, int], dict[str, Any]] = {}
    base, endpoint = "", ""
    try:
        for part in _quarters(bbox):
            # one quick round: a quarter that times out too means the servers are down, not busy
            payload, endpoint = fetch.overpass_query(query(part), timeout=90, rounds=1)
            for el in payload.get("elements", []):
                elements[(el["type"], el["id"])] = el
            base = base or str((payload.get("osm3s") or {}).get("timestamp_osm_base", ""))
    except DataPackError:
        if run is not None:
            run["overpass_failures"] = run.get("overpass_failures", 0) + 1
        raise
    if run is not None:
        run["overpass_failures"] = 0
    return {"elements": list(elements.values()), "osm3s": {"timestamp_osm_base": base}}, endpoint


def _osm_layer(
    key: str,
    bbox: Sequence[float],
    folder: Path,
    attribution: list[str],
    say: Say,
    basemap: Path | None = None,
    *,
    query: Callable[[Sequence[float]], str] | None = None,
    convert: Callable[[dict[str, Any]], list[dict[str, Any]]] | None = None,
    run: dict[str, int] | None = None,
    from_basemap: bool = False,
) -> LayerEntry:
    """Write the OSM layer ``key`` into ``folder``: from Overpass (``query`` and ``convert`` default
    to its ``OSM_LAYERS`` pair), else (water and land cover) from the pack's ``basemap``.
    ``from_basemap`` goes to the basemap without asking Overpass (it is down, or you are offline)."""
    fallback = BASEMAP_FALLBACK.get(key)
    usable = fallback is not None and basemap is not None and basemap.is_file()
    try:
        if from_basemap and usable:
            raise DataPackError("fetch_failed", "--from-basemap")
        payload, endpoint = _overpass_payload(key, bbox, say, query, run)
    except DataPackError as exc:
        if not usable:
            raise
        assert fallback is not None and basemap is not None
        say(f"[{key}] Overpass not asked or did not answer ({exc.message}); reading it from the pack's basemap")
        n = _write_geojson(folder / DEFAULT_FILES[key], fallback(basemap, bbox))
        src = SOURCES["protomaps"]
        if src.attribution not in attribution:
            attribution.append(src.attribution)
        return _layer(file=DEFAULT_FILES[key], source=src.key, licence=src.licence, feature_count=n,
                      from_basemap=True, note="Read from the pack's basemap tiles, not from Overpass")
    src = SOURCES["osm_overpass"]
    first = overpass_endpoints()[0]
    if endpoint != first:
        say(f"[{key}] served by {overpass_label(endpoint)}, not {overpass_label(first)}")
    n = _write_geojson(folder / DEFAULT_FILES[key], (convert or OSM_LAYERS[key][1])(payload))
    if src.attribution not in attribution:
        attribution.append(src.attribution)
    return _layer(file=DEFAULT_FILES[key], source=src.key, licence=src.licence, feature_count=n,
                  osm_base=str((payload.get("osm3s") or {}).get("timestamp_osm_base", "")),
                  source_url=overpass_label(endpoint))


def refetch_osm_layers(
    root: Path, keys: Sequence[str] | None = None, say: Say = _say, from_basemap: bool = False
) -> tuple[DataPackManifest, dict[str, bool]]:
    """Query the OpenStreetMap layers ``keys`` again for the real pack at ``root``, write them in
    place and seal the pack. Without ``keys``: the OSM layers its manifest lacks. The Digital
    Obstacle File obstacles of a US pack stay in its obstacles layer."""
    manifest = DataPackManifest.model_validate_json((root / MANIFEST_NAME).read_text(encoding="utf-8"))
    if manifest.synthetic:
        raise ValueError(f"'{manifest.name}' is the synthetic pack; it has no OpenStreetMap layers to fetch")
    if keys is None:
        keys = [k for k in OSM_LAYERS if k not in manifest.layers]
    unknown = sorted(set(keys) - set(OSM_LAYERS))
    if unknown:
        raise ValueError(f"not OpenStreetMap layers: {', '.join(unknown)} (choose from {', '.join(OSM_LAYERS)})")
    layers = dict(manifest.layers)
    attribution = list(manifest.attribution)
    status: dict[str, bool] = {}
    run: dict[str, int] = {}
    try:
        for key in keys:
            say(f"[{key}] ...")
            try:
                old = layers.get(key)
                dof = _dof_features(root) if key == "obstacles" else []
                basemap = root / DEFAULT_FILES["basemap"] if "basemap" in layers else None
                layers[key] = _osm_layer(key, manifest.bbox, root, attribution, say, basemap=basemap, run=run,
                                         from_basemap=from_basemap)
                if dof and old is not None:
                    kept = {k: v for k, v in old.model_dump().items() if k.startswith("dof_")}
                    layers[key] = with_dof(root, layers[key], dof, **kept)
                status[key] = True
                say(f"[{key}] done ({layers[key].model_dump().get('feature_count')} features)")
            except (AirBriefError, OSError, ValueError, KeyError, RuntimeError) as exc:
                status[key] = False
                say(f"[{key}] FAILED: {exc.message if isinstance(exc, AirBriefError) else exc}")
    finally:
        # a layer already rewritten must be sealed, or the API refuses the whole pack
        write_manifest(root, manifest.model_copy(update={"layers": layers, "attribution": attribution}))
        sealed = seal_pack(root)
    return sealed, status


def _dof_features(root: Path) -> list[dict[str, Any]]:
    path = root / DEFAULT_FILES["obstacles"]
    if not path.exists():
        return []
    feats = json.loads(path.read_text(encoding="utf-8")).get("features", [])
    return [f for f in feats if (f.get("properties") or {}).get("source") == "faa_dof"]


def refetch_dof(root: Path, cache: Path, say: Say = _say) -> DataPackManifest:
    """Read the FAA Digital Obstacle File again into the obstacles layer of the pack at ``root``
    (its OpenStreetMap obstacles stay), then seal the pack."""
    manifest = DataPackManifest.model_validate_json((root / MANIFEST_NAME).read_text(encoding="utf-8"))
    layers = dict(manifest.layers)
    layers["obstacles"] = dof_layer(root, layers.get("obstacles"), manifest.bbox, cache, say)
    attribution = list(manifest.attribution)
    if SOURCES["faa_dof"].attribution not in attribution:
        attribution.append(SOURCES["faa_dof"].attribution)
    write_manifest(root, manifest.model_copy(update={"layers": layers, "attribution": attribution}))
    return seal_pack(root)


def seal_pack(root: Path) -> DataPackManifest:
    """Record the current SHA-256 of every layer file of the pack at ``root`` in its manifest."""
    manifest = DataPackManifest.model_validate_json((root / MANIFEST_NAME).read_text(encoding="utf-8"))
    sealed = seal_manifest(root, manifest)
    write_manifest(root, sealed)
    return sealed


def _is_url(src: str) -> bool:
    return re.match(r"^https?://", src, re.I) is not None


class ZoneFile(NamedTuple):
    """A national zone file as read by :func:`read_zone_file`."""

    fmt: str
    features: list[dict[str, Any]]
    meta: dict[str, str]
    """What the file says about itself (``geozone_metadata``): ``published``, ``published_from``, ``provider``."""


def read_zone_file(src: str) -> ZoneFile:
    """The format (``ed269``, ``ed318`` or ``aixm``), the zones as features, and what the file says
    about itself, of a zone file: a path or a URL to the JSON, or to a zip with one JSON inside
    (ENAIRE publishes those), or to the UK's AIXM 5.1 UAS restrictions (NATS's zip, or its XML),
    read as ED-269 (``airbrief_core.io.aixm``).

    The zones are read the way an uploaded zone file is: the zip with the upload's guards, then the
    same adapters, but with the higher limits for a publisher's file (``TRUSTED_ZONE_LIMITS``: a
    national file can hold tens of thousands of zones). Raises ``ValueError`` (or an
    ``AirBriefError``) when it can't be read.
    """
    import tempfile

    from airbrief_core.data import fetch
    from airbrief_core.io.geozones import TRUSTED_ZONE_LIMITS, detect_geozone_format, geozone_features, geozone_metadata
    from airbrief_core.io.ingest import IngestLimits, safe_extract_zip

    try:
        data = fetch.fetch_bytes(src, timeout=180) if _is_url(src) else Path(src).read_bytes()
    except OSError as exc:
        raise ValueError(exc.strerror or str(exc)) from exc
    if data[:2] == b"PK":
        with tempfile.TemporaryDirectory() as tmp:
            archive = Path(tmp) / "zones.zip"
            archive.write_bytes(data)
            files = safe_extract_zip(archive, Path(tmp) / "files", IngestLimits())
            found = [p for p in files if p.suffix.lower() in (".json", ".geojson")]
            if not found:
                # NATS's zip: the dataset, plus its export-filter.xml and a .sha256
                found = [p for p in files if p.suffix.lower() == ".xml" and p.name != "export-filter.xml"]
            if len(found) != 1:
                raise ValueError(f"the zip should hold one .json, .geojson or AIXM .xml file, found {len(found)}")
            data = found[0].read_bytes()
            name = found[0].name
    else:
        name = src.split("?", 1)[0].rsplit("/", 1)[-1] if _is_url(src) else Path(src).name
    if data.lstrip()[:1] == b"<":
        from airbrief_core.io.aixm import aixm_to_ed269

        day = re.search(r"(20\d{2})(\d{2})(\d{2})", name)
        doc = aixm_to_ed269(data, published=f"{day[1]}-{day[2]}-{day[3]}" if day else None)
        return ZoneFile("aixm", geozone_features(doc, "ed269", TRUSTED_ZONE_LIMITS), geozone_metadata(doc, name))
    doc = json.loads(data.decode("utf-8-sig"))
    fmt = detect_geozone_format(doc)
    if fmt is None:
        raise ValueError("it is not an ED-269 JSON or ED-318 GeoJSON zone file")
    return ZoneFile(fmt, geozone_features(doc, fmt, TRUSTED_ZONE_LIMITS), geozone_metadata(doc, name))


def _zones_in(bbox: Sequence[float], zones: ZoneFile) -> list[dict[str, Any]]:
    """The zones of ``zones`` reaching into ``bbox``, crossed rings repaired."""
    from shapely.geometry import box, shape

    from airbrief_core.geo.validity import polygonal_part, repair

    area = box(*bbox)
    kept: list[dict[str, Any]] = []
    for feat in zones.features:
        geom, _ = repair(shape(feat["geometry"]))
        geom = polygonal_part(geom)
        if geom is not None and geom.intersects(area):
            kept.append(_feature(str(len(kept)), geom, feat["properties"]))
    return kept


def nats_uas_url(today: date | None = None) -> tuple[str, str]:
    """The NATS UAS restrictions file (AIXM 5.1 zip) in force on ``today``, and its AIRAC date
    (``YYYY-MM-DD``), from NATS's digital datasets page, which lists the current and the next cycle."""
    from urllib.parse import urljoin

    from airbrief_core.data import fetch

    page = fetch.fetch_bytes(NATS_DATASETS_URL, timeout=60, max_bytes=4 * 1024 * 1024).decode("utf-8", "replace")
    files = {day: urljoin(NATS_DATASETS_URL, href) for href, day in
             re.findall(r'href="([^"]*UAS_AREA_1/EG_UAS_FR_DS_AREA1_FULL_(\d{8})_XML\.zip)"', page)}
    now = (today or datetime.now(UTC).date()).strftime("%Y%m%d")
    in_force = [day for day in files if day <= now]
    if not in_force:
        raise DataPackError("fetch_failed", "the NATS datasets page lists no UAS restrictions file in force")
    day = max(in_force)
    return files[day], f"{day[:4]}-{day[4:6]}-{day[6:]}"


def nats_zones_layer(folder: Path, bbox: Sequence[float], say: Say = _say) -> LayerEntry:
    """Write the UK AIP ENR 5.1 UAS restrictions reaching into ``bbox`` (NATS's dataset of the
    AIRAC cycle in force, fetched now) as the zones layer in ``folder``. NATS's terms forbid passing
    the dataset on in its original form, so the layer says ``redistributable: false``."""
    src = SOURCES["nats_uas"]
    url, airac = nats_uas_url()
    say(f"[zones] NATS UAS restrictions, AIRAC {airac}")
    zones = read_zone_file(url)
    n = _write_geojson(folder / DEFAULT_FILES["zones"], _zones_in(bbox, zones))
    # the dataset's issue date is the AIRAC date, so "published" says which cycle the pack holds
    fields: dict[str, Any] = {"provider": "NATS", "published": airac, **zones.meta}
    return _layer(file=DEFAULT_FILES["zones"], source=src.key, licence=src.licence, feature_count=n,
                  zones_in_file=len(zones.features), redistributable=False, url=url,
                  imported_utc=datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"), **fields)


def refetch_nats_zones(root: Path, say: Say = _say) -> tuple[DataPackManifest, int]:
    """Fetch the NATS UAS restrictions of the cycle in force now into the zones layer of the UK pack
    at ``root`` and seal it. Returns the sealed manifest and the number of zones kept."""
    manifest = DataPackManifest.model_validate_json((root / MANIFEST_NAME).read_text(encoding="utf-8"))
    layers = dict(manifest.layers)
    layers["zones"] = nats_zones_layer(root, manifest.bbox, say)
    attribution = [a for a in manifest.attribution if not a.startswith("Zones: ")]
    attribution.append(SOURCES["nats_uas"].attribution)
    write_manifest(root, manifest.model_copy(update={"layers": layers, "attribution": attribution}))
    return seal_pack(root), int(layers["zones"].model_dump()["feature_count"])


def national_zone_url(key: str) -> str:
    """Where the national zone file ``key`` is now. The IAA names each issue's file after its
    date, so its page is read for the link."""
    src = SOURCES[key]
    if key != "iaa_uas":
        return src.url
    import html
    from urllib.parse import urljoin

    from airbrief_core.data import fetch

    page = fetch.fetch_bytes(src.url, timeout=60, max_bytes=4 * 1024 * 1024).decode("utf-8", "replace")
    link = re.search(r'href="([^"]+\.geojson[^"]*)"', page)
    if link is None:
        raise DataPackError("fetch_failed", "the IAA page links no UAS zones file")
    return urljoin(src.url, html.unescape(link.group(1)))


def national_zones_layer(folder: Path, bbox: Sequence[float], iso3: str, say: Say = _say) -> LayerEntry:
    """Write the zones of the country's own files (``NATIONAL_ZONE_FILES``) reaching into ``bbox``
    as the zones layer in ``folder``. The layer names the country, so ``--refetch --layers zones``
    reads the files again, and may be passed on only when every file's terms allow it."""
    keys = NATIONAL_ZONE_FILES[iso3]
    kept: list[dict[str, Any]] = []
    urls: list[str] = []
    total = 0
    first: ZoneFile | None = None
    for key in keys:
        say(f"[zones] {SOURCES[key].title}")
        url = national_zone_url(key)
        zones = read_zone_file(url)
        kept += _zones_in(bbox, zones)
        total += len(zones.features)
        urls.append(url)
        first = first or zones
    assert first is not None
    for i, feat in enumerate(kept):
        feat["id"] = str(i)  # each file's zones are numbered from 0
    n = _write_geojson(folder / DEFAULT_FILES["zones"], kept)
    extra: dict[str, Any] = {"urls": urls} if len(urls) > 1 else {}
    return _layer(file=DEFAULT_FILES["zones"], source=first.fmt, licence=SOURCES[keys[0]].attribution.removeprefix("Zones: "),
                  feature_count=n, zones_in_file=total, redistributable=all(k in PASSABLE_ZONE_FILES for k in keys),
                  url=urls[0], national=iso3, imported_utc=datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
                  **extra, **first.meta)


def refetch_national_zones(root: Path, iso3: str, say: Say = _say) -> tuple[DataPackManifest, int, int]:
    """Read the country's zone files into the zones layer of the pack at ``root`` again and seal it.
    Returns the sealed manifest, the zones kept and the zones in the files."""
    manifest = DataPackManifest.model_validate_json((root / MANIFEST_NAME).read_text(encoding="utf-8"))
    layers = dict(manifest.layers)
    layers["zones"] = national_zones_layer(root, manifest.bbox, iso3, say)
    attribution = [a for a in manifest.attribution if not a.startswith("Zones: ")]
    attribution.append(SOURCES[NATIONAL_ZONE_FILES[iso3][0]].attribution)
    write_manifest(root, manifest.model_copy(update={"layers": layers, "attribution": attribution}))
    info = layers["zones"].model_dump()
    return seal_pack(root), int(info["feature_count"]), int(info["zones_in_file"])


def add_zones(root: Path, zones: ZoneFile, src: str, credit: str = "", *,
              redistributable: bool = False) -> tuple[DataPackManifest, int]:
    """Replace the zones layer of the pack at ``root`` with the zones (from :func:`read_zone_file`)
    that reach into the pack's area, with crossed rings repaired, then seal the pack.

    ``src`` is recorded in the layer; ``credit`` names the publisher and its terms in the layer and
    the pack's attribution; ``redistributable`` says whether those terms let the pack be passed on
    (CC0, open use with the source named). Returns the sealed manifest and the number of zones kept.
    """
    manifest = DataPackManifest.model_validate_json((root / MANIFEST_NAME).read_text(encoding="utf-8"))
    kept = _zones_in(manifest.bbox, zones)
    total = len(zones.features)
    n = _write_geojson(root / DEFAULT_FILES["zones"], kept)
    fields: dict[str, Any] = {"source": zones.fmt, "licence": credit, "feature_count": n, "zones_in_file": total,
                              "imported_utc": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
                              "redistributable": redistributable, **zones.meta}
    if _is_url(src):
        fields["url"] = src
    else:
        fields["file_name"] = Path(src).name
    layers = dict(manifest.layers)
    layers["zones"] = _layer(file=DEFAULT_FILES["zones"], **fields)
    attribution = [a for a in manifest.attribution if not a.startswith("Zones: ")]
    if credit:
        attribution.append(f"Zones: {credit}")
    write_manifest(root, manifest.model_copy(update={"layers": layers, "attribution": attribution}))
    return seal_pack(root), n


OSM_LAYERS: dict[str, tuple[Callable[[Sequence[float]], str], Callable[[dict[str, Any]], list[dict[str, Any]]]]] = {
    "obstacles": (obstacles_query, obstacles_from_overpass),
    "pois": (pois_query, pois_from_overpass),
    "water": (water_query, water_from_overpass),
    "assemblies": (assemblies_query, assemblies_from_overpass),
    "power": (power_query, power_from_overpass),
    "landcover": (landcover_query, landcover_from_overpass),
}
"""The layers a region pack takes from Overpass, with their query and converter."""


def _default_dest() -> Path:
    return Path(os.environ.get("DATAPACK_DIR") or "data/datapacks")


def _parse_args(argv: Sequence[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="python -m seed.datapack",
        description="Build an AirBrief data pack from free sources, or a deterministic synthetic pack.",
    )
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--region", choices=sorted(REGIONS), help="Download real data for a predefined region.")
    mode.add_argument("--bbox", metavar="MIN_LON,MIN_LAT,MAX_LON,MAX_LAT",
                      help="Download real data for any area of at most 2 x 2 degrees (needs --name). West of "
                           "Greenwich write --bbox=-122.5,37.35,-122.0,37.7: argparse reads a leading minus as an option.")
    mode.add_argument("--synthetic", action="store_true", help="Build the deterministic offline demo pack.")
    mode.add_argument("--seal", type=Path, metavar="PACK_DIR",
                      help="Record new layer hashes in an existing pack after editing a layer (e.g. zones.geojson).")
    mode.add_argument("--refetch", type=Path, metavar="PACK_DIR",
                      help="Fetch OpenStreetMap layers of a real pack again (default: the ones its build missed), then seal it.")
    parser.add_argument("--skip", help="--bbox or --region: comma-separated layers to leave out, e.g. "
                                       "basemap,population (" + ", ".join(SKIPPABLE) + "). See docs/data-guide.md.")
    mode.add_argument("--export", type=Path, metavar="PACK_DIR",
                      help="Zip a pack to pass on: airbrief-pack-<name>.zip and its .sha256 into --out, once every "
                           "layer's licence is checked to allow it (docs/data-guide.md).")
    mode.add_argument("--install", metavar="ZIP_OR_URL",
                      help="Install a pack zip made by --export, a file or an https URL (a release asset), into --dest.")
    parser.add_argument("--out", type=Path, default=None, metavar="DIR", help="--export: where the zip goes (default: here).")
    parser.add_argument("--sha256", metavar="HEX",
                        help="--install: the zip's SHA-256 (default: the .sha256 file beside it, when there is one).")
    mode.add_argument("--label-assets", action="store_true",
                      help="Fetch the fonts and sprites the offline map's place names need into --dest, once for "
                           "all its packs (done with every basemap; this is for packs built before).")
    parser.add_argument("--from-basemap", action="store_true",
                        help="--refetch: take water and landcover from the pack's own basemap without asking "
                             "Overpass (it is down, or you are offline).")
    parser.add_argument("--overpass", metavar="URL",
                        help="With --bbox, --region or --refetch: an Overpass server to ask before the public "
                             "ones, https (a paid one may carry its key in the path) or http on this machine. "
                             "Default: $OVERPASS_URL. The pack names it by its host only.")
    parser.add_argument("--layers", help="--refetch: comma-separated layers, e.g. pois,water; zones reads "
                                         "the zone file again from the URL it came from (a US pack's: the FAA "
                                         "facility map), dof the FAA Digital Obstacle File.")
    parser.add_argument("--zones", metavar="FILE_OR_URL",
                        help="With --bbox, --region or --seal: put the zones of a national ED-269 or ED-318 file "
                             "(JSON, or a zip with one) that reach into the pack's area in its zones layer.")
    parser.add_argument("--zones-credit", default="", metavar="TEXT",
                        help="--zones: the publisher and its terms, for the pack's attribution.")
    parser.add_argument("--rule-profile", choices=sorted(ZONE_RULE_PROFILES),
                        help="With --bbox, --region or --seal: the airspace rules analyses in the pack's area default "
                             "to (e.g. eu_open for a European pack with its national zone file). Default: from the country, "
                             "faa_part107 (US), eu_open (EU, Switzerland), nz_part101 (New Zealand), dgca_2021 "
                             "(India); else none, and checks use dgca_2021.")
    parser.add_argument("--zones-redistributable", action="store_true",
                        help="--zones: the publisher's terms let the pack be passed on (CC0, open use with "
                             "the source named). Recorded in the pack; off by default.")
    parser.add_argument("--basemap", metavar="URL|latest|none",
                        help="The Protomaps PMTiles build to cut the offline basemap from (default for --bbox and "
                             "--region: latest); with --seal, add or replace the pack's basemap.")
    parser.add_argument("--basemap-zoom", type=int, default=BASEMAP_MAX_ZOOM, choices=range(0, 16), metavar="0-15",
                        help=f"--basemap: the deepest zoom of the extract (default {BASEMAP_MAX_ZOOM}; each level "
                             "about doubles the size).")
    parser.add_argument("--geoid", action="store_true",
                        help="With --seal: add the EGM2008 geoid grid to a pack built without one.")
    parser.add_argument("--lite", action="store_true", help="Region packs: use the 3 arc-second (GLO-90) DEM.")
    parser.add_argument("--name", help="Pack name (default: 'demo' for --synthetic, the region name otherwise).")
    parser.add_argument("--dest", type=Path, default=None, help="Parent directory (default: $DATAPACK_DIR or data/datapacks).")
    parser.add_argument("--iso3", help="--bbox packs: the country (ISO 3166-1 alpha-3, e.g. NPL) whose WorldPop "
                                       "file gives the population layer; without it the pack has none. USA (or a US "
                                       "territory: PRI, GUM, VIR, ASM, MNP) adds the FAA UAS Facility Map as zones, "
                                       "the FAA Digital Obstacle File to the obstacles and the faa_part107 rules; "
                                       "GBR adds the UK AIP ENR 5.1 UAS restrictions (NATS) as zones and the "
                                       "uk_caa rules; CHE, LUX, IRL and ESP add their authority's own zone files "
                                       "(with --refetch --layers zones: the country whose files to read).")
    args = parser.parse_args(argv)
    if args.synthetic and args.lite:
        parser.error("--lite applies to --region and --bbox packs only")
    if args.iso3 is not None and args.bbox is None and args.refetch is None:
        parser.error("--iso3 applies to --bbox packs, and to --refetch for a pack without its country's zones")
    if args.layers is not None and args.refetch is None:
        parser.error("--layers applies to --refetch only")
    if args.zones is not None and (args.synthetic or args.refetch is not None):
        parser.error("--zones applies to --bbox, --region and --seal only")
    if args.zones_credit and args.zones is None:
        parser.error("--zones-credit needs --zones")
    if args.zones_redistributable and args.zones is None:
        parser.error("--zones-redistributable needs --zones")
    if args.rule_profile is not None and (args.synthetic or args.refetch is not None):
        parser.error("--rule-profile applies to --bbox, --region and --seal only")
    if args.basemap is not None and (args.synthetic or args.refetch is not None):
        parser.error("--basemap applies to --bbox, --region and --seal only")
    if args.seal is not None and args.basemap == "none":
        parser.error("--seal --basemap needs a build: latest or a URL")
    if args.basemap not in (None, "latest", "none") and not _is_url(args.basemap):
        parser.error("--basemap must be latest, none or an http(s) URL of a .pmtiles file")
    if args.out is not None and args.export is None:
        parser.error("--out applies to --export only")
    if args.sha256 is not None and args.install is None:
        parser.error("--sha256 applies to --install only")
    if args.geoid and args.seal is None:
        parser.error("--geoid applies to --seal only (--bbox and --region packs always get the geoid)")
    if args.overpass is not None and args.bbox is None and args.region is None and args.refetch is None:
        parser.error("--overpass applies to --bbox, --region and --refetch only")
    own = args.overpass or os.environ.get("OVERPASS_URL", "")
    if own.strip():
        try:
            check_overpass_url(own)
        except ValueError as exc:
            parser.error(f"--overpass/OVERPASS_URL: {exc}")
    if args.bbox is not None:
        if not args.name:
            parser.error("--bbox needs --name (the pack's name)")
        try:
            args.bbox = check_region_bbox([float(v) for v in args.bbox.split(",")])
            if args.iso3 is not None:
                worldpop_url(args.iso3)
        except ValueError as exc:
            parser.error(f"--bbox/--iso3: {exc}")
    return args


def region_for_bbox(name: str, bbox: tuple[float, float, float, float], iso3: str | None) -> Region:
    """A one-off region for ``--bbox`` (checked by :func:`~airbrief_core.data.sources.check_region_bbox`)."""
    w, s_, e, n = bbox
    return Region(
        name=name,
        title=f"Area {name}",
        bbox=bbox,
        description=f"Built from --bbox {w:g},{s_:g},{e:g},{n:g}" + (f" ({iso3.upper()})." if iso3 else "."),
        iso3=iso3.upper() if iso3 else None,
    )


def refetch_facility_map(root: Path, say: Say = _say) -> tuple[DataPackManifest, int]:
    """Read the FAA UAS Facility Map cells of the pack at ``root`` again into its zones layer and
    seal the pack. Returns the sealed manifest and the number of cells."""
    manifest = DataPackManifest.model_validate_json((root / MANIFEST_NAME).read_text(encoding="utf-8"))
    layers = dict(manifest.layers)
    layers["zones"] = facility_map_layer(root, manifest.bbox, say)
    attribution = [a for a in manifest.attribution if not a.startswith("Zones: ")]
    attribution.append(SOURCES["faa_uasfm"].attribution)
    write_manifest(root, manifest.model_copy(update={"layers": layers, "attribution": attribution}))
    return seal_pack(root), int(layers["zones"].model_dump()["feature_count"])


def refetch_zones(root: Path, iso3: str | None = None) -> tuple[DataPackManifest, int, int]:
    """Read the zones layer of the pack at ``root`` again from the URL it was imported from, with
    the same credit and terms. Returns the sealed manifest, the zones kept and the zones in the file.
    A pack under FAA rules whose zones are the facility map, or that has none because its build
    could not read it, gets the facility map again. Raises ``ValueError`` when the layer came from
    a local file or there is none."""
    manifest = DataPackManifest.model_validate_json((root / MANIFEST_NAME).read_text(encoding="utf-8"))
    entry = manifest.layers.get("zones")
    info = entry.model_dump() if entry is not None else {}
    if info.get("source") == "faa_uasfm" or (entry is None and manifest.rule_profile == "faa_part107"):
        sealed, n = refetch_facility_map(root)
        return sealed, n, n
    if info.get("source") == "nats_uas" or (entry is None and manifest.rule_profile == "uk_caa"):
        # each AIRAC cycle has its own file name: look up the one in force, not the stored URL
        sealed, n = refetch_nats_zones(root)
        return sealed, n, int(sealed.layers["zones"].model_dump().get("zones_in_file", n))
    # a pack whose zones are its country's files, or whose build couldn't read them (``iso3``)
    national = info.get("national") or (iso3 if entry is None else None)
    if national in NATIONAL_ZONE_FILES:
        return refetch_national_zones(root, national)
    url = info.get("url")
    # a pack from someone else can name any path here, a share on another host included
    if not isinstance(url, str) or not _is_url(url):
        where = f"the local file {info['file_name']}" if info.get("file_name") else "no zone file"
        raise ValueError(f"its zones layer came from {where}; import it again with --seal {root.as_posix()} --zones <file or URL>")
    zones = read_zone_file(url)
    sealed, n = add_zones(root, zones, src=url, credit=info.get("licence") or "",
                          redistributable=bool(info.get("redistributable")))
    return sealed, n, len(zones.features)


def set_rule_profile(root: Path, profile: str) -> None:
    """Name the rule set analyses in the pack's area default to (``rule_profile``). The manifest
    field is not part of the content hash, so the seal stays valid."""
    manifest = DataPackManifest.model_validate_json((root / MANIFEST_NAME).read_text(encoding="utf-8"))
    write_manifest(root, manifest.model_copy(update={"rule_profile": profile}))


def _zone_file_or_exit(src: str) -> ZoneFile:
    try:
        return read_zone_file(src)
    except (AirBriefError, ValueError) as exc:
        raise SystemExit(f"Cannot read zones from {src}: {exc.message if isinstance(exc, AirBriefError) else exc}") from exc


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entry point. Returns the process exit code (1 if any layer failed)."""
    args = _parse_args(argv)
    if args.overpass:
        # fetch.overpass_query reads it, for this run's every layer
        os.environ["OVERPASS_URL"] = args.overpass.strip()
    if args.export is not None:
        try:
            zpath, digest = export_pack(args.export, args.out or Path("."))
        except FileNotFoundError as exc:
            raise SystemExit(f"Cannot export {args.export}: {exc.filename} does not exist") from exc
        except ValueError as exc:
            raise SystemExit(f"Cannot export {args.export}: {exc}") from exc
        _say(f"{zpath.as_posix()}: {zpath.stat().st_size / 1e6:.1f} MB, SHA-256 {digest}")
        return 0
    if args.install is not None:
        packs = args.dest or _default_dest()
        try:
            root, manifest = install_pack(args.install, packs, args.sha256, say=_say)
        except FileNotFoundError as exc:
            raise SystemExit(f"Cannot install {args.install}: {exc.filename} does not exist") from exc
        except (ValueError, zipfile.BadZipFile) as exc:
            raise SystemExit(f"Cannot install {args.install}: {exc}") from exc
        except AirBriefError as exc:
            raise SystemExit(f"Cannot install {args.install}: {exc.message}") from exc
        _say(f"Data pack '{manifest.name}' installed in {root.as_posix()}: content SHA-256 {manifest.content_sha256}")
        if "basemap" in manifest.layers and not manifest.synthetic:
            _labels_after_basemap(packs)
        return 0
    if args.label_assets:
        folder = fetch_label_assets(args.dest or _default_dest())
        _say(f"Place-name fonts and sprites in {folder.as_posix()}")
        return 0
    # read the zone file first, so a bad one fails before a long download
    zones = _zone_file_or_exit(args.zones) if args.zones is not None else None

    def put_zones(root: Path, zones: ZoneFile) -> DataPackManifest:
        sealed, n = add_zones(root, zones, src=args.zones, credit=args.zones_credit,
                              redistributable=args.zones_redistributable)
        when = f", published {zones.meta['published']}" if "published" in zones.meta else ""
        _say(f"[zones] {n} of {len(zones.features)} zones from {args.zones}{when}")
        return sealed

    if args.seal is not None:
        try:
            if args.rule_profile is not None:
                set_rule_profile(args.seal, args.rule_profile)
            if args.geoid:
                add_geoid(args.seal)
                _say("[geoid] EGM2008 grid added")
            if args.basemap is not None:
                add_basemap(args.seal, args.basemap, args.basemap_zoom)
                _say("[basemap] added")
                _labels_after_basemap(args.seal.parent)
            sealed = seal_pack(args.seal) if zones is None else put_zones(args.seal, zones)
        except FileNotFoundError as exc:
            raise SystemExit(f"Cannot seal {args.seal}: {exc.filename} does not exist") from exc
        except (AirBriefError, ValueError) as exc:
            raise SystemExit(f"Cannot update {args.seal}: {exc.message if isinstance(exc, AirBriefError) else exc}") from exc
        _say(f"Data pack '{sealed.name}' sealed: content SHA-256 {sealed.content_sha256}")
        return 0
    if args.refetch is not None:
        keys = [k.strip() for k in args.layers.split(",") if k.strip()] if args.layers else None
        done: DataPackManifest | None = None
        if keys is not None and "zones" in keys:
            keys.remove("zones")
            try:
                done, n, total = refetch_zones(args.refetch, args.iso3.upper() if args.iso3 else None)
            except FileNotFoundError as exc:
                raise SystemExit(f"Cannot refetch {args.refetch}: {exc.filename} does not exist") from exc
            except (AirBriefError, ValueError) as exc:
                raise SystemExit(f"Cannot refetch the zones of {args.refetch}: "
                                 f"{exc.message if isinstance(exc, AirBriefError) else exc}") from exc
            _say(f"[zones] {n} of {total} zones")
        if keys is not None and "dof" in keys:
            keys.remove("dof")
            try:
                done = refetch_dof(args.refetch, args.refetch.parent / ".cache")
            except FileNotFoundError as exc:
                raise SystemExit(f"Cannot refetch {args.refetch}: {exc.filename} does not exist") from exc
            except (AirBriefError, ValueError) as exc:
                raise SystemExit(f"Cannot refetch the Digital Obstacle File of {args.refetch}: "
                                 f"{exc.message if isinstance(exc, AirBriefError) else exc}") from exc
        if done is not None and not keys:
            _say(f"Data pack '{done.name}' sealed: content SHA-256 {done.content_sha256}")
            return 0
        try:
            sealed, fetched = refetch_osm_layers(args.refetch, keys, from_basemap=args.from_basemap)
        except FileNotFoundError as exc:
            raise SystemExit(f"Cannot refetch {args.refetch}: {exc.filename} does not exist") from exc
        except ValueError as exc:
            raise SystemExit(f"Cannot refetch {args.refetch}: {exc}") from exc
        if not fetched:
            _say(f"Data pack '{sealed.name}' has every OpenStreetMap layer; name some with --layers to fetch them again")
        _say(f"Data pack '{sealed.name}' sealed: content SHA-256 {sealed.content_sha256}")
        return 0 if all(fetched.values()) else 1
    dest: Path = args.dest or _default_dest()
    if args.synthetic:
        root = build_synthetic_pack(dest, args.name or "demo")
        _say(f"Synthetic data pack '{root.name}' written to {root.as_posix()}")
        return 0
    region = region_for_bbox(args.name, args.bbox, args.iso3) if args.bbox is not None else args.region
    basemap = None if args.basemap == "none" else args.basemap or "latest"
    skip = [s.strip() for s in (args.skip or "").split(",") if s.strip()]
    unknown = sorted(set(skip) - set(SKIPPABLE))
    if unknown:
        raise SystemExit(f"--skip: cannot leave out {', '.join(unknown)} (choose from {', '.join(SKIPPABLE)})")
    root, status = build_region_pack(region, dest, lite=args.lite, name=args.name, basemap=basemap,
                                     basemap_zoom=args.basemap_zoom, skip=skip)
    if status.get("basemap"):
        _labels_after_basemap(dest)
    if args.rule_profile is not None:
        set_rule_profile(root, args.rule_profile)
    if zones is not None:
        put_zones(root, zones)
    # a layer missing from status was skipped: shown as "–", not as a failure
    osm = [status[k] for k in ("obstacles", "pois", "water") if k in status]
    summary = {
        "dem": status.get("dem"),
        "population": status.get("population"),
        "osm": all(osm) if osm else None,
        "aerodromes": status.get("aerodromes", False),
    }
    if "dof" in status:
        summary["faa"] = status["dof"] and status.get("zones", False)
    marks = " ".join(f"{k} {'–' if ok is None else '✓' if ok else '✗'}" for k, ok in summary.items())
    _say(f"Data pack '{root.name}' ready: {marks}")
    _say(f"Location: {root.as_posix()}")
    missed = [k for k in OSM_LAYERS if status.get(k) is False]
    if missed:
        _say(f"Overpass did not answer for {', '.join(missed)}; try again later with: "
             f"python -m seed.datapack --refetch {root.as_posix()}")
    later = [k for k in ("zones", "dof") if status.get(k) is False]
    if region.iso3 in NATIONAL_ZONE_FILES and "zones" in later:
        # no zones layer, so nothing in the pack says where they come from: name the country
        _say(f"The zones could not be read; try again later with: python -m seed.datapack --refetch {root.as_posix()} "
             f"--layers zones --iso3 {region.iso3}")
    elif later:
        _say(f"{', '.join(later).capitalize()} could not be read; try again later with: "
             f"python -m seed.datapack --refetch {root.as_posix()} --layers {','.join(later)}")
    return 0 if all(status.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
