"""Ready-made packs (seed/packfile.py): export to a zip, install from it, and what each refuses.

covers: LLR-BLD-004
"""

from __future__ import annotations

import json
import shutil
import zipfile
from pathlib import Path

import pytest

from airbrief_core.data.datapack import DataPack, DataPackManifest, verify_pack
from seed import packfile
from seed.datapack import main, seal_pack


@pytest.fixture
def pack(synthetic_pack_dir: Path, tmp_path: Path) -> Path:
    root = tmp_path / "src" / "demo"
    shutil.copytree(synthetic_pack_dir / "demo", root)
    return root


def _rezip(src: Path, dst: Path, change: dict[str, bytes | None]) -> Path:
    """``src`` again with some members replaced (bytes) or added, or left out (None)."""
    with zipfile.ZipFile(src) as zin, zipfile.ZipFile(dst, "w") as zout:
        for info in zin.infolist():
            if info.filename not in change:
                zout.writestr(info, zin.read(info))
        for name, data in change.items():
            if data is not None:
                zout.writestr(name, data)
    return dst


def test_a_pack_goes_out_and_comes_back_the_same(pack: Path, tmp_path: Path) -> None:
    zpath, digest = packfile.export_pack(pack, tmp_path / "out")
    assert zpath.name == "airbrief-pack-demo.zip"
    assert (tmp_path / "out" / "airbrief-pack-demo.zip.sha256").read_text() == f"{digest}  airbrief-pack-demo.zip\n"
    with zipfile.ZipFile(zpath) as z:
        names = z.namelist()
        assert all(n.startswith("demo/") for n in names)
        assert "demo/NOTICE.md" in names and "demo/manifest.json" in names
        assert z.getinfo("demo/basemap.pmtiles").compress_type == zipfile.ZIP_STORED

    dest = tmp_path / "packs"
    root, manifest = packfile.install_pack(str(zpath), dest, say=lambda _: None)
    assert root == dest / "demo" and not (dest / ".demo.partial").exists()
    original = DataPackManifest.model_validate_json((pack / "manifest.json").read_text(encoding="utf-8"))
    assert manifest.content_sha256 == original.content_sha256
    assert verify_pack(root, manifest)[0] == "verified"
    assert DataPack(root).has("dem")


def test_the_notice_carries_what_the_licences_ask_for(pack: Path) -> None:
    manifest = DataPackManifest.model_validate_json((pack / "manifest.json").read_text(encoding="utf-8"))
    layers = {k: e.model_copy(update={"source": s}) for (k, e), s in zip(
        manifest.layers.items(), ["copernicus_glo30", "worldpop_npl_2020_1km", *["osm_overpass"] * 20], strict=False)}
    text = packfile.notice(manifest.model_copy(update={"layers": layers}))
    assert "produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014" in text
    assert "do not incur any liability for any use of the Copernicus WorldDEM-30" in text
    assert "Open Database License (ODbL) 1.0" in text
    assert "not an authorisation to fly" in text


def _set_layer(root: Path, key: str, **values: object) -> None:
    m = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    m["layers"][key].update(values)
    (root / "manifest.json").write_text(json.dumps(m), encoding="utf-8")
    seal_pack(root)


def test_zones_without_leave_to_pass_on_stay_home(pack: Path, tmp_path: Path) -> None:
    _set_layer(pack, "zones", source="ed269", licence="Some agency, all rights reserved")
    with pytest.raises(ValueError, match="zones: Some agency, all rights reserved, not recorded as passable"):
        packfile.export_pack(pack, tmp_path / "out")
    assert not (tmp_path / "out" / "airbrief-pack-demo.zip").exists()

    _set_layer(pack, "zones", redistributable=True)
    assert packfile.export_pack(pack, tmp_path / "out")[0].is_file()


def test_unknown_sources_and_edited_files_are_refused(pack: Path, tmp_path: Path) -> None:
    _set_layer(pack, "water", source="someones_lakes", licence="")
    with pytest.raises(ValueError, match="water: source someones_lakes"):
        packfile.export_pack(pack, tmp_path / "out")
    _set_layer(pack, "water", source="synthetic")
    (pack / "water.geojson").write_text("{}", encoding="utf-8")
    with pytest.raises(ValueError, match="seal it first"):
        packfile.export_pack(pack, tmp_path / "out")


@pytest.fixture
def exported(pack: Path, tmp_path: Path) -> Path:
    return packfile.export_pack(pack, tmp_path / "out")[0]


@pytest.mark.parametrize(
    ("change", "says"),
    [
        ({"../evil.txt": b"x"}, "unsafe path"),
        ({"other/manifest.json": b"{}"}, "one top folder"),
        ({"demo/water.geojson": b'{"type": "FeatureCollection", "features": []}'}, "don't match the manifest"),
    ],
)
def test_a_zip_that_is_not_the_pack_is_not_installed(exported: Path, tmp_path: Path, change: dict[str, bytes], says: str) -> None:
    bad = _rezip(exported, tmp_path / "bad.zip", change)
    dest = tmp_path / "packs"
    with pytest.raises(ValueError, match=says):
        packfile.install_pack(str(bad), dest, say=lambda _: None)
    assert not (dest / "demo").exists() and not (dest / ".demo.partial").exists()


def test_the_hash_beside_the_zip_is_checked(exported: Path, tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="a different or damaged file"):
        packfile.install_pack(str(exported), tmp_path / "packs", sha256="0" * 64, say=lambda _: None)
    exported.with_name(exported.name + ".sha256").write_text("f" * 64 + "  airbrief-pack-demo.zip\n")
    with pytest.raises(ValueError, match="a different or damaged file"):
        packfile.install_pack(str(exported), tmp_path / "packs", say=lambda _: None)


def test_an_installed_pack_is_not_overwritten(exported: Path, tmp_path: Path) -> None:
    dest = tmp_path / "packs"
    (dest / "demo").mkdir(parents=True)
    with pytest.raises(ValueError, match="installed already"):
        packfile.install_pack(str(exported), dest, say=lambda _: None)


def test_from_a_release_url_with_its_sha256(exported: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from airbrief_core.data import fetch

    url = "https://github.com/Praddyx15/AirBrief/releases/latest/download/airbrief-pack-demo.zip"
    side = exported.with_name(exported.name + ".sha256").read_bytes()
    asked: list[str] = []

    def fake_download(u: str, dest: Path, **_: object) -> Path:
        asked.append(u)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(exported, dest)
        return dest

    monkeypatch.setattr(fetch, "download", fake_download)
    monkeypatch.setattr(fetch, "fetch_bytes", lambda u, **_: side if u == url + ".sha256" else b"")
    root, _ = packfile.install_pack(url, tmp_path / "packs", say=lambda _: None)
    assert asked == [url] and (root / "manifest.json").is_file()
    with pytest.raises(ValueError, match="https only"):
        packfile.install_pack(url.replace("https", "http"), tmp_path / "other", say=lambda _: None)


def test_the_command_line(pack: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch) -> None:
    import seed.datapack

    fonts: list[Path] = []
    monkeypatch.setattr(seed.datapack, "fetch_label_assets", lambda packs, *a, **k: fonts.append(packs))
    assert main(["--export", str(pack), "--out", str(tmp_path / "out")]) == 0
    assert "SHA-256" in capsys.readouterr().out
    dest = tmp_path / "packs"
    assert main(["--install", str(tmp_path / "out" / "airbrief-pack-demo.zip"), "--dest", str(dest)]) == 0
    assert "Data pack 'demo' installed" in capsys.readouterr().out
    assert fonts == []  # a synthetic pack's map has no names to draw
    with pytest.raises(SystemExit, match="installed already"):
        main(["--install", str(tmp_path / "out" / "airbrief-pack-demo.zip"), "--dest", str(dest)])
