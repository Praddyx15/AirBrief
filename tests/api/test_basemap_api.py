"""``GET /api/datapacks/{name}/basemap/``: the offline basemap by HTTP range requests."""

from __future__ import annotations

import json
import shutil
from collections.abc import Callable
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from airbrief_core.data.pmtiles import HEADER_SIZE, Header


def _archive(synthetic_pack_dir: Path) -> bytes:
    return (synthetic_pack_dir / "demo" / "basemap.pmtiles").read_bytes()


def test_ranges_of_the_archive(api_client: TestClient, synthetic_pack_dir: Path) -> None:
    whole = _archive(synthetic_pack_dir)
    head = api_client.get("/api/datapacks/demo/basemap/", headers={"Range": f"bytes=0-{HEADER_SIZE - 1}"})
    assert head.status_code == 206
    assert head.headers["content-range"] == f"bytes 0-{HEADER_SIZE - 1}/{len(whole)}"
    assert head.headers["content-type"] == "application/vnd.pmtiles"
    assert head.headers["cache-control"] == "public, max-age=3600"
    header = Header.parse(head.content)
    assert header.tile_type == 1 and header.max_zoom == 12

    root = api_client.get("/api/datapacks/demo/basemap/",
                          headers={"Range": f"bytes={header.root_offset}-{header.root_offset + header.root_length - 1}"})
    assert root.status_code == 206 and root.content == whole[header.root_offset:header.root_offset + header.root_length]
    # the reader's first request asks for 16 KiB, more than this small archive holds
    first = api_client.get("/api/datapacks/demo/basemap", headers={"Range": "bytes=0-16383"})
    assert first.status_code == 206 and first.content == whole[:16384]
    # without Range: the whole file
    full = api_client.get("/api/datapacks/demo/basemap")
    assert full.status_code == 200 and full.content == whole


def test_etag_is_the_layer_hash(api_client: TestClient) -> None:
    meta = api_client.get("/api/meta/").json()
    (demo,) = [p for p in meta["datapacks"] if p["name"] == "demo"]
    assert "basemap" in demo["layers"] and "geoid" in demo["layers"]
    first = api_client.get("/api/datapacks/demo/basemap/", headers={"Range": "bytes=0-9"})
    tag = first.headers["etag"]
    assert tag.startswith('"') and not tag.startswith("W/") and len(tag) == 66
    again = api_client.get("/api/datapacks/demo/basemap/", headers={"Range": "bytes=0-9", "If-None-Match": tag})
    assert again.status_code == 304 and again.content == b""
    # If-Range with the current tag keeps the range
    ranged = api_client.get("/api/datapacks/demo/basemap/", headers={"Range": "bytes=0-9", "If-Range": tag})
    assert ranged.status_code == 206 and len(ranged.content) == 10


def test_unknown_pack_or_no_basemap(api_client: TestClient) -> None:
    missing = api_client.get("/api/datapacks/nowhere/basemap/")
    assert missing.status_code == 404 and missing.json()["error"]["code"] == "not_found"
    beyond = api_client.get("/api/datapacks/demo/basemap/", headers={"Range": "bytes=999999999-"})
    assert beyond.status_code == 416


def test_a_basemap_linked_from_outside_the_pack_is_not_served(
    make_client: Callable[..., TestClient], synthetic_pack_dir: Path, tmp_path: Path
) -> None:
    packs = tmp_path / "packs"
    shutil.copytree(synthetic_pack_dir / "demo", packs / "demo")
    secret = tmp_path / "secret.txt"
    secret.write_text("not a map", encoding="utf-8")
    (packs / "demo" / "basemap.pmtiles").unlink()
    try:
        (packs / "demo" / "basemap.pmtiles").symlink_to(secret)
    except OSError:
        pytest.skip("no symlinks here")
    # a pack without hashes is only "unverified", and still opens
    manifest = json.loads((packs / "demo" / "manifest.json").read_text(encoding="utf-8"))
    manifest["content_sha256"] = None
    for layer in manifest["layers"].values():
        layer["sha256"] = None
    (packs / "demo" / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")

    resp = make_client(datapack_dir=packs).get("/api/datapacks/demo/basemap/")
    assert resp.status_code == 404 and b"not a map" not in resp.content


def _label_assets(packs: Path) -> Path:
    folder = packs / ".basemap-assets"
    (folder / "fonts" / "Noto Sans Regular").mkdir(parents=True)
    (folder / "fonts" / "Noto Sans Regular" / "0-255.pbf").write_bytes(b"glyphs")
    (folder / "sprites" / "v4").mkdir(parents=True)
    (folder / "sprites" / "v4" / "dark.json").write_text("{}", encoding="utf-8")
    (folder / "complete").write_text("{}", encoding="utf-8")
    return folder


def test_place_name_fonts_and_sprites(make_client: Callable[..., TestClient], synthetic_pack_dir: Path, tmp_path: Path) -> None:
    packs = tmp_path / "packs"
    shutil.copytree(synthetic_pack_dir / "demo", packs / "demo")
    client = make_client(datapack_dir=packs)
    assert client.get("/api/meta/").json()["basemap_labels"] is False
    assert client.get("/api/basemap-assets/fonts/Noto Sans Regular/0-255.pbf").status_code == 404

    _label_assets(packs)
    assert client.get("/api/meta/").json()["basemap_labels"] is True
    glyphs = client.get("/api/basemap-assets/fonts/Noto%20Sans%20Regular/0-255.pbf")
    assert glyphs.status_code == 200 and glyphs.content == b"glyphs"
    assert glyphs.headers["content-type"] == "application/x-protobuf"
    sprite = client.get("/api/basemap-assets/sprites/v4/dark.json")
    assert sprite.status_code == 200 and sprite.json() == {}
    # only the fonts and sprites the map asks for, and only files that are there
    for path in ("fonts/Comic Sans/0-255.pbf", "fonts/Noto Sans Regular/0-255.txt", "fonts/Noto Sans Regular/..%2F..%2Fcomplete",
                 "fonts/Noto Sans Regular/256-511.pbf", "sprites/v4/complete", "sprites/v4/dark.svg"):
        assert client.get(f"/api/basemap-assets/{path}").status_code == 404, path
