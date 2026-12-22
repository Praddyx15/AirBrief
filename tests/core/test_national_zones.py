"""Packs that fetch their country's own zone files (NATIONAL_ZONE_FILES): Switzerland's FOCA file,
Luxembourg's, Ireland's and Spain's three. Offline: the zone files are made-up zones in ED-269,
the other downloads are fakes."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from rasterio.transform import from_origin
from shapely.geometry import Point

from airbrief_core.analyses.zones import zones_for_geometry
from airbrief_core.data import DataPack, fetch
from airbrief_core.data.sources import ENAIRE_ZGUAS_URL, FOCA_ZONES_URL, IAA_ZONES_PAGE, NATIONAL_ZONE_FILES
from airbrief_core.errors import DataPackError
from airbrief_core.models.presets import ZONE_RULE_PROFILES
from seed import datapack as seed
from seed import packfile

AREA = (8.50, 47.40, 8.60, 47.48)  # north of Zurich


def _zone(identifier: str, lon: float, lat: float, restriction: str) -> dict[str, Any]:
    ring = [[lon, lat], [lon + 0.01, lat], [lon + 0.01, lat + 0.01], [lon, lat + 0.01], [lon, lat]]
    return {
        "identifier": identifier, "country": "CHE", "name": f"Zone {identifier}", "type": "COMMON",
        "restriction": restriction, "applicability": [{"permanent": "YES"}],
        "geometry": [{"uomDimensions": "M", "lowerLimit": 0, "lowerVerticalReference": "AGL", "upperLimit": 150,
                      "upperVerticalReference": "AGL", "horizontalProjection": {"type": "Polygon", "coordinates": [ring]}}],
    }


ZONES = {"title": "UAS zones (test)", "datasetMetadata": {"issued": "2026-11-18", "provider": "FOCA"}, "features": [
    _zone("CH01", 8.55, 47.44, "REQ_AUTHORISATION"),
    _zone("CH02", 8.52, 47.41, "PROHIBITED"),
    _zone("CH99", 6.10, 46.20, "REQ_AUTHORISATION"),  # Geneva: outside the pack
]}


def _fake_downloads(monkeypatch: pytest.MonkeyPatch, zones: dict[str, Any] | None,
                    served: dict[str, bytes] | None = None) -> list[str]:
    fetched: list[str] = []
    airports = (
        "ident,type,name,latitude_deg,longitude_deg,elevation_ft,iso_country,municipality,iata_code,scheduled_service,gps_code\n"
        "LSZH,large_airport,Zurich Airport,47.458,8.548,1416,CH,Zurich,ZRH,yes,LSZH\n"
    )

    def download(url: str, dest: Path, **_: Any) -> Path:
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text("id,airport_ident\n" if url.endswith("runways.csv") else airports, encoding="utf-8")
        return dest

    def fetch_bytes(url: str, **_: Any) -> bytes:
        fetched.append(url)
        if served is not None and url in served:
            return served[url]
        if zones is None:
            raise DataPackError("fetch_failed", "Download failed: HTTP 503 Service Unavailable")
        return json.dumps(zones).encode()

    def read_remote_mosaic(urls: list[str], bbox: Any, nodata: float, **_: Any) -> fetch.RemoteRaster:
        array = np.full((8, 10), 420.0, dtype=np.float32)
        return fetch.RemoteRaster(array=array, transform=from_origin(8.50, 47.48, 0.01, 0.01), crs="EPSG:4326",
                                  nodata=nodata, sources=urls, missing=[])

    def no_geoid(*_: Any, **__: Any) -> Any:
        raise DataPackError("fetch_failed", "offline")

    monkeypatch.setattr(fetch, "download", download)
    monkeypatch.setattr(fetch, "fetch_bytes", fetch_bytes)
    monkeypatch.setattr(fetch, "overpass_query", lambda query, **_: ({"elements": []}, "https://overpass.test/api"))
    monkeypatch.setattr(fetch, "read_remote_mosaic", read_remote_mosaic)
    monkeypatch.setattr(fetch, "read_remote_window", no_geoid)
    return fetched


def test_a_swiss_pack_reads_the_foca_zones(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    fetched = _fake_downloads(monkeypatch, ZONES)
    root, status = seed.build_region_pack(seed.region_for_bbox("zurich", AREA, "che"), tmp_path, name="zurich",
                                          basemap=None, say=lambda _m: None)
    assert status["zones"] and FOCA_ZONES_URL in fetched
    pack = DataPack(root)
    assert pack.integrity == "verified" and pack.rule_profile == "eu_open"
    info = pack.zone_file()
    assert info is not None and info.pop("imported_utc")
    assert info == {
        "source": "ed269", "feature_count": 2, "zones_in_file": 3, "published": "2026-11-18",
        "published_from": "datasetMetadata.issued", "provider": "FOCA",
        "licence": "Federal Office of Civil Aviation FOCA, geographical UAS zones (open use, source named)",
        "redistributable": True, "url": FOCA_ZONES_URL}
    assert seed.SOURCES["foca_uas"].attribution in pack.attribution

    rules = ZONE_RULE_PROFILES["eu_open"]
    (hit,) = zones_for_geometry(Point(8.555, 47.445), pack=pack, rules=rules, altitude_agl_m=60.0)
    assert hit.source == "datapack" and hit.zone == "yellow" and hit.permission_required
    # open use with the source named: the pack may go out, the credit with it
    zpath, _ = packfile.export_pack(root, tmp_path / "out")
    assert zpath.is_file()


def test_refetch_reads_the_same_file_again(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _fake_downloads(monkeypatch, ZONES)
    root, _ = seed.build_region_pack(seed.region_for_bbox("zurich", AREA, "CHE"), tmp_path, name="zurich",
                                     basemap=None, say=lambda _m: None)
    newer = {**ZONES, "features": [*ZONES["features"], _zone("CH03", 8.58, 47.46, "REQ_AUTHORISATION")]}
    fetched = _fake_downloads(monkeypatch, newer)
    assert seed.main(["--refetch", str(root), "--layers", "zones"]) == 0
    assert fetched == [FOCA_ZONES_URL]
    pack = DataPack(root)
    assert pack.integrity == "verified" and len(pack.zones()) == 3
    assert len([a for a in pack.attribution if a.startswith("Zones: ")]) == 1


def test_no_zones_layer_when_the_file_cannot_be_read(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    _fake_downloads(monkeypatch, None)
    assert seed.main(["--bbox", "8.50,47.40,8.60,47.48", "--name", "zurich", "--iso3", "CHE",
                      "--dest", str(tmp_path), "--basemap", "none"]) == 1
    out = capsys.readouterr().out
    root = tmp_path / "zurich"
    assert "[zones] FAILED" in out and f"--refetch {root.as_posix()} --layers zones --iso3 CHE" in out
    # never an empty layer, which would read as "no zones here"
    assert "zones" not in DataPack(root).layers

    # the command it gives works once the file can be read
    _fake_downloads(monkeypatch, ZONES)
    assert seed.main(["--refetch", str(root), "--layers", "zones", "--iso3", "CHE"]) == 0
    assert DataPack(root).zone_file()["url"] == FOCA_ZONES_URL and len(DataPack(root).zones()) == 2


def test_an_irish_pack_finds_the_current_file_and_stays_home(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    dublin = (-6.40, 53.30, -6.10, 53.45)
    current = "https://www.iaa.ie/docs/default-source/uas/20261118_uas_zones_ireland_v1.geojson?sfvrsn=1&amp;download=true"
    irish = {"title": "UAS zones (test)", "features": [_zone("IE01", -6.30, 53.40, "REQ_AUTHORISATION")]}
    page = f'<html><a href="{current}">UAS zones</a></html>'.encode()
    fetched = _fake_downloads(monkeypatch, irish, served={IAA_ZONES_PAGE: page})
    root, status = seed.build_region_pack(seed.region_for_bbox("dublin", dublin, "IRL"), tmp_path, name="dublin",
                                          basemap=None, say=lambda _m: None)
    assert status["zones"] and fetched[:1] == [IAA_ZONES_PAGE]
    info = DataPack(root).zone_file()
    assert info is not None and info["url"] == current.replace("&amp;", "&") and info["redistributable"] is False
    # the date in the file's name
    assert info["published"] == "2026-11-18"
    with pytest.raises(ValueError, match="not recorded as passable"):
        packfile.export_pack(root, tmp_path / "out")


def test_a_spanish_pack_reads_all_three_files(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    madrid = (-3.80, 40.35, -3.60, 40.50)
    files = {
        ENAIRE_ZGUAS_URL + "ZGUAS_Aero.zip": [_zone("LEMD1", -3.75, 40.40, "PROHIBITED")],
        ENAIRE_ZGUAS_URL + "ZGUAS_Urbano.zip": [_zone("URB1", -3.70, 40.41, "REQ_AUTHORISATION")],
        ENAIRE_ZGUAS_URL + "ZGUAS_Infra.zip": [_zone("INF1", -3.65, 40.42, "REQ_AUTHORISATION"),
                                                _zone("INF2", 2.10, 41.38, "REQ_AUTHORISATION")],  # Barcelona
    }
    served = {url: json.dumps({"title": "ZGUAS (test)", "features": feats}).encode() for url, feats in files.items()}
    _fake_downloads(monkeypatch, None, served=served)
    root, status = seed.build_region_pack(seed.region_for_bbox("madrid", madrid, "ESP"), tmp_path, name="madrid",
                                          basemap=None, say=lambda _m: None)
    assert status["zones"]
    pack = DataPack(root)
    layer = pack.manifest.layers["zones"].model_dump()
    assert layer["urls"] == list(files) and layer["national"] == "ESP" and layer["redistributable"] is False
    assert layer["feature_count"] == 3 and layer["zones_in_file"] == 4
    assert len({z.name for z in pack.zones()}) == 3
    assert any(a.startswith("Zones: ENAIRE") for a in pack.attribution)


def test_every_national_file_is_a_known_source() -> None:
    for keys in NATIONAL_ZONE_FILES.values():
        for key in keys:
            src = seed.SOURCES[key]
            assert src.url.startswith("https://") and src.attribution.startswith("Zones: ")
