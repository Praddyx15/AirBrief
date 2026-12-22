"""PMTiles archives (airbrief_core.data.pmtiles) and the basemap layer (seed.basemap).

Tile ids: the values of the PMTiles reference implementations' tests (zoom 0 is id 0, zoom 1
ids 1–4 along the Hilbert curve, 12/3423/1763 is 19,078,479).
"""

from __future__ import annotations

import gzip
from collections.abc import Iterator
from pathlib import Path

import numpy as np
import pytest
import shapely
from shapely.geometry import Polygon

from airbrief_core.data import DataPack
from airbrief_core.data.pmtiles import (
    Compression,
    Entry,
    Header,
    TileType,
    deserialize_directory,
    file_reader,
    serialize_directory,
    tileid_to_zxy,
    write_archive,
    zxy_to_tileid,
)
from seed.basemap import tile_ids_for_bbox
from seed.datapack import CITY_CENTRE, SYNTHETIC_BBOX


# covers: LLR-RAS-021
@pytest.mark.parametrize(("zxy", "tile_id"), [
    ((0, 0, 0), 0), ((1, 0, 0), 1), ((1, 0, 1), 2), ((1, 1, 1), 3), ((1, 1, 0), 4), ((2, 0, 0), 5),
    ((12, 3423, 1763), 19_078_479),
])
def test_tile_ids(zxy: tuple[int, int, int], tile_id: int) -> None:
    assert zxy_to_tileid(*zxy) == tile_id
    assert tileid_to_zxy(tile_id) == zxy


# covers: LLR-RAS-021
def test_tile_ids_round_trip_and_bounds() -> None:
    for z in range(0, 9):
        n = 1 << z
        for x, y in [(0, 0), (n - 1, 0), (0, n - 1), (n - 1, n - 1), (n // 3, n // 2)]:
            assert tileid_to_zxy(zxy_to_tileid(z, x, y)) == (z, x, y)
    with pytest.raises(ValueError):
        zxy_to_tileid(2, 4, 0)


def test_tiles_of_a_bbox() -> None:
    # the city centre is in the slippy-map tile 14/11723/7596
    centre = (CITY_CENTRE[0], CITY_CENTRE[1], CITY_CENTRE[0], CITY_CENTRE[1])
    assert tile_ids_for_bbox(centre, 14, 14) == [zxy_to_tileid(14, 11723, 7596)]
    ids = tile_ids_for_bbox(SYNTHETIC_BBOX, 0, 3)
    assert ids == sorted(ids) and ids[0] == 0 and len(ids) == 4  # one tile per zoom


# covers: LLR-RAS-022
def test_directory_round_trip() -> None:
    entries = [Entry(5, 0, 100, 1), Entry(6, 100, 50, 3), Entry(20, 0, 100, 2), Entry(40, 150, 7, 0)]
    data = serialize_directory(entries)
    assert deserialize_directory(data) == entries
    # count; ids as deltas; runs; lengths; offsets + 1, or 0 right after the previous tile's data
    assert data == bytes([4, 5, 1, 14, 20, 1, 3, 2, 0, 100, 50, 100, 7, 1, 0, 1, 0x97, 0x01])


def _tiles(ids: list[int], content: dict[int, bytes]) -> Iterator[tuple[int, bytes]]:
    for i in ids:
        yield i, content[i]


# covers: LLR-RAS-023, LLR-RAS-024
def test_write_and_read(tmp_path: Path) -> None:
    sea = b"same ocean tile"
    content = {1: b"a", 2: sea, 3: sea, 4: sea, 7: b"bb", 9: sea}
    path = tmp_path / "t.pmtiles"
    header = write_archive(path, _tiles(sorted(content), content), tile_type=TileType.MVT,
                           tile_compression=Compression.GZIP, metadata={"name": "test"},
                           bounds=(77.3, 12.7, 77.95, 13.3), center_zoom=10)
    # identical tiles are stored once, and 2–4 are one run
    assert (header.addressed_tiles, header.tile_entries, header.tile_contents) == (6, 4, 3)
    assert header.min_zoom == 1 and header.max_zoom == 2
    reader = file_reader(path)
    assert reader.header == header == Header.parse(path.read_bytes())
    assert reader.header.bounds == pytest.approx((77.3, 12.7, 77.95, 13.3))
    assert reader.metadata() == {"name": "test"}
    for tile_id, data in content.items():
        assert reader.tile(*tileid_to_zxy(tile_id)) == data
    assert reader.tile(0, 0, 0) is None and reader.tile(2, 3, 3) is None
    with pytest.raises(ValueError):
        write_archive(tmp_path / "bad.pmtiles", iter([(3, b"x"), (2, b"y")]), tile_type=TileType.MVT,
                      tile_compression=Compression.GZIP, metadata={}, bounds=(0, 0, 1, 1), center_zoom=0)


# covers: LLR-RAS-023, LLR-RAS-024
def test_leaf_directories(tmp_path: Path) -> None:
    rng = np.random.default_rng(7)
    ids = sorted(int(i) for i in rng.choice(10_000_000, size=10_000, replace=False))
    repeats = rng.integers(1, 60, size=len(ids))
    content = {i: i.to_bytes(4, "little") * int(r) for i, r in zip(ids, repeats, strict=True)}
    path = tmp_path / "big.pmtiles"
    header = write_archive(path, _tiles(ids, content), tile_type=TileType.PNG, tile_compression=Compression.NONE,
                           metadata={}, bounds=(-180, -85, 180, 85), center_zoom=0)
    assert header.leaf_length > 0 and header.root_offset + header.root_length <= 16_384
    reader = file_reader(path)
    for i in ids[::499] + [ids[-1]]:
        assert reader.tile(*tileid_to_zxy(i)) == content[i]


# covers: LLR-RAS-023
def test_a_file_that_is_not_pmtiles_v3_is_refused() -> None:
    with pytest.raises(ValueError, match="not a PMTiles archive"):
        Header.parse(b"PMTiles")
    with pytest.raises(ValueError, match="version 2"):
        Header.parse(b"PMTiles" + bytes([2]) + bytes(119))


def _varint(buf: bytes, pos: int) -> tuple[int, int]:
    value = shift = 0
    while True:
        byte = buf[pos]
        pos += 1
        value |= (byte & 0x7F) << shift
        if byte < 0x80:
            return value, pos
        shift += 7


def _fields(buf: bytes) -> Iterator[tuple[int, int | bytes]]:
    """Protobuf fields of ``buf``: varints and length-delimited values (all an MVT uses here)."""
    pos = 0
    while pos < len(buf):
        key, pos = _varint(buf, pos)
        value, pos = _varint(buf, pos)
        if key & 7 == 0:
            yield key >> 3, value
        else:
            yield key >> 3, buf[pos:pos + value]
            pos += value


def _rings(geometry: bytes) -> list[list[tuple[int, int]]]:
    """The rings of an MVT polygon's packed commands, in tile coordinates."""
    ints: list[int] = []
    pos = 0
    while pos < len(geometry):
        value, pos = _varint(geometry, pos)
        ints.append(value)
    rings: list[list[tuple[int, int]]] = []
    x = y = i = 0
    while i < len(ints):
        command, count = ints[i] & 7, ints[i] >> 3
        i += 1
        if command == 7:
            continue
        for _ in range(count):
            dx, dy = ints[i], ints[i + 1]
            x += (dx >> 1) ^ -(dx & 1)
            y += (dy >> 1) ^ -(dy & 1)
            i += 2
            if command == 1:
                rings.append([])
            rings[-1].append((x, y))
    return rings


def test_synthetic_basemap_tiles(synthetic_pack: DataPack) -> None:
    path = synthetic_pack.path("basemap")
    assert path is not None
    reader = file_reader(path)
    h = reader.header
    assert (h.min_zoom, h.max_zoom, h.tile_type, h.tile_compression) == (0, 12, TileType.MVT, Compression.GZIP)
    assert h.addressed_tiles == len(tile_ids_for_bbox(SYNTHETIC_BBOX, 0, 12))
    # a z12 tile at the city centre: land over the whole tile (plus its buffer)
    tile = reader.tile(12, 2930, 1899)
    assert tile is not None
    layers = {}
    for number, value in _fields(gzip.decompress(tile)):
        assert number == 3 and isinstance(value, bytes)
        fields = list(_fields(value))
        name = next(v for n, v in fields if n == 1)
        assert dict((n, v) for n, v in fields if n in (5, 15)) == {5: 4096, 15: 2}
        layers[bytes(name).decode()] = [v for n, v in fields if n == 2]
    assert set(layers) <= {"earth", "water"} and layers["earth"]
    feature = dict(_fields(layers["earth"][0]))
    assert feature[3] == 3  # polygon
    (ring,) = _rings(bytes(feature[4]))  # type: ignore[arg-type]
    assert Polygon(ring).area == pytest.approx((4096 + 128) ** 2)
    # exterior rings have a positive area in tile coordinates (clockwise on screen)
    assert shapely.is_ccw(shapely.LinearRing(ring))


@pytest.mark.network
@pytest.mark.slow
def test_extract_from_a_protomaps_build(tmp_path: Path) -> None:
    from seed.basemap import extract_basemap, latest_build_url

    bbox = (77.58, 12.96, 77.61, 12.99)
    info = extract_basemap(latest_build_url(), bbox, tmp_path / "b.pmtiles", max_zoom=8, say=lambda _m: None)
    reader = file_reader(tmp_path / "b.pmtiles")
    assert reader.header.max_zoom == 8 and info["tiles"] == len(tile_ids_for_bbox(bbox, 0, 8))
    assert "OpenStreetMap" in reader.metadata()["attribution"]
    assert reader.tile(8, 183, 118) is not None


def test_basemap_and_geoid_options() -> None:
    from seed.datapack import _parse_args

    args = _parse_args(["--seal", "packs/x", "--basemap", "latest", "--basemap-zoom", "12", "--geoid"])
    assert (args.basemap, args.basemap_zoom, args.geoid) == ("latest", 12, True)
    assert _parse_args(["--region", "bengaluru"]).basemap is None  # main() reads it as the latest build
    for bad in (["--synthetic", "--basemap", "latest"], ["--seal", "packs/x", "--basemap", "none"],
                ["--region", "bengaluru", "--basemap", "ftp://example.org/x.pmtiles"], ["--region", "bengaluru", "--geoid"],
                ["--region", "bengaluru", "--basemap-zoom", "16"]):
        with pytest.raises(SystemExit):
            _parse_args(bad)


def test_a_tile_reads_back_as_written() -> None:
    from seed.basemap import _field, _layer, _polygon_commands, _varint, decode_tile

    square = Polygon([(100, 100), (900, 100), (900, 900), (100, 900)], [[(300, 300), (300, 600), (600, 600), (600, 300)]])
    tile = _layer("water", [square])
    assert tile is not None
    [(props, gtype, rings, extent)] = decode_tile(tile)["water"]
    assert (props, gtype, extent) == ({}, 3, 4096)
    assert [len(r) for r in rings] == [4, 4]

    # tags: a string kind and a negative integer, as Protomaps writes them
    packed = b"".join(_varint(c) for c in _polygon_commands(square))
    feature = _varint(3 << 3) + _varint(3) + _field(2, _varint(0) + _varint(0) + _varint(1) + _varint(1)) + _field(4, packed)
    layer = (_varint(15 << 3) + _varint(2) + _field(1, b"landuse") + _field(2, feature) + _field(3, b"kind")
             + _field(3, b"min_zoom") + _field(4, _field(1, b"wood")) + _field(4, _varint(6 << 3) + _varint(5)))
    [(props, gtype, _, _)] = decode_tile(_field(3, layer))["landuse"]
    assert props == {"kind": "wood", "min_zoom": -3} and gtype == 3


def test_the_synthetic_basemap_gives_back_its_lakes(synthetic_pack: DataPack) -> None:
    import json

    from seed.basemap import basemap_areas

    path = synthetic_pack.path("basemap")
    water = synthetic_pack.path("water")
    assert path is not None and water is not None
    pieces = basemap_areas(path, synthetic_pack.bbox.as_list(), "water")
    assert pieces and all(g.geom_type in ("Polygon", "MultiPolygon") for _, g in pieces)
    lakes = shapely.union_all([shapely.geometry.shape(f["geometry"]) for f in json.loads(water.read_text(encoding="utf-8"))["features"]])
    back = shapely.union_all([g for _, g in pieces])
    # read at the archive's deepest zoom: the same lakes to within the tiles' integer grid
    assert back.symmetric_difference(lakes).area / lakes.area < 0.02
