"""The data pack's ``basemap`` layer: vector map tiles the web map draws without the internet.

* :func:`extract_basemap` cuts a regional extract out of a published PMTiles world build
  (Protomaps, OpenStreetMap data) with HTTP range requests: the directories it needs, then every
  tile that touches the area at each zoom up to ``max_zoom``, fetched in merged ranges. Tiles are
  copied as they are (gzip-compressed Mapbox Vector Tiles), with the build's metadata.
* :func:`synthetic_basemap` writes the demo pack's tiles: its land (the pack's bbox) and its
  invented lakes as Mapbox Vector Tiles with the layer names of the Protomaps basemap ("earth",
  "water"), so one web style draws both.
"""

from __future__ import annotations

import gzip
import json
import math
import struct
import tempfile
from collections.abc import Callable, Iterator, Sequence
from pathlib import Path
from typing import Any

import numpy as np
import shapely
from shapely.geometry import Polygon, box, shape
from shapely.geometry.base import BaseGeometry
from shapely.geometry.polygon import orient

from airbrief_core.data import fetch
from airbrief_core.data.pmtiles import (
    Compression,
    Entry,
    Reader,
    TileType,
    tileid_to_zxy,
    write_archive,
    zxy_to_tileid,
)
from airbrief_core.data.sources import PROTOMAPS_BUILD_TEMPLATE, PROTOMAPS_BUILDS_URL

__all__ = [
    "BASEMAP_MAX_ZOOM",
    "basemap_areas",
    "decode_tile",
    "extract_basemap",
    "latest_build_url",
    "synthetic_basemap",
    "tile_ids_for_bbox",
]

BASEMAP_MAX_ZOOM = 14
"""Default deepest zoom of an extract; the web map overzooms beyond it (z15 would double the size)."""

SYNTHETIC_MAX_ZOOM = 12
MAX_MERCATOR_LAT = 85.0511287798066
_EXTENT = 4096
_BUFFER = 64  # tile units drawn beyond the edge, so neighbouring tiles join without seams
_MERGE_GAP = 256 * 1024  # bytes: fetch the tiles between two wanted ones rather than open a new request
_MAX_RANGE = 16 * 1024 * 1024

Say = Callable[[str], None]


def _tile_x(lon: float, n: int) -> int:
    return min(n - 1, max(0, math.floor((lon + 180.0) / 360.0 * n)))


def _tile_y(lat: float, n: int) -> int:
    phi = math.radians(max(-MAX_MERCATOR_LAT, min(MAX_MERCATOR_LAT, lat)))
    return min(n - 1, max(0, math.floor((1.0 - math.asinh(math.tan(phi)) / math.pi) / 2.0 * n)))


def tile_ids_for_bbox(bbox: Sequence[float], min_zoom: int, max_zoom: int) -> list[int]:
    """Ids of every tile that touches ``bbox`` (lon/lat) from ``min_zoom`` to ``max_zoom``, sorted."""
    min_lon, min_lat, max_lon, max_lat = bbox
    ids: list[int] = []
    for z in range(min_zoom, max_zoom + 1):
        n = 1 << z
        for x in range(_tile_x(min_lon, n), _tile_x(max_lon, n) + 1):
            for y in range(_tile_y(max_lat, n), _tile_y(min_lat, n) + 1):
                ids.append(zxy_to_tileid(z, x, y))
    return sorted(ids)


def latest_build_url() -> str:
    """The newest Protomaps daily build listed in ``builds.json`` (builds are kept for a week)."""
    builds = json.loads(fetch.fetch_bytes(PROTOMAPS_BUILDS_URL, timeout=60, retries=3).decode("utf-8"))
    keys = sorted(str(b["key"]) for b in builds if str(b.get("key", "")).endswith(".pmtiles"))
    if not keys:
        raise ValueError("builds.json lists no PMTiles build")
    return PROTOMAPS_BUILD_TEMPLATE.format(key=keys[-1])


def _ranges(entries: Sequence[Entry]) -> list[tuple[int, int, list[Entry]]]:
    """Requests ``(start, length, entries)`` over the tile data: entries close together share one."""
    groups: list[tuple[int, int, list[Entry]]] = []
    for e in sorted({(e.offset, e.length): e for e in entries}.values(), key=lambda e: e.offset):
        if groups:
            start, length, members = groups[-1]
            end = start + length
            if e.offset - end <= _MERGE_GAP and e.offset + e.length - start <= _MAX_RANGE:
                groups[-1] = (start, max(end, e.offset + e.length) - start, [*members, e])
                continue
        groups.append((e.offset, e.length, [e]))
    return groups


def extract_basemap(
    url: str,
    bbox: Sequence[float],
    dest: Path,
    *,
    max_zoom: int = BASEMAP_MAX_ZOOM,
    say: Say = print,
) -> dict[str, Any]:
    """Write the tiles of the PMTiles archive at ``url`` that touch ``bbox`` up to ``max_zoom`` to
    ``dest``; returns facts for the manifest (zooms, tile counts, bytes, the build's version)."""
    reader = Reader(lambda offset, length: fetch.fetch_range(url, offset, length))
    h = reader.header
    if h.tile_type != TileType.MVT:
        raise ValueError(f"{url} holds {TileType(h.tile_type).name} tiles, not vector tiles")
    top = min(max_zoom, h.max_zoom)
    found: list[tuple[int, Entry]] = []
    for tile_id in tile_ids_for_bbox(bbox, h.min_zoom, top):
        e = reader.entry(tile_id)
        if e is not None:
            found.append((tile_id, e))
    if not found:
        raise ValueError(f"{url} has no tiles in {list(bbox)}")
    groups = _ranges([e for _, e in found])
    total = sum(length for _, length, _ in groups)
    say(f"[basemap] {len(found)} tiles to zoom {top}: {len(groups)} range requests, {total / 1e6:.1f} MB")
    with tempfile.TemporaryFile() as spool:
        where: dict[int, tuple[int, int]] = {}
        done = 0
        for start, length, members in groups:
            block = fetch.fetch_range(url, h.data_offset + start, length)
            for e in members:
                where[e.offset] = (spool.tell(), e.length)
                spool.write(block[e.offset - start:e.offset - start + e.length])
            done += length
            if len(groups) > 20 and done * 10 // total != (done - length) * 10 // total:
                say(f"[basemap] {done / 1e6:.1f} of {total / 1e6:.1f} MB")

        def tiles() -> Iterator[tuple[int, bytes]]:
            for tile_id, e in found:
                pos, length = where[e.offset]
                spool.seek(pos)
                yield tile_id, spool.read(length)

        metadata = reader.metadata()
        metadata["airbrief:extract"] = {"source": url, "bbox": list(bbox), "max_zoom": top}
        written = write_archive(
            dest, tiles(), tile_type=TileType.MVT, tile_compression=Compression(h.tile_compression),
            metadata=metadata, bounds=(bbox[0], bbox[1], bbox[2], bbox[3]), center_zoom=min(top, 10),
        )
    return {
        "format": "pmtiles",
        "tile_type": "mvt",
        "min_zoom": written.min_zoom,
        "max_zoom": written.max_zoom,
        "tiles": written.addressed_tiles,
        "tile_contents": written.tile_contents,
        "size_bytes": dest.stat().st_size,
        "basemap_version": metadata.get("version"),
        "osm_replication_time": metadata.get("planetiler:osm:osmosisreplicationtime"),
    }


# --- Mapbox Vector Tile encoding for the synthetic pack (spec 2.1, protobuf by hand) ---


def _varint(value: int) -> bytes:
    out = bytearray()
    while value >= 0x80:
        out.append((value & 0x7F) | 0x80)
        value >>= 7
    out.append(value)
    return bytes(out)


def _field(number: int, payload: bytes) -> bytes:
    """A length-delimited protobuf field."""
    return _varint(number << 3 | 2) + _varint(len(payload)) + payload


def _zigzag(n: int) -> int:
    return (n << 1) ^ (n >> 31)


def _polygon_commands(geom: BaseGeometry) -> list[int]:
    """MoveTo / LineTo / ClosePath commands of the polygon rings, in integer tile coordinates.

    MVT exterior rings have a positive shoelace area in tile coordinates (clockwise on screen,
    where y grows downwards), interior rings a negative one.
    """
    commands: list[int] = []
    cx = cy = 0
    for part in shapely.get_parts(shapely.get_parts(geom)):
        if part.geom_type != "Polygon" or part.is_empty:
            continue
        poly = orient(part, sign=1.0)
        for ring in [poly.exterior, *poly.interiors]:
            pts: list[tuple[int, int]] = []
            for x, y in list(ring.coords)[:-1]:
                p = (round(x), round(y))
                if not pts or p != pts[-1]:
                    pts.append(p)
            if len(pts) > 1 and pts[0] == pts[-1]:
                pts.pop()
            if len(pts) < 3:
                continue
            commands += [1 | 1 << 3, _zigzag(pts[0][0] - cx), _zigzag(pts[0][1] - cy)]
            cx, cy = pts[0]
            commands.append(2 | (len(pts) - 1) << 3)
            for x, y in pts[1:]:
                commands += [_zigzag(x - cx), _zigzag(y - cy)]
                cx, cy = x, y
            commands.append(7 | 1 << 3)
    return commands


def _layer(name: str, polygons: Sequence[BaseGeometry]) -> bytes | None:
    features = b""
    for i, geom in enumerate(polygons):
        commands = _polygon_commands(geom)
        if commands:
            packed = b"".join(_varint(c) for c in commands)
            features += _field(2, _varint(1 << 3) + _varint(i + 1) + _varint(3 << 3) + _varint(3) + _field(4, packed))
    if not features:
        return None
    return _field(3, _varint(15 << 3) + _varint(2) + _field(1, name.encode("utf-8")) + features
                  + _varint(5 << 3) + _varint(_EXTENT))


def _mercator(geom: BaseGeometry) -> BaseGeometry:
    """Lon/lat to Web Mercator in world units: x and y from 0 to 1, y down."""

    def project(coords: np.ndarray) -> np.ndarray:
        lat = np.radians(np.clip(coords[:, 1], -MAX_MERCATOR_LAT, MAX_MERCATOR_LAT))
        x = (coords[:, 0] + 180.0) / 360.0
        y = (1.0 - np.arcsinh(np.tan(lat)) / np.pi) / 2.0
        return np.column_stack([x, y])

    return shapely.transform(geom, project)


def _in_tile(geom: BaseGeometry, z: int, x: int, y: int) -> BaseGeometry:
    """``geom`` (world units) clipped to tile ``z/x/y`` and its buffer, in tile coordinates."""
    n = 1 << z
    pad = _BUFFER / _EXTENT
    clipped = geom.intersection(box((x - pad) / n, (y - pad) / n, (x + 1 + pad) / n, (y + 1 + pad) / n))
    origin = np.array([x, y], dtype=np.float64)
    return shapely.transform(clipped, lambda c: (c * n - origin) * _EXTENT)


def synthetic_basemap(
    dest: Path, bbox: Sequence[float], water: Sequence[dict[str, Any]], *, max_zoom: int = SYNTHETIC_MAX_ZOOM
) -> dict[str, Any]:
    """Write the synthetic pack's basemap: "earth" over ``bbox`` and the ``water`` features
    (GeoJSON polygons), every tile touching ``bbox`` from zoom 0 to ``max_zoom``. The same inputs
    give the same file."""
    land = _mercator(box(*bbox))
    lakes = [_mercator(shape(f["geometry"])) for f in water]

    def tiles() -> Iterator[tuple[int, bytes]]:
        for tile_id in tile_ids_for_bbox(bbox, 0, max_zoom):
            z, x, y = tileid_to_zxy(tile_id)
            layers = [
                _layer("earth", [_in_tile(land, z, x, y)]),
                _layer("water", [_in_tile(lake, z, x, y) for lake in lakes]),
            ]
            yield tile_id, gzip.compress(b"".join(layer for layer in layers if layer), mtime=0)

    header = write_archive(
        dest, tiles(), tile_type=TileType.MVT, tile_compression=Compression.GZIP,
        metadata={
            "name": "AirBrief synthetic basemap",
            "attribution": "Synthetic demo data generated by AirBrief",
            "vector_layers": [{"id": "earth", "fields": {}}, {"id": "water", "fields": {}}],
        },
        bounds=(bbox[0], bbox[1], bbox[2], bbox[3]), center_zoom=10,
    )
    return {"format": "pmtiles", "tile_type": "mvt", "min_zoom": header.min_zoom, "max_zoom": header.max_zoom,
            "tiles": header.addressed_tiles, "layer_names": ["earth", "water"]}


# Reading polygons back out of a basemap: enough of MVT 2.1 to get water and land cover from a
# pack's own tiles when Overpass is down. Points and lines are skipped.

def _read_varint(buf: bytes, pos: int) -> tuple[int, int]:
    result = shift = 0
    while True:
        b = buf[pos]
        pos += 1
        result |= (b & 0x7F) << shift
        if b < 0x80:
            return result, pos
        shift += 7


def _fields(buf: bytes) -> Iterator[tuple[int, Any]]:
    """(field number, value) of a protobuf message: varints as int, everything else as bytes."""
    pos = 0
    while pos < len(buf):
        key, pos = _read_varint(buf, pos)
        wire = key & 7
        value: Any
        if wire == 0:
            value, pos = _read_varint(buf, pos)
        elif wire == 2:
            n, pos = _read_varint(buf, pos)
            value, pos = buf[pos:pos + n], pos + n
        elif wire in (1, 5):
            n = 8 if wire == 1 else 4
            value, pos = buf[pos:pos + n], pos + n
        else:
            raise ValueError(f"unknown protobuf wire type {wire}")
        yield key >> 3, value


def _packed(buf: bytes) -> list[int]:
    out: list[int] = []
    pos = 0
    while pos < len(buf):
        value, pos = _read_varint(buf, pos)
        out.append(value)
    return out


def _unzigzag(n: int) -> int:
    return (n >> 1) ^ -(n & 1)


def _tag_value(buf: bytes) -> Any:
    for number, value in _fields(buf):
        if number == 1:
            return value.decode("utf-8")
        if number == 2:
            return struct.unpack("<f", value)[0]
        if number == 3:
            return struct.unpack("<d", value)[0]
        if number == 4:
            return value - (1 << 64) if value >= 1 << 63 else value
        if number == 5:
            return value
        if number == 6:
            return _unzigzag(value)
        if number == 7:
            return bool(value)
    return None


def _rings(commands: list[int]) -> list[list[tuple[int, int]]]:
    rings: list[list[tuple[int, int]]] = []
    ring: list[tuple[int, int]] = []
    x = y = i = 0
    while i < len(commands):
        cmd, count = commands[i] & 7, commands[i] >> 3
        i += 1
        if cmd == 7:
            if ring:
                rings.append(ring)
            ring = []
            continue
        for _ in range(count):
            x += _unzigzag(commands[i])
            y += _unzigzag(commands[i + 1])
            i += 2
            if cmd == 1 and ring:
                rings.append(ring)
                ring = []
            ring.append((x, y))
    if ring:
        rings.append(ring)
    return rings


Rings = list[list[tuple[int, int]]]


def decode_tile(data: bytes) -> dict[str, list[tuple[dict[str, Any], int, Rings, int]]]:
    """The features of one (uncompressed) MVT tile by layer name: ``(properties, geometry type,
    rings or lines in tile coordinates, extent)``; geometry type 3 is a polygon."""
    out: dict[str, list[tuple[dict[str, Any], int, Rings, int]]] = {}
    for number, layer in _fields(data):
        if number != 3:
            continue
        name, extent = "", _EXTENT
        keys: list[str] = []
        values: list[Any] = []
        raw: list[bytes] = []
        for n, value in _fields(layer):
            if n == 1:
                name = value.decode("utf-8")
            elif n == 2:
                raw.append(value)
            elif n == 3:
                keys.append(value.decode("utf-8"))
            elif n == 4:
                values.append(_tag_value(value))
            elif n == 5:
                extent = value
        features = out.setdefault(name, [])
        for feature in raw:
            tags: list[int] = []
            gtype, commands = 0, []
            for n, value in _fields(feature):
                if n == 2:
                    tags = _packed(value)
                elif n == 3:
                    gtype = value
                elif n == 4:
                    commands = _packed(value)
            props = {keys[tags[j]]: values[tags[j + 1]] for j in range(0, len(tags) - 1, 2)}
            features.append((props, gtype, _rings(commands), extent))
    return out


def _polygons(rings: Rings) -> list[BaseGeometry]:
    """MVT rings as polygons: a ring with a positive shoelace area starts one, the negative ones
    after it are its holes."""
    groups: list[tuple[list[tuple[int, int]], Rings]] = []
    for ring in rings:
        if len(ring) < 3:
            continue
        area = sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(ring, ring[1:] + ring[:1], strict=True))
        if area > 0:
            groups.append((ring, []))
        elif area < 0 and groups:
            groups[-1][1].append(ring)
    return [shapely.make_valid(Polygon(outer, holes)) for outer, holes in groups]


def basemap_areas(
    path: Path, bbox: Sequence[float], layer: str, zoom: int | None = None
) -> list[tuple[dict[str, Any], BaseGeometry]]:
    """The polygons of ``layer`` in the PMTiles basemap at ``path`` over ``bbox``, in lon/lat with
    their properties, read at ``zoom`` (default: the archive's deepest, at most 13). An area that
    crosses tiles comes back in pieces, one per tile, each cut at its tile's edge."""
    from airbrief_core.data.pmtiles import file_reader

    reader = file_reader(path)
    z = min(reader.header.max_zoom, 13) if zoom is None else zoom
    n = 1 << z
    out: list[tuple[dict[str, Any], BaseGeometry]] = []
    for tile_id in tile_ids_for_bbox(bbox, z, z):
        _, x, y = tileid_to_zxy(tile_id)
        data = reader.tile(z, x, y)
        if data is None:
            continue
        if reader.header.tile_compression == Compression.GZIP:
            data = gzip.decompress(data)
        for props, gtype, rings, extent in decode_tile(data).get(layer, []):
            if gtype != 3:
                continue

            def lonlat(c: np.ndarray, x: int = x, y: int = y, extent: int = extent) -> np.ndarray:
                wx = (x + c[:, 0] / extent) / n
                wy = (y + c[:, 1] / extent) / n
                return np.column_stack([wx * 360.0 - 180.0, np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * wy))))])

            for poly in _polygons(rings):
                piece = poly.intersection(box(0, 0, extent, extent))
                if not piece.is_empty:
                    out.append((props, shapely.transform(piece, lonlat)))
    return out
