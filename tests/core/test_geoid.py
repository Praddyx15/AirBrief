"""Geoid heights: the pack layer, heights above the ellipsoid, ellipsoid zone limits.

Known answers for EGM2008: the four grid nodes around each point, copied from
``https://cdn.proj.org/us_nga_egm08_25.tif`` (2.5′ nodes on multiples of 1/24°), and the geoid
height PROJ 9 gives there (``EPSG:4979`` → ``EPSG:4326+3855`` with that grid, bilinear): an
independent reading of the same grid. NGA's published EGM96 point values (the F477 test points)
are a second, coarser check: the two models differ by less than 1 m at those points.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest
import rasterio
from rasterio.transform import from_origin
from shapely.geometry import Point, box, mapping

from airbrief_core.analyses import flight_audit
from airbrief_core.analyses.base import AnalysisContext
from airbrief_core.analyses.heights import flight_level, height_issues, resolve_heights, takeoff_point
from airbrief_core.analyses.zones import classify_points, zone_hits_by_activity
from airbrief_core.data import DataPack
from airbrief_core.data.raster import RasterSampler
from airbrief_core.models.analyses import AuditTrackInput, FlightAuditParams
from airbrief_core.models.common import UserZone
from airbrief_core.models.presets import DEFAULT_ZONE_RULES
from seed.datapack import CITY_CENTRE, synthetic_elevation, synthetic_geoid_height

RES = 1.0 / 24.0

# (lon, lat, top-left node in 1/24°, nodes [[NW, NE], [SW, SE]], PROJ's N, NGA's EGM96 N or None)
EGM2008_POINTS = [
    (77.5946, 12.9716, (1862, 312), [[-86.0202407836914, -86.03204345703125], [-86.21749114990234, -86.22468566894531]],
     -86.1570, None),
    (-90.220845, 38.628155, (-2166, 928), [[-31.805208206176758, -31.788101196289062], [-31.706527709960938, -31.690065383911133]],
     -31.7024, -31.628),
    (102.448729, 46.874319, (2458, 1125), [[-44.42945098876953, -44.40861129760742], [-44.38530349731445, -44.362979888916016]],
     -44.4127, -43.575),
    (0.0023, -0.466744, (0, -11), [[17.42054557800293, 17.43584442138672], [17.458873748779297, 17.472463607788086]],
     17.4291, 17.329),
]


def _grid(tmp_path: Path, node: tuple[int, int], values: list[list[float]]) -> RasterSampler:
    """A 2 × 2 GeoTIFF whose pixel centres are the grid nodes, as the pack builder writes them."""
    lon0, lat0 = node[0] * RES, node[1] * RES
    path = tmp_path / f"geoid_{node[0]}_{node[1]}.tif"
    with rasterio.open(path, "w", driver="GTiff", width=2, height=2, count=1, dtype="float32", crs="EPSG:4326",
                       transform=from_origin(lon0 - RES / 2, lat0 + RES / 2, RES, RES)) as dst:
        dst.write(np.array(values, dtype=np.float32), 1)
    return RasterSampler(path, kind="geoid", units="m")


@pytest.mark.parametrize(("lon", "lat", "node", "values", "proj", "egm96"), EGM2008_POINTS)
def test_egm2008_heights_match_proj(tmp_path: Path, lon: float, lat: float, node: tuple[int, int],
                                    values: list[list[float]], proj: float, egm96: float | None) -> None:
    n = float(_grid(tmp_path, node, values).sample(lon, lat))
    assert n == pytest.approx(proj, abs=1e-3)
    if egm96 is not None:
        assert n == pytest.approx(egm96, abs=1.0)


def test_synthetic_pack_geoid(synthetic_pack: DataPack) -> None:
    geoid = synthetic_pack.geoid()
    assert geoid is not None and "geoid" in synthetic_pack.layers
    entry = synthetic_pack.manifest.layers["geoid"].model_dump()
    assert entry["units"] == "m" and entry["resolution_deg"] == pytest.approx(RES)
    # a plane, so interpolating between the nodes is exact (float32 storage aside)
    lons = np.array([CITY_CENTRE[0], 77.31, 77.94, 77.6])
    lats = np.array([CITY_CENTRE[1], 13.29, 12.71, 13.0])
    assert geoid.sample(lons, lats) == pytest.approx(synthetic_geoid_height(lons, lats), abs=1e-4)
    assert float(geoid.sample(*CITY_CENTRE)) == pytest.approx(-86.16, abs=1e-4)


def test_flight_level_above_the_ellipsoid() -> None:
    assert flight_level("ellipsoid", 1000.0, None, -86.16) == pytest.approx(1086.16)
    assert flight_level("ellipsoid", 1000.0, 900.0, None) == pytest.approx(1000.0)  # no grid: N taken as 0
    assert flight_level("amsl", 1000.0, None, -86.16) == pytest.approx(1000.0)


def test_ellipsoid_plan_becomes_amsl_with_the_grid(synthetic_pack: DataPack) -> None:
    lons = np.array([77.59, 77.60, 77.61])
    lats = np.array([12.97, 12.97, 12.97])
    agl, amsl, takeoff, issues = resolve_heights(
        lons, lats, synthetic_pack.dem(), "ellipsoid", 870.0, takeoff_lonlat=CITY_CENTRE, geoid=synthetic_pack.geoid()
    )
    # N = −86.16 m at the take-off point: 870 m above the ellipsoid is 956.16 m AMSL everywhere
    assert amsl == pytest.approx(np.full(3, 956.16), abs=1e-3)
    ground = synthetic_elevation(lons, lats)
    assert agl == pytest.approx(956.16 - ground, abs=0.05)
    assert takeoff == pytest.approx(float(synthetic_elevation(*CITY_CENTRE)), abs=0.05)
    codes = {i.code: i for i in issues}
    assert "geoid_applied" in codes and "N = -86.16 m" in codes["geoid_applied"].message
    assert "vertical_reference_approximated" not in codes


def test_without_a_grid_the_reference_is_approximated(synthetic_pack: DataPack) -> None:
    lons, lats = np.array([77.59]), np.array([12.97])
    _, amsl, _, issues = resolve_heights(lons, lats, synthetic_pack.dem(), "ellipsoid", 870.0, takeoff_lonlat=CITY_CENTRE)
    assert amsl == pytest.approx([870.0])
    (note,) = [i for i in issues if i.code == "vertical_reference_approximated"]
    assert note.severity == "warning"
    # AMSL plans: the note only without a grid
    assert any(i.code == "vertical_reference_approximated" for i in height_issues("amsl", [900.0], 900.0))
    assert not height_issues("amsl", [900.0], 900.0, -86.16)


def test_takeoff_point_carries_the_geoid_height(synthetic_pack: DataPack) -> None:
    point = takeoff_point(Point(CITY_CENTRE), None, synthetic_pack.dem(), None, geoid=synthetic_pack.geoid())
    assert point.geoid_height_m == pytest.approx(-86.16, abs=1e-3)
    assert takeoff_point(Point(CITY_CENTRE), None, synthetic_pack.dem(), None).geoid_height_m is None


def test_ellipsoid_zone_limits_use_the_grid(synthetic_pack: DataPack, monkeypatch: pytest.MonkeyPatch) -> None:
    square = mapping(box(CITY_CENTRE[0] - 0.005, CITY_CENTRE[1] - 0.005, CITY_CENTRE[0] + 0.005, CITY_CENTRE[1] + 0.005))
    lon, lat = np.array([CITY_CENTRE[0]]), np.array([CITY_CENTRE[1]])
    ground = float(synthetic_pack.dem().sample(lon, lat)[0])
    n = float(synthetic_pack.geoid().sample(lon, lat)[0])
    zone = UserZone(name="Above 1,100 m HAE", zone="red", geometry=square, lower_limit_m=1100.0, vertical_reference="WGS84")
    start_agl = 1100.0 - n - ground  # about 268 m above this ground

    def state(z: UserZone, agl: float) -> str:
        return classify_points(lon, lat, pack=synthetic_pack, rules=DEFAULT_ZONE_RULES, user_zones=[z], agl=agl)[0].zone

    assert state(zone, start_agl - 5.0) != "red"
    assert state(zone, start_agl + 5.0) == "red"
    _, inactive = zone_hits_by_activity(Point(CITY_CENTRE), pack=synthetic_pack, rules=DEFAULT_ZONE_RULES,
                                        user_zones=[zone], altitude_agl_m=start_agl - 5.0)
    assert inactive and inactive[0].inactive_reason.startswith("Above the planned height")

    # without a grid the band is widened by the geoid's range: it starts 85.4 m lower
    monkeypatch.setattr(synthetic_pack, "geoid", lambda: None)
    assert state(zone.model_copy(), start_agl - 5.0) == "red"


# covers: LLR-AUD-007
def test_track_heights_above_the_ellipsoid(synthetic_pack: DataPack) -> None:
    lons = [77.488, 77.489, 77.490]
    alts = [830.0, 950.0, 830.0]
    track = AuditTrackInput(coordinates=[[lo, 12.902, a] for lo, a in zip(lons, alts, strict=True)], times=[0.0, 5.0, 10.0])
    params = FlightAuditParams(track=track, track_heights="ellipsoid", calibration="none")
    result = flight_audit.run(params, AnalysisContext(datapack=synthetic_pack))
    n = synthetic_geoid_height(np.array(lons), np.full(3, 12.902))
    assert result.altitude_reference == "terrain_raw"
    assert [p.altitude_amsl_m for p in result.profile] == pytest.approx(list(np.array(alts) - n), abs=0.01)
    assert any(i.code == "geoid_applied" for i in result.issues)
    assert not any(i.code == "track_heights_assumed" for i in result.issues)


# covers: LLR-AUD-007
def test_track_heights_above_the_ellipsoid_without_a_grid(synthetic_pack: DataPack, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(synthetic_pack, "geoid", lambda: None)
    alts = [830.0, 950.0, 830.0]
    track = AuditTrackInput(coordinates=[[lo, 12.902, a] for lo, a in zip([77.488, 77.489, 77.490], alts, strict=True)])
    params = FlightAuditParams(track=track, track_heights="ellipsoid", calibration="none")
    result = flight_audit.run(params, AnalysisContext(datapack=synthetic_pack))
    assert [p.altitude_amsl_m for p in result.profile] == pytest.approx(alts, abs=0.01)
    assert any(i.code == "vertical_reference_approximated" for i in result.issues)
    assert not any(i.code == "geoid_applied" for i in result.issues)


@pytest.mark.network
@pytest.mark.slow
def test_egm2008_window_from_the_proj_cdn(tmp_path: Path) -> None:
    from seed.datapack import geoid_layer

    entry = geoid_layer((77.5, 12.9, 77.7, 13.1), tmp_path / "geoid.tif")
    assert entry.source == "egm2008" and entry.model_dump()["resolution_deg"] == pytest.approx(RES)
    n = RasterSampler(tmp_path / "geoid.tif").sample(np.array([CITY_CENTRE[0], 77.5]), np.array([CITY_CENTRE[1], 12.9]))
    assert n[0] == pytest.approx(-86.1570, abs=1e-3)
    assert np.isfinite(n[1])  # the margin of nodes keeps the corner interpolated
