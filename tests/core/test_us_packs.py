"""US data packs: the FAA UAS Facility Map as zones, the FAA Digital Obstacle File as obstacles and
the Part 107 rules (offline: the downloads are replaced by fakes holding rows of the real files).

covers: LLR-ZON-006
covers: LLR-MOD-002
"""

from __future__ import annotations

import json
import zipfile
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

import numpy as np
import pytest
from rasterio.transform import from_origin
from shapely.geometry import Point

from airbrief_core.analyses.zones import _user_state, needs_permission, zones_for_geometry
from airbrief_core.data import DataPack, fetch
from airbrief_core.errors import DataPackError
from airbrief_core.io.geozones import zone_from_properties
from airbrief_core.models.presets import ZONE_RULE_PROFILES, airspace_disclaimer, official_map, zones_notice
from seed import datapack as seed

CELL = 1 / 120  # a facility map cell is 30 x 30 arc-seconds


def _cell(lon: float, lat: float, **props: Any) -> dict[str, Any]:
    """A facility map cell as the FAA layer returns it, from its south-west corner."""
    ring = [[lon, lat], [lon, lat + CELL], [lon + CELL, lat + CELL], [lon + CELL, lat], [lon, lat]]
    base = {"UNIT": "Feet", "MAP_EFF": "10/29/2026", "ARPT_COUNT": 1, "APT2_FAAID": "", "APT2_ICAO": "",
            "APT2_NAME": "", "AIRSPACE_2": ""}
    return {"type": "Feature", "id": props["OBJECTID"], "geometry": {"type": "Polygon", "coordinates": [ring]},
            "properties": {**base, **props}}


# cells of the FAA layer around San Francisco Bay, 2026-11-13 (attributes trimmed)
CELLS = [
    _cell(-122.258348931661, 37.5083394836823, OBJECTID=19825, CEILING=50, GLOBALID="f8c068fa-bacf-4d36-b535-54eb7b13ff6a",
          APT1_FAAID="SQL", APT1_ICAO="KSQL", APT1_NAME="San Carlos", AIRSPACE_1="D"),
    _cell(-122.466682307044, 37.6416728444078, OBJECTID=56079, CEILING=100, GLOBALID="f1dbb573-a7ae-434e-8711-324e6a9fcae3",
          APT1_FAAID="SFO", APT1_ICAO="KSFO", APT1_NAME="San Francisco Intl", AIRSPACE_1="B"),
    _cell(-122.333348947319, 37.5750061640451, OBJECTID=99701, CEILING=0, GLOBALID="cab646a1-9e2d-4207-8184-549edf6f0b85",
          APT1_FAAID="SFO", APT1_ICAO="KSFO", APT1_NAME="San Francisco Intl", AIRSPACE_1="B"),
    _cell(-122.033348886686, 37.3916727935475, OBJECTID=95138, CEILING=0, GLOBALID="0638ffb9-fea6-4085-ab58-bbf4a5d769c8",
          ARPT_COUNT=2, APT1_FAAID="NUQ", APT1_ICAO="KNUQ", APT1_NAME="Moffett Federal Airfield", APT2_FAAID="SJC",
          APT2_ICAO="KSJC", APT2_NAME="Mineta San Jose Intl", AIRSPACE_1="D", AIRSPACE_2="C"),
]

# rows of DAILY_DOF_CSV.ZIP (DOF.CSV) of 2026-11-07
DOF_CSV = (
    "OAS,VERIFIED STATUS,COUNTRY,STATE,CITY,LATDEC,LONDEC,DMSLAT,DMSLON,TYPE,QUANTITY,AGL,AMSL,LIGHTING,ACCURACY,"
    "MARKING,FAA STUDY,ACTION,JDATE\n"
    "06-325101,U,US,CA,SAN CARLOS      ,37.504728,-122.255981,37 30 17.02N,122 15 21.53W,BLDG              ,1,00075,"
    "00095,N, 4D,N,2023AWP02711OE,A,2026164 \n"
    "06-039407,O,US,CA,SAN MATEO       ,37.507425,-122.275950,37 30 26.73N,122 16 33.42W,T-L TWR           ,1,00037,"
    "00439,N, 1A,N,2016AWP05752OE,A,2016300 \n"
    "06-002186,U,US,CA,SAN CARLOS      ,37.509445,-122.277223,37 30 34.00N,122 16 38.00W,TOWER             ,1,00053,"
    "00603,N, 4D,N,1993AWP00621OE,C,2014124 \n"
    "06-028443,O,US,CA,SAN CARLOS      ,37.510556,-122.250017,37 30 38.00N,122 15 00.06W,CTRL TWR          ,1,00061,"
    "00066,R, 1A,U,              ,A,2013051 \n"
    "06-021559,O,US,CA,HALF MOON BAY   ,37.515214,-122.379139,37 30 54.77N,122 22 44.90W,GEN UTIL          ,1,00040,"
    "01120,N, 5E,N,2011AWP01934OE,A,2011192 \n"
)
SAN_CARLOS = (-122.30, 37.50, -122.24, 37.52)  # Half Moon Bay is west of it
BAY = (-122.50, 37.35, -122.00, 37.70)


def _dof_zip(path: Path) -> Path:
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr("DOF.CSV", DOF_CSV)
    return path


def test_facility_map_cells_need_authorisation_with_their_ceiling() -> None:
    zones = seed.facility_map_zones(CELLS)
    props = {z["properties"]["ceiling_ft"]: z["properties"] for z in zones if z["properties"]["airports"] != "KNUQ, KSJC"}
    assert len(zones) == 4 and all(z["properties"]["zone"] == "yellow" for z in zones)
    sql = props[50]
    assert sql["name"] == "FAA facility map 50 ft: KSQL" and sql["ceiling_agl_m"] == 15.24
    assert sql["restriction"] == "REQ_AUTHORIZATION" and sql["airspace_class"] == "D" and sql["map_effective"] == "2026-10-29"
    assert "Class D airspace of San Carlos" in sql["note"] and "14 CFR 107.41" in sql["note"]
    assert "50 ft (15.24 m) AGL, the most the FAA may authorise" in sql["note"]
    assert props[100]["ceiling_agl_m"] == 30.48 and props[0]["ceiling_agl_m"] == 0
    assert "any height here needs further FAA coordination" in props[0]["note"]
    two = next(z["properties"] for z in zones if z["properties"]["airports"] == "KNUQ, KSJC")
    assert two["airspace_class"] == "C/D" and "Moffett Federal Airfield, Mineta San Jose Intl" in two["note"]

    for feature in zones:
        zone = zone_from_properties(feature["properties"], feature["geometry"], name=feature["properties"]["name"])
        state = _user_state(zone, "datapack", ZONE_RULE_PROFILES["faa_part107"])
        # authorisation at any height: the ceiling is how high it may go, never a height free of it
        assert needs_permission(zone) and state.permission_required and state.ceiling_agl_m is None
        assert state.rule_ceiling_agl_m == zone.ceiling_agl_m


def test_facility_map_refuses_a_ceiling_in_another_unit() -> None:
    cell = _cell(-122.25, 37.5, OBJECTID=1, CEILING=50, UNIT="Meters", APT1_ICAO="KSQL", AIRSPACE_1="D")
    with pytest.raises(ValueError, match="not feet"):
        seed.facility_map_zones([cell])


def test_facility_map_is_read_page_by_page(monkeypatch: pytest.MonkeyPatch) -> None:
    offsets: list[str] = []

    def fetch_bytes(url: str, **_: Any) -> bytes:
        query = parse_qs(urlsplit(url).query)
        assert query["geometry"] == ["-122.5,37.35,-122.0,37.7"] and query["f"] == ["geojson"]
        offsets.append(query["resultOffset"][0])
        first = offsets[-1] == "0"
        page = {"type": "FeatureCollection", "features": CELLS[:2] if first else CELLS[2:],
                "properties": {"exceededTransferLimit": True} if first else {}}
        return json.dumps(page).encode()

    monkeypatch.setattr(fetch, "fetch_bytes", fetch_bytes)
    assert len(seed.fetch_facility_map(BAY, say=lambda _m: None)) == 4 and offsets == ["0", "2"]

    monkeypatch.setattr(fetch, "fetch_bytes", lambda url, **_: b'{"error": {"code": 400, "message": "Invalid query"}}')
    with pytest.raises(ValueError, match="Invalid query"):
        seed.fetch_facility_map(BAY)


def test_dof_rows_become_obstacles_with_published_heights(tmp_path: Path) -> None:
    rows = list(seed.read_dof_csv(_dof_zip(tmp_path / "DAILY_DOF_CSV.zip")))
    feats = {f["properties"]["name"]: f["properties"] for f in seed.obstacles_from_dof(rows, SAN_CARLOS)}
    assert set(feats) == {"DOF 06-325101", "DOF 06-039407", "DOF 06-002186", "DOF 06-028443"}
    line = feats["DOF 06-039407"]
    assert line["kind"] == "power_tower" and line["height_m"] == 11.28 and line["height_source"] == "published"
    assert line["verified"] is True and line["accuracy"] == "1A" and line["updated"] == "2016-10-26"
    assert line["amsl_m"] == 133.81 and line["source"] == "faa_dof"
    assert feats["DOF 06-002186"]["kind"] == "tower" and feats["DOF 06-002186"]["verified"] is False
    assert feats["DOF 06-028443"]["kind"] == "control_tower" and feats["DOF 06-028443"]["faa_study"] is None
    assert feats["DOF 06-325101"]["kind"] == "building" and feats["DOF 06-325101"]["height_m"] == 22.86
    (tmp_path / "bad.zip").write_bytes(b"not a zip")
    with pytest.raises(ValueError, match="not a readable zip"):
        list(seed.read_dof_csv(tmp_path / "bad.zip"))


def test_dof_obstacles_join_the_openstreetmap_ones(tmp_path: Path) -> None:
    osm = seed._feature("osm-n1", Point(-122.26, 37.51), {"kind": "mast", "height_m": 30.0, "source": "osm"})
    seed._write_geojson(tmp_path / "obstacles.geojson", [osm])
    entry = seed._layer(file="obstacles.geojson", source="osm_overpass", licence="ODbL 1.0", feature_count=1)
    dof = seed.obstacles_from_dof(list(seed.read_dof_csv(_dof_zip(tmp_path / "dof.zip"))), SAN_CARLOS)
    merged = seed.with_dof(tmp_path, entry, dof, dof_url="https://dof.test")
    again = seed.with_dof(tmp_path, merged, dof[:1])  # a new day's file replaces the DOF part only
    info = again.model_dump()
    assert info["source"] == "osm_overpass+faa_dof" and info["licence"] == "ODbL 1.0; Public domain (US Government work)"
    assert info["feature_count"] == 2 and info["dof_feature_count"] == 1 and info["dof_url"] == "https://dof.test"
    alone = seed.with_dof(tmp_path / "other", None, dof).model_dump()
    assert alone["source"] == "faa_dof" and alone["feature_count"] == 4


def _fake_downloads(monkeypatch: pytest.MonkeyPatch, cells: list[dict[str, Any]] | None) -> None:
    airports = (
        "ident,type,name,latitude_deg,longitude_deg,elevation_ft,iso_country,municipality,iata_code,scheduled_service,gps_code\n"
        "KSQL,small_airport,San Carlos Airport,37.511901,-122.249001,5,US,San Carlos,SQL,no,KSQL\n"
    )

    def download(url: str, dest: Path, **_: Any) -> Path:
        dest.parent.mkdir(parents=True, exist_ok=True)
        if url.endswith(".ZIP"):
            return _dof_zip(dest)
        dest.write_text("id,airport_ident\n" if url.endswith("runways.csv") else airports, encoding="utf-8")
        return dest

    def fetch_bytes(url: str, **_: Any) -> bytes:
        if cells is None:
            raise DataPackError("fetch_failed", "Download failed: HTTP 503 Service Unavailable")
        return json.dumps({"type": "FeatureCollection", "features": cells}).encode()

    def read_remote_mosaic(urls: list[str], bbox: Any, nodata: float, **_: Any) -> fetch.RemoteRaster:
        array = np.full((35, 50), 10.0, dtype=np.float32)
        return fetch.RemoteRaster(array=array, transform=from_origin(-122.5, 37.7, 0.01, 0.01), crs="EPSG:4326",
                                  nodata=nodata, sources=urls, missing=[])

    monkeypatch.setattr(fetch, "download", download)
    monkeypatch.setattr(fetch, "fetch_bytes", fetch_bytes)
    monkeypatch.setattr(fetch, "overpass_query", lambda query, **_: ({"elements": []}, "https://overpass.test/api"))
    def no_geoid(*_: Any, **__: Any) -> Any:
        raise DataPackError("fetch_failed", "offline")

    monkeypatch.setattr(fetch, "read_remote_mosaic", read_remote_mosaic)
    # no geoid grid in these packs: the layer is skipped, as when the CDN is down
    monkeypatch.setattr(fetch, "read_remote_window", no_geoid)


def test_us_bbox_pack_has_the_facility_map_dof_and_part_107(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _fake_downloads(monkeypatch, CELLS)
    region = seed.region_for_bbox("bay", BAY, "usa")
    root, status = seed.build_region_pack(region, tmp_path, name="bay", basemap=None, say=lambda _m: None)
    assert status["zones"] and status["dof"] and status["population"]
    pack = DataPack(root)
    assert pack.integrity == "verified" and pack.rule_profile == "faa_part107"
    zone_file = pack.zone_file()
    assert zone_file is not None and zone_file.pop("imported_utc")
    assert zone_file == {
        "source": "faa_uasfm", "feature_count": 4, "zones_in_file": 4, "published": "2026-10-29",
        "published_from": "MAP_EFF", "provider": "FAA", "licence": "Public domain (US Government work); FAA terms of use",
        "redistributable": True, "url": seed.SOURCES["faa_uasfm"].url}
    obstacles = pack.manifest.layers["obstacles"].model_dump()
    assert obstacles["source"] == "osm_overpass+faa_dof" and obstacles["dof_feature_count"] == 5
    assert any(a.startswith("Zones: FAA UAS Facility Maps") for a in pack.attribution)
    assert any(a.startswith("Obstacles: FAA Digital Obstacle File") for a in pack.attribution)

    rules = ZONE_RULE_PROFILES["faa_part107"]
    (hit,) = zones_for_geometry(Point(-122.2542, 37.5125), pack=pack, rules=rules, altitude_agl_m=60.0)
    assert hit.source == "datapack" and hit.zone == "yellow" and hit.permission_required
    assert hit.name == "FAA facility map 50 ft: KSQL" and hit.agl_margin_m == pytest.approx(15.24 - 60.0)
    assert zones_for_geometry(Point(-122.10, 37.60), pack=pack, rules=rules, altitude_agl_m=60.0) == []
    tallest = max(pack.obstacles(), key=lambda f: f.props["height_m"])
    assert tallest.props["name"] == "DOF 06-325101" and tallest.props["height_source"] == "published"


def test_us_pack_without_the_facility_map_has_no_zones_layer(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    _fake_downloads(monkeypatch, None)
    assert seed.main(["--bbox=-122.5,37.35,-122.0,37.7", "--name", "bay", "--iso3", "USA", "--dest", str(tmp_path)]) == 1
    out = capsys.readouterr().out
    assert "[zones] FAILED" in out and "faa ✗" in out and "--layers zones" in out
    root = tmp_path / "bay"
    # never an empty layer, which would read as "no controlled airspace here"
    assert "zones" not in DataPack(root).layers and DataPack(root).rule_profile == "faa_part107"

    _fake_downloads(monkeypatch, CELLS)
    assert seed.main(["--refetch", str(root), "--layers", "zones"]) == 0
    assert "[zones] 4 of 4 zones" in capsys.readouterr().out
    pack = DataPack(root)
    assert pack.integrity == "verified" and pack.manifest.layers["zones"].source == "faa_uasfm" and len(pack.zones()) == 4


def test_refetching_openstreetmap_obstacles_keeps_the_dof(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _fake_downloads(monkeypatch, CELLS)
    root, _ = seed.build_region_pack(seed.region_for_bbox("bay", BAY, "USA"), tmp_path, name="bay", basemap=None, say=lambda _m: None)
    mast = {"type": "node", "id": 7, "lat": 37.51, "lon": -122.26, "tags": {"man_made": "mast", "height": "30"}}
    monkeypatch.setattr(fetch, "overpass_query", lambda query, **_: ({"elements": [mast]}, "https://overpass.test/api"))
    sealed, fetched = seed.refetch_osm_layers(root, ["obstacles"], say=lambda _m: None)
    info = sealed.layers["obstacles"].model_dump()
    assert fetched == {"obstacles": True} and info["feature_count"] == 6 and info["dof_feature_count"] == 5
    assert {f.props["source"] for f in DataPack(root).obstacles()} == {"osm", "faa_dof"}
    assert DataPack(root).integrity == "verified"


def test_part_107_profile_and_us_text() -> None:
    rules = ZONE_RULE_PROFILES["faa_part107"]
    assert rules.jurisdiction == "US" and rules.rules == [] and rules.default_ceiling_agl_m == 121.92
    assert rules.default_ceiling_exceeded_zone == "yellow" and "107.51(b)" in rules.reference and "107.41" in rules.reference
    assert "B4UFLY" in zones_notice("US") and "Digital Sky" not in zones_notice("US")
    assert "FAA UAS Facility Maps" in official_map("US") and "B4UFLY" in airspace_disclaimer("US")
    assert "Digital Sky" in official_map("IN") and official_map("EU") == "the national authority's official map"


def test_cli_us_pack_arguments() -> None:
    # a west longitude starts with a minus, so argparse needs the "=" form
    args = seed._parse_args(["--bbox=-122.5,37.35,-122.0,37.7", "--name", "bay", "--iso3", "USA"])
    assert seed.region_for_bbox(args.name, args.bbox, args.iso3).iso3 == "USA"
    assert seed._parse_args(["--seal", "x", "--rule-profile", "faa_part107"]).rule_profile == "faa_part107"


@pytest.mark.network
@pytest.mark.slow
def test_the_faa_layers_answer(tmp_path: Path) -> None:
    # San Carlos (KSQL): a small area with class D cells and DOF obstacles
    cells = seed.fetch_facility_map(SAN_CARLOS, say=lambda _m: None)
    zones = seed.facility_map_zones(cells)
    assert zones and {z["properties"]["ceiling_ft"] for z in zones} <= {0, 50, 100, 150, 200, 250, 300, 350, 400}
    assert any(z["properties"]["airports"] == "KSQL" for z in zones)
    dof = seed.dof_layer(tmp_path, None, SAN_CARLOS, tmp_path / "cache", say=lambda _m: None)
    assert dof.model_dump()["dof_feature_count"] > 10

