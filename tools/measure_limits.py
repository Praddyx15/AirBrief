"""Peak memory and time of the heaviest analyses on the largest data pack allowed.

    python tools/measure_limits.py make <dir>          generate the pack (2 by 2 degrees, no download)
    python tools/measure_limits.py run <dir> <kind>    one analysis of the whole pack, at its highest cell limit

Run each kind in a process of its own: the peak is the process'. It stops itself at 3 GB. The results
are recorded in docs/lifecycle/06-design/hld.md, section 5.
"""

from __future__ import annotations

import ctypes
import json
import os
import sys
import threading
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from airbrief_core.data.datapack import (  # noqa: E402
    DEFAULT_FILES,
    DataPackManifest,
    DataPackRegistry,
    LayerEntry,
    seal_manifest,
    write_manifest,
)
from airbrief_core.errors import AirBriefError  # noqa: E402
from airbrief_core.orchestrator import run_analysis_sync  # noqa: E402
from seed.datapack import synthetic_density, synthetic_elevation  # noqa: E402

NAME = "largest"
BBOX = (76.6, 12.0, 78.6, 14.0)
DEM_PIXELS = 7200  # 2 degrees at 1 arc-second, as Copernicus GLO-30
POP_PIXELS = 240  # 2 degrees at 30 arc-seconds, as WorldPop 1 km
LAND_COVER = 120_000
WATER = 10_000
OBSTACLES = 50_000
MAX_BYTES = 3_000_000_000

AREA = {"type": "Polygon", "coordinates": [[[76.61, 12.01], [78.59, 12.01], [78.59, 13.99], [76.61, 13.99], [76.61, 12.01]]]}
RUNS: dict[str, dict[str, Any]] = {
    "airspace": {"geometry": AREA, "h3_resolution": 11, "max_grid_cells": 200_000},
    "ground_risk": {"geometry": AREA, "h3_resolution": 10, "max_cells": 200_000, "volume": {}},
    "evtol_siting": {"geometry": AREA, "h3_resolution": 9, "max_cells": 200_000},
    "evtol_corridor": {"origin": [76.7, 12.1], "destination": [78.5, 13.9], "study_area": AREA, "h3_resolution": 9, "max_cells": 300_000},
}


def _raster(path: Path, pixels: int, values: Any) -> None:
    """Write ``values(lons, lats)`` strip by strip: the whole grid in float64 wouldn't fit beside the rest."""
    import rasterio
    from rasterio.transform import from_origin
    from rasterio.windows import Window

    res = (BBOX[2] - BBOX[0]) / pixels
    lons = BBOX[0] + (np.arange(pixels) + 0.5) * res
    with rasterio.open(path, "w", driver="GTiff", width=pixels, height=pixels, count=1, dtype="float32", crs="EPSG:4326",
                       transform=from_origin(BBOX[0], BBOX[3], res, res), nodata=-9999.0, compress="deflate") as out:
        for row in range(0, pixels, 240):
            lats = BBOX[3] - (np.arange(row, row + 240) + 0.5) * res
            block = values(*np.meshgrid(lons, lats)).astype(np.float32)
            out.write(block, 1, window=Window(0, row, pixels, 240))


def _polygons(count: int, size: float, properties: dict[str, Any], seed: int) -> Iterator[dict[str, Any]]:
    rng = np.random.default_rng(seed)
    angles = np.linspace(0, 2 * np.pi, 20, endpoint=False)
    for lon, lat in zip(rng.uniform(BBOX[0], BBOX[2], count), rng.uniform(BBOX[1], BBOX[3], count), strict=True):
        ring = [[round(float(lon + size * np.cos(a)), 6), round(float(lat + size * np.sin(a)), 6)] for a in angles]
        yield {"type": "Feature", "properties": properties, "geometry": {"type": "Polygon", "coordinates": [[*ring, ring[0]]]}}


def _points(count: int) -> Iterator[dict[str, Any]]:
    rng = np.random.default_rng(3)
    for lon, lat, height in zip(rng.uniform(BBOX[0], BBOX[2], count), rng.uniform(BBOX[1], BBOX[3], count), rng.uniform(10, 120, count), strict=True):
        yield {"type": "Feature", "properties": {"kind": "mast", "height_m": round(float(height), 1)},
               "geometry": {"type": "Point", "coordinates": [round(float(lon), 6), round(float(lat), 6)]}}


def _collection(path: Path, features: Iterator[dict[str, Any]]) -> None:
    with path.open("w", encoding="utf-8") as out:
        out.write('{"type":"FeatureCollection","features":[')
        for i, feature in enumerate(features):
            out.write(("," if i else "") + json.dumps(feature, separators=(",", ":")))
        out.write("]}\n")


def make(dest: Path) -> None:
    root = dest / NAME
    root.mkdir(parents=True)
    _raster(root / DEFAULT_FILES["dem"], DEM_PIXELS, synthetic_elevation)
    _raster(root / DEFAULT_FILES["population"], POP_PIXELS, lambda lon, lat: synthetic_density(lon, lat) * 0.85)
    cover = {"land_cover": "grass", "tag": "landuse=grass", "source": "synthetic"}
    _collection(root / DEFAULT_FILES["landcover"], _polygons(LAND_COVER, 0.002, cover, 1))
    _collection(root / DEFAULT_FILES["water"], _polygons(WATER, 0.002, {"kind": "water"}, 2))
    _collection(root / DEFAULT_FILES["obstacles"], _points(OBSTACLES))
    (root / DEFAULT_FILES["aerodromes"]).write_text("ident,type,name,latitude_deg,longitude_deg,elevation_ft\n", encoding="utf-8")
    keys = ("dem", "population", "landcover", "water", "obstacles", "aerodromes")
    manifest = DataPackManifest(
        name=NAME, version="1", created_utc="2027-01-01T00:00:00Z", synthetic=True, bbox=list(BBOX),
        layers={k: LayerEntry(file=DEFAULT_FILES[k], source="synthetic", licence="MIT") for k in keys},
    )
    write_manifest(root, seal_manifest(root, manifest))
    for key in keys:
        print(f"{key:12} {(root / DEFAULT_FILES[key]).stat().st_size / 1e6:8.1f} MB")


def peak_bytes() -> int:
    """Most memory this process has had resident."""
    if sys.platform != "win32":
        import resource

        peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        return peak if sys.platform == "darwin" else peak * 1024
    counters = (ctypes.c_size_t * 9)()  # PROCESS_MEMORY_COUNTERS: two DWORDs, then PeakWorkingSetSize
    kernel32 = ctypes.WinDLL("kernel32")
    kernel32.GetCurrentProcess.restype = ctypes.c_void_p
    size = ctypes.sizeof(counters)
    kernel32.K32GetProcessMemoryInfo(ctypes.c_void_p(kernel32.GetCurrentProcess()), ctypes.byref(counters), size)
    return int(counters[1])


def _stop_at_limit() -> None:
    while peak_bytes() < MAX_BYTES:
        time.sleep(0.2)
    print(f"stopped: more than {MAX_BYTES / 1e9:g} GB", flush=True)
    os._exit(3)


def run(dest: Path, kind: str) -> None:
    pack = DataPackRegistry(dest).get(NAME)
    if pack is None:
        raise SystemExit(f"no pack in {dest}; run make first")
    threading.Thread(target=_stop_at_limit, daemon=True).start()
    before = peak_bytes()
    started = time.perf_counter()
    try:
        envelope = run_analysis_sync(kind, RUNS[kind], datapack=pack)
    except AirBriefError as exc:
        raise SystemExit(f"{kind}: {exc.code}: {exc.message}") from exc
    seconds = time.perf_counter() - started
    peak = peak_bytes()
    size = len(json.dumps(envelope.result))
    notes = ", ".join(sorted({issue["code"] for issue in envelope.result["issues"]})) or "none"
    print(f"{kind}: {seconds:.0f} s, peak {peak / 1e6:,.0f} MB ({before / 1e6:,.0f} MB before the run), result {size / 1e6:.1f} MB; issues: {notes}")


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "make":
        make(Path(sys.argv[2]))
    elif len(sys.argv) == 4 and sys.argv[1] == "run" and sys.argv[3] in RUNS:
        run(Path(sys.argv[2]), sys.argv[3])
    else:
        sys.exit(f"usage: measure_limits.py make <dir> | run <dir> {{{','.join(RUNS)}}}")
