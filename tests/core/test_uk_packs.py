"""UK data packs: the NATS UAS restrictions (UK AIP ENR 5.1, AIXM 5.1) as zones and the uk_caa
rules. Offline: the fixture is made-up zones in NATS's layout, and the downloads are fakes.

covers: LLR-IO-013
"""

from __future__ import annotations

import io
import zipfile
from datetime import date
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from pyproj import Geod
from rasterio.transform import from_origin
from shapely.geometry import Point, Polygon

from airbrief_core.analyses.zones import classify_points, zones_for_geometry
from airbrief_core.data import DataPack, fetch
from airbrief_core.errors import DataPackError
from airbrief_core.io.aixm import aixm_to_ed269
from airbrief_core.models.presets import ZONE_RULE_PROFILES
from seed import datapack as seed
from seed import packfile

FIXTURE = Path(__file__).resolve().parents[1] / "fixtures" / "uk_uas_aixm.xml"
AERO = (-1.05, 51.03)  # the fixture's made-up aerodrome, with a 2 NM FRZ
AREA = (-1.13, 50.99, -0.95, 51.11)  # all of the fixture but its far-away FRZ
GEOD = Geod(ellps="WGS84")


def _doc() -> dict[str, Any]:
    return aixm_to_ed269(FIXTURE.read_bytes(), published="2026-10-29")


def _ring(feature: dict[str, Any]) -> list[list[float]]:
    return feature["geometry"][0]["horizontalProjection"]["coordinates"][0]


def _nats_zip(day: str) -> bytes:
    """The dataset zip as NATS serves it: the AIXM file, its export filter and a checksum."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr(f"EG_UAS_FR_DS_AREA1_FULL_{day}.xml", FIXTURE.read_bytes())
        z.writestr("export-filter.xml", "<filter/>")
        z.writestr(f"EG_UAS_FR_DS_AREA1_FULL_{day}.xml.sha256", "0" * 64)
    return buf.getvalue()


def _page(*days: str) -> bytes:
    links = "".join(
        f'<a href="/cms-nats/export/sites/default/en/Publications/digital-datasets/UAS_AREA_1/'
        f'EG_UAS_FR_DS_AREA1_FULL_{d}_XML.zip">AIXM</a>' for d in days)
    return f"<html><body>{links}</body></html>".encode()


def test_restrictions_by_kind() -> None:
    doc = _doc()
    feats = {f["identifier"]: f for f in doc["features"]}
    # the control zone isn't a UAS restriction
    assert set(feats) == {"EGR901", "EGR901A", "EGD903", "EGP904", "EGR906"}
    assert {k: f["restriction"] for k, f in feats.items()} == {
        "EGR901": "REQ_AUTHORISATION", "EGR901A": "REQ_AUTHORISATION", "EGD903": "CONDITIONAL",
        "EGP904": "PROHIBITED", "EGR906": "REQ_AUTHORISATION"}
    assert feats["EGR901"]["name"] == "TESTFIELD FRZ" and feats["EGP904"]["name"] == "TEST PLACE"
    assert feats["EGR901"]["message"].endswith("permission has been granted by Testfield ATC")
    assert "REMARK" not in feats["EGR901"]["message"]
    assert doc["datasetMetadata"] == {"issued": "2026-10-29", "provider": "NATS (UK AIP ENR 5.1)"}

    vol = feats["EGR901"]["geometry"][0]
    assert (vol["lowerLimit"], vol["lowerVerticalReference"], vol["upperLimit"], vol["upperVerticalReference"]) == (
        0.0, "AGL", 2000.0, "AGL")
    assert feats["EGP904"]["geometry"][0]["upperVerticalReference"] == "AMSL"


def test_a_flight_level_is_read_as_feet_and_said_so() -> None:
    danger = next(f for f in _doc()["features"] if f["identifier"] == "EGD903")
    vol = danger["geometry"][0]
    assert vol["upperLimit"] == 10000.0 and vol["upperVerticalReference"] == "AMSL"
    assert "flight level is read as 100 ft per level" in danger["message"]
    # when it is active comes before the other remarks
    assert danger["message"].endswith("Mon-Fri 0800-1700. Activity: test firing")


def test_circles_and_arcs_keep_their_radius() -> None:
    feats = {f["identifier"]: f for f in _doc()["features"]}
    for lon, lat in _ring(feats["EGR901"]):
        assert GEOD.inv(AERO[0], AERO[1], lon, lat)[2] == pytest.approx(3704.0, abs=0.5)

    # the RPZ's arc runs from 96° back to 84°: the short way round, not 348° of the circle
    on_arc = [(lon, lat) for lon, lat in _ring(feats["EGR901A"])
              if abs(GEOD.inv(AERO[0], AERO[1], lon, lat)[2] - 3704.0) < 1.0]
    bearings = [GEOD.inv(AERO[0], AERO[1], lon, lat)[0] for lon, lat in on_arc]
    assert len(bearings) >= 7 and all(83.9 <= b <= 96.1 for b in bearings)
    area = abs(GEOD.geometry_area_perimeter(Polygon(_ring(feats["EGR901A"])))[0])
    assert 3.5e6 < area < 4.5e6  # 5 km by about 0.8 km


def test_a_boundary_can_follow_the_coast() -> None:
    danger = next(f for f in _doc()["features"] if f["identifier"] == "EGD903")
    # the coast is listed south to north and the ring takes it north to south, without its ends
    assert _ring(danger) == [[-1.12, 51.09], [-1.076, 51.09], [-1.074, 51.08], [-1.078, 51.07], [-1.072, 51.06],
                             [-1.12, 51.06], [-1.12, 51.09]]


def test_other_xml_is_refused(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="not an AIXM 5.1 message"):
        aixm_to_ed269(b"<kml/>")
    secret = tmp_path / "secret.txt"
    secret.write_text("do-not-read", encoding="utf-8")
    xml = FIXTURE.read_text(encoding="utf-8").replace(
        "<message:AIXMBasicMessage", f'<!DOCTYPE m [<!ENTITY s SYSTEM "{secret.as_uri()}">]>\n<message:AIXMBasicMessage', 1
    ).replace("<aixm:name>TEST PLACE</aixm:name>", "<aixm:name>TEST &s;</aixm:name>")
    doc = aixm_to_ed269(xml.encode())
    # the entity is left unresolved
    assert "do-not-read" not in str(doc) and "TEST" in [f["name"] for f in doc["features"]]


def test_the_zone_reader_takes_the_nats_zip(tmp_path: Path) -> None:
    src = tmp_path / "EG_UAS_FR_DS_AREA1_FULL_20261029_XML.zip"
    src.write_bytes(_nats_zip("20261029"))
    zones = seed.read_zone_file(str(src))
    assert zones.fmt == "aixm" and len(zones.features) == 5
    assert zones.meta["published"] == "2026-10-29" and zones.meta["provider"] == "NATS (UK AIP ENR 5.1)"
    kinds = {f["properties"]["identifier"]: f["properties"]["zone"] for f in zones.features}
    assert kinds["EGP904"] == "red" and kinds["EGR901"] == "yellow"

    plain = tmp_path / "EG_UAS_FR_DS_AREA1_FULL_20261029.xml"
    plain.write_bytes(FIXTURE.read_bytes())
    assert len(seed.read_zone_file(str(plain)).features) == 5


def test_the_cycle_in_force_is_picked(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(fetch, "fetch_bytes", lambda url, **_: _page("20261029", "20261126"))
    url, airac = seed.nats_uas_url(date(2026, 11, 18))
    assert airac == "2026-10-29" and url.startswith("https://nats-uk.ead-it.com/cms-nats/export/")
    assert url.endswith("/UAS_AREA_1/EG_UAS_FR_DS_AREA1_FULL_20261029_XML.zip")
    assert seed.nats_uas_url(date(2026, 11, 26))[1] == "2026-11-26"
    with pytest.raises(DataPackError, match="no UAS restrictions file in force"):
        seed.nats_uas_url(date(2026, 10, 1))


def _fake_downloads(monkeypatch: pytest.MonkeyPatch, days: tuple[str, ...]) -> list[str]:
    fetched: list[str] = []
    airports = (
        "ident,type,name,latitude_deg,longitude_deg,elevation_ft,iso_country,municipality,iata_code,scheduled_service,gps_code\n"
        "EGXT,small_airport,Testfield,51.03,-1.05,200,GB,Testfield,,no,EGXT\n"
    )

    def download(url: str, dest: Path, **_: Any) -> Path:
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text("id,airport_ident\n" if url.endswith("runways.csv") else airports, encoding="utf-8")
        return dest

    def fetch_bytes(url: str, **_: Any) -> bytes:
        fetched.append(url)
        if url == seed.NATS_DATASETS_URL:
            return _page(*days)
        return _nats_zip(url.rsplit("_", 2)[-2])

    def read_remote_mosaic(urls: list[str], bbox: Any, nodata: float, **_: Any) -> fetch.RemoteRaster:
        array = np.full((12, 18), 10.0, dtype=np.float32)
        return fetch.RemoteRaster(array=array, transform=from_origin(-1.13, 51.11, 0.01, 0.01), crs="EPSG:4326",
                                  nodata=nodata, sources=urls, missing=[])

    def no_geoid(*_: Any, **__: Any) -> Any:
        raise DataPackError("fetch_failed", "offline")

    monkeypatch.setattr(fetch, "download", download)
    monkeypatch.setattr(fetch, "fetch_bytes", fetch_bytes)
    monkeypatch.setattr(fetch, "overpass_query", lambda query, **_: ({"elements": []}, "https://overpass.test/api"))
    monkeypatch.setattr(fetch, "read_remote_mosaic", read_remote_mosaic)
    monkeypatch.setattr(fetch, "read_remote_window", no_geoid)
    return fetched


def test_uk_pack_has_the_nats_zones_and_uk_rules(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # the dates are far apart so the test doesn't depend on today
    _fake_downloads(monkeypatch, ("20200102", "20990101"))
    region = seed.region_for_bbox("testfield", AREA, "gbr")
    root, status = seed.build_region_pack(region, tmp_path, name="testfield", basemap=None, say=lambda _m: None)
    assert status["zones"]
    pack = DataPack(root)
    assert pack.integrity == "verified" and pack.rule_profile == "uk_caa"
    info = pack.zone_file()
    assert info is not None and info.pop("imported_utc")
    assert info.pop("url").endswith("EG_UAS_FR_DS_AREA1_FULL_20200102_XML.zip")
    assert info == {
        "source": "nats_uas", "feature_count": 4, "zones_in_file": 5, "published": "2020-01-02",
        "published_from": "datasetMetadata.issued", "provider": "NATS (UK AIP ENR 5.1)",
        "licence": seed.SOURCES["nats_uas"].licence, "redistributable": False}
    assert any(a.startswith("Zones: UK AIP ENR 5.1 UAS restrictions, © NATS") for a in pack.attribution)

    rules = ZONE_RULE_PROFILES["uk_caa"]
    (frz,) = zones_for_geometry(Point(-1.06, 51.035), pack=pack, rules=rules, altitude_agl_m=60.0)
    assert frz.source == "datapack" and frz.zone == "yellow" and frz.permission_required
    (place,) = zones_for_geometry(Point(-1.095, 51.005), pack=pack, rules=rules, altitude_agl_m=60.0)
    assert place.zone == "red"
    assert zones_for_geometry(Point(-0.97, 51.10), pack=pack, rules=rules, altitude_agl_m=100.0) == []
    (high,) = classify_points(np.array([-0.97]), np.array([51.10]), pack=pack, rules=rules, agl=130.0)
    assert high.zone == "yellow"

    with pytest.raises(ValueError, match="UK AIP ENR 5.1 \\(NATS\\), whose terms don't allow"):
        packfile.export_pack(root, tmp_path / "out")


def test_refetch_takes_the_new_cycle(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    _fake_downloads(monkeypatch, ("20200102",))
    root, _ = seed.build_region_pack(seed.region_for_bbox("testfield", AREA, "GBR"), tmp_path, name="testfield",
                                     basemap=None, say=lambda _m: None)
    # a new AIRAC cycle has a new file name, so the stored URL is no use
    fetched = _fake_downloads(monkeypatch, ("20200102", "20200130"))
    assert seed.main(["--refetch", str(root), "--layers", "zones"]) == 0
    assert "AIRAC 2020-01-30" in capsys.readouterr().out
    assert fetched[0] == seed.NATS_DATASETS_URL and fetched[1].endswith("_20200130_XML.zip")
    pack = DataPack(root)
    assert pack.integrity == "verified" and pack.zone_file()["published"] == "2020-01-30"
    assert len([a for a in pack.attribution if a.startswith("Zones: ")]) == 1


def test_uk_rules_say_where_they_come_from() -> None:
    rules = ZONE_RULE_PROFILES["uk_caa"]
    assert rules.jurisdiction == "GB" and rules.rules == [] and rules.default_ceiling_agl_m == 120.0
    assert rules.default_ceiling_exceeded_zone == "yellow"
    assert "UAS.OPEN.010" in rules.reference and "Runway Protection Zone 5 km by 1 km" in rules.reference
    assert "ENR 5.1" in rules.reference and "NOTAM" in rules.reference
