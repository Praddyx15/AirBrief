"""PMTiles v3 archives: read through a byte-range function, write from tiles in tile-id order.

The format (https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md, BSD-3) is a 127-byte
header, a root directory, JSON metadata, leaf directories and the tile data. A directory lists
entries ``(tile_id, offset, length, run_length)`` sorted by tile id; an entry with
``run_length = 0`` points to a leaf directory instead of a tile. Tile ids number the tiles of
every zoom level along a Hilbert curve, zoom 0 first. Directories and metadata are compressed with
the archive's ``internal_compression``; tiles keep the compression they were written with.

The data pack's ``basemap`` layer is such an archive: the API serves its bytes with HTTP range
requests and the web map reads it with the ``pmtiles`` JavaScript library.
"""

from __future__ import annotations

import gzip
import hashlib
import json
import struct
import tempfile
from bisect import bisect_right
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from enum import IntEnum
from pathlib import Path
from typing import Any

__all__ = [
    "HEADER_SIZE",
    "Compression",
    "Entry",
    "Header",
    "Reader",
    "TileType",
    "deserialize_directory",
    "file_reader",
    "serialize_directory",
    "tileid_to_zxy",
    "write_archive",
    "zxy_to_tileid",
]

HEADER_SIZE = 127
MAGIC = b"PMTiles"
ROOT_LIMIT = 16_384
"""The header and the root directory must fit in the first 16 KiB (one request for a reader)."""

_HEADER = struct.Struct("<7sB11Q6B4iB2i")


class Compression(IntEnum):
    UNKNOWN = 0
    NONE = 1
    GZIP = 2
    BROTLI = 3
    ZSTD = 4


class TileType(IntEnum):
    UNKNOWN = 0
    MVT = 1
    PNG = 2
    JPEG = 3
    WEBP = 4
    AVIF = 5


@dataclass(frozen=True)
class Entry:
    tile_id: int
    offset: int
    length: int
    run_length: int


@dataclass(frozen=True)
class Header:
    root_offset: int
    root_length: int
    metadata_offset: int
    metadata_length: int
    leaf_offset: int
    leaf_length: int
    data_offset: int
    data_length: int
    addressed_tiles: int
    tile_entries: int
    tile_contents: int
    clustered: bool
    internal_compression: int
    tile_compression: int
    tile_type: int
    min_zoom: int
    max_zoom: int
    bounds: tuple[float, float, float, float]
    center_zoom: int
    center: tuple[float, float]

    # @relation(LLR-RAS-023, scope=function)
    @classmethod
    def parse(cls, data: bytes) -> Header:
        if len(data) < HEADER_SIZE or data[:7] != MAGIC:
            raise ValueError("not a PMTiles archive")
        fields = _HEADER.unpack(data[:HEADER_SIZE])
        if fields[1] != 3:
            raise ValueError(f"PMTiles version {fields[1]} is not supported (only 3)")
        (root_offset, root_length, metadata_offset, metadata_length, leaf_offset, leaf_length,
         data_offset, data_length, addressed, entries, contents) = fields[2:13]
        clustered, internal, tile_compression, tile_type, min_zoom, max_zoom = fields[13:19]
        min_lon, min_lat, max_lon, max_lat, center_zoom, center_lon, center_lat = fields[19:]
        return cls(
            root_offset, root_length, metadata_offset, metadata_length, leaf_offset, leaf_length,
            data_offset, data_length, addressed, entries, contents, bool(clustered), internal,
            tile_compression, tile_type, min_zoom, max_zoom,
            (min_lon / 1e7, min_lat / 1e7, max_lon / 1e7, max_lat / 1e7), center_zoom,
            (center_lon / 1e7, center_lat / 1e7),
        )

    def pack(self) -> bytes:
        e7 = [round(v * 1e7) for v in (*self.bounds, *self.center)]
        return _HEADER.pack(
            MAGIC, 3, self.root_offset, self.root_length, self.metadata_offset, self.metadata_length,
            self.leaf_offset, self.leaf_length, self.data_offset, self.data_length, self.addressed_tiles,
            self.tile_entries, self.tile_contents, int(self.clustered), self.internal_compression,
            self.tile_compression, self.tile_type, self.min_zoom, self.max_zoom, *e7[:4], self.center_zoom, *e7[4:],
        )


def _rotate(n: int, x: int, y: int, rx: int, ry: int) -> tuple[int, int]:
    if ry == 0:
        if rx == 1:
            x, y = n - 1 - x, n - 1 - y
        return y, x
    return x, y


# @relation(LLR-RAS-021, scope=function)
def zxy_to_tileid(z: int, x: int, y: int) -> int:
    """The tile id of tile ``z/x/y``: the tiles of the lower zooms, then the Hilbert index."""
    n = 1 << z
    if not (0 <= x < n and 0 <= y < n):
        raise ValueError(f"tile {z}/{x}/{y} is outside zoom {z}")
    d = 0
    s = n >> 1
    while s:
        rx = 1 if x & s else 0
        ry = 1 if y & s else 0
        d += s * s * ((3 * rx) ^ ry)
        x, y = _rotate(n, x, y, rx, ry)
        s >>= 1
    return ((1 << 2 * z) - 1) // 3 + d


# @relation(LLR-RAS-021, scope=function)
def tileid_to_zxy(tile_id: int) -> tuple[int, int, int]:
    """The inverse of :func:`zxy_to_tileid`."""
    z = 0
    first = 0
    while first + (1 << 2 * z) <= tile_id:
        first += 1 << 2 * z
        z += 1
    t = tile_id - first
    x = y = 0
    s = 1
    while s < 1 << z:
        rx = 1 & (t // 2)
        ry = 1 & (t ^ rx)
        x, y = _rotate(s, x, y, rx, ry)
        x += s * rx
        y += s * ry
        t //= 4
        s *= 2
    return z, x, y


def _write_varint(out: bytearray, value: int) -> None:
    while value >= 0x80:
        out.append((value & 0x7F) | 0x80)
        value >>= 7
    out.append(value)


def _read_varint(buf: bytes, pos: int) -> tuple[int, int]:
    value = shift = 0
    while True:
        byte = buf[pos]
        pos += 1
        value |= (byte & 0x7F) << shift
        if byte < 0x80:
            return value, pos
        shift += 7


# @relation(LLR-RAS-022, scope=function)
def serialize_directory(entries: list[Entry]) -> bytes:
    """Directory bytes before compression: the count, then each column as varints (tile ids as
    deltas; an offset that follows the previous entry's data as 0, others as offset + 1)."""
    out = bytearray()
    _write_varint(out, len(entries))
    last = 0
    for e in entries:
        _write_varint(out, e.tile_id - last)
        last = e.tile_id
    for e in entries:
        _write_varint(out, e.run_length)
    for e in entries:
        _write_varint(out, e.length)
    for i, e in enumerate(entries):
        follows = i > 0 and e.offset == entries[i - 1].offset + entries[i - 1].length
        _write_varint(out, 0 if follows else e.offset + 1)
    return bytes(out)


# @relation(LLR-RAS-022, scope=function)
def deserialize_directory(data: bytes) -> list[Entry]:
    count, pos = _read_varint(data, 0)
    ids: list[int] = []
    last = 0
    for _ in range(count):
        delta, pos = _read_varint(data, pos)
        last += delta
        ids.append(last)
    runs: list[int] = []
    for _ in range(count):
        value, pos = _read_varint(data, pos)
        runs.append(value)
    lengths: list[int] = []
    for _ in range(count):
        value, pos = _read_varint(data, pos)
        lengths.append(value)
    offsets: list[int] = []
    for i in range(count):
        value, pos = _read_varint(data, pos)
        offsets.append(offsets[i - 1] + lengths[i - 1] if value == 0 and i > 0 else value - 1)
    return [Entry(ids[i], offsets[i], lengths[i], runs[i]) for i in range(count)]


def _decompress(data: bytes, compression: int) -> bytes:
    if compression == Compression.GZIP:
        return gzip.decompress(data)
    if compression in (Compression.NONE, Compression.UNKNOWN):
        return data
    raise ValueError(f"PMTiles internal compression {Compression(compression).name} is not supported")


def _compress(data: bytes) -> bytes:
    # mtime=0: the same tiles give the same file
    return gzip.compress(data, compresslevel=9, mtime=0)


class Reader:
    """An archive read through ``get_bytes(offset, length)``: a local file or HTTP range requests.

    Leaf directories are fetched once and kept.
    """

    def __init__(self, get_bytes: Callable[[int, int], bytes]) -> None:
        self._get = get_bytes
        self.header = Header.parse(get_bytes(0, HEADER_SIZE))
        h = self.header
        self._root = self._directory(h.root_offset, h.root_length)
        self._leaves: dict[int, tuple[list[int], list[Entry]]] = {}

    def _directory(self, offset: int, length: int) -> tuple[list[int], list[Entry]]:
        entries = deserialize_directory(_decompress(self._get(offset, length), self.header.internal_compression))
        return [e.tile_id for e in entries], entries

    def metadata(self) -> dict[str, Any]:
        h = self.header
        if h.metadata_length == 0:
            return {}
        raw = _decompress(self._get(h.metadata_offset, h.metadata_length), h.internal_compression)
        value = json.loads(raw.decode("utf-8"))
        return value if isinstance(value, dict) else {}

    def entry(self, tile_id: int) -> Entry | None:
        """The tile entry holding ``tile_id`` (its ``run_length`` may cover more ids), else None."""
        ids, entries = self._root
        for _ in range(4):  # the spec allows leaves of leaves, never deeper in practice
            i = bisect_right(ids, tile_id) - 1
            if i < 0:
                return None
            e = entries[i]
            if e.run_length > 0:
                return e if tile_id < e.tile_id + e.run_length else None
            if e.offset not in self._leaves:
                self._leaves[e.offset] = self._directory(self.header.leaf_offset + e.offset, e.length)
            ids, entries = self._leaves[e.offset]
        return None

    # @relation(LLR-RAS-023, scope=function)
    def tile(self, z: int, x: int, y: int) -> bytes | None:
        """The stored bytes of tile ``z/x/y`` (compressed as ``header.tile_compression``), or None."""
        e = self.entry(zxy_to_tileid(z, x, y))
        if e is None:
            return None
        return self._get(self.header.data_offset + e.offset, e.length)


def file_reader(path: Path) -> Reader:
    """A :class:`Reader` over a local archive."""

    def get_bytes(offset: int, length: int) -> bytes:
        with open(path, "rb") as handle:
            handle.seek(offset)
            return handle.read(length)

    return Reader(get_bytes)


def _directories(entries: list[Entry]) -> tuple[bytes, bytes]:
    """The compressed root directory and leaf directories: one root while it fits, else leaves of
    a growing number of entries until the root of their pointers fits."""
    root = _compress(serialize_directory(entries))
    if HEADER_SIZE + len(root) <= ROOT_LIMIT:
        return root, b""
    leaf_size = 4096
    while True:
        pointers: list[Entry] = []
        leaves = bytearray()
        for start in range(0, len(entries), leaf_size):
            chunk = entries[start:start + leaf_size]
            data = _compress(serialize_directory(chunk))
            pointers.append(Entry(chunk[0].tile_id, len(leaves), len(data), 0))
            leaves += data
        root = _compress(serialize_directory(pointers))
        if HEADER_SIZE + len(root) <= ROOT_LIMIT:
            return root, bytes(leaves)
        leaf_size *= 2


# @relation(LLR-RAS-024, scope=function)
def write_archive(
    path: Path,
    tiles: Iterable[tuple[int, bytes]],
    *,
    tile_type: TileType,
    tile_compression: Compression,
    metadata: dict[str, Any],
    bounds: tuple[float, float, float, float],
    center_zoom: int,
) -> Header:
    """Write ``tiles`` (``(tile_id, stored bytes)`` in ascending tile id order) to ``path``.

    Identical tiles are stored once and consecutive ids with the same bytes become one run, as
    the ocean or open-country tiles of a basemap are. The tile data is spooled to a temporary
    file, so memory holds only the directory.
    """
    entries: list[Entry] = []
    stored: dict[bytes, tuple[int, int]] = {}
    zooms: set[int] = set()
    addressed = 0
    data_length = 0
    last_id = -1
    with tempfile.TemporaryFile() as spool:
        for tile_id, data in tiles:
            if tile_id <= last_id:
                raise ValueError("tiles must come in ascending tile id order")
            last_id = tile_id
            addressed += 1
            zooms.add(tileid_to_zxy(tile_id)[0])
            digest = hashlib.sha256(data).digest()
            if digest not in stored:
                stored[digest] = (data_length, len(data))
                spool.write(data)
                data_length += len(data)
            offset, length = stored[digest]
            prev = entries[-1] if entries else None
            if prev is not None and prev.offset == offset and prev.tile_id + prev.run_length == tile_id:
                entries[-1] = Entry(prev.tile_id, offset, length, prev.run_length + 1)
            else:
                entries.append(Entry(tile_id, offset, length, 1))
        if not entries:
            raise ValueError("an archive needs at least one tile")
        root, leaves = _directories(entries)
        meta = _compress(json.dumps(metadata, separators=(",", ":"), sort_keys=True).encode("utf-8"))
        root_offset = HEADER_SIZE
        metadata_offset = root_offset + len(root)
        leaf_offset = metadata_offset + len(meta)
        data_offset = leaf_offset + len(leaves)
        header = Header(
            root_offset, len(root), metadata_offset, len(meta), leaf_offset, len(leaves), data_offset,
            data_length, addressed, len(entries), len(stored), True, Compression.GZIP, tile_compression,
            tile_type, min(zooms), max(zooms), bounds, center_zoom,
            ((bounds[0] + bounds[2]) / 2.0, (bounds[1] + bounds[3]) / 2.0),
        )
        path.parent.mkdir(parents=True, exist_ok=True)
        spool.seek(0)
        with open(path, "wb") as out:
            out.write(header.pack())
            out.write(root)
            out.write(meta)
            out.write(leaves)
            while chunk := spool.read(1 << 20):
                out.write(chunk)
    return header
