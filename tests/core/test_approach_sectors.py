"""Approach and departure sectors (ApproachSectors): Brazil's ZAD off the runway ends of HAL in
the synthetic pack, whose one runway runs east-west, 1,650 m either side of the reference point.

covers: REQ-ZON-003
"""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import numpy as np
import pytest
from pyproj import Geod
from shapely.geometry import Point, shape

from airbrief_core.analyses import flight_audit
from airbrief_core.analyses.zones import band_evidence, classify_points, ring_polygons, zones_for_geometry
from airbrief_core.data.datapack import DataPack
from airbrief_core.models.presets import ZONE_RULE_PROFILES

GEOD = Geod(ellps="WGS84")
VOBG = (77.6682, 12.9499)
BR = ZONE_RULE_PROFILES["br_decea"]


def _from_east_end(km: float, off_axis_deg: float = 0.0) -> tuple[float, float]:
    """A point ``km`` from the runway's east end, ``off_axis_deg`` north of its extended centreline."""
    end = GEOD.fwd(VOBG[0], VOBG[1], 90.0, 1650.0)
    lon, lat, _ = GEOD.fwd(end[0], end[1], 90.0 - off_axis_deg, km * 1000.0)
    return float(lon), float(lat)


def _states(pack: DataPack, points: list[tuple[float, float]], agl: float = 20.0) -> list:
    lons, lats = np.array([p[0] for p in points]), np.array([p[1] for p in points])
    return classify_points(lons, lats, pack=pack, rules=BR, agl=agl)


def test_the_frz_reaches_further_off_the_runway_ends(synthetic_pack: DataPack) -> None:
    # 3 km past the end the surrounding zone would allow 200 ft; in the sector it's FRZ from the ground
    ground, step, clear = _states(synthetic_pack, [_from_east_end(3.0), _from_east_end(4.0), _from_east_end(7.0)])
    assert ground.zone == "yellow" and ground.permission_required and ground.distance_from == "runway_end"
    assert ground.label.startswith("Approach sector, 0–3.55 km")
    assert step.zone == "green" and step.ceiling_agl_m == pytest.approx(30.48)
    assert clear.zone == "green" and clear.ceiling_agl_m == pytest.approx(120.0)
    # above a step's ceiling it is FRZ again
    (high,) = _states(synthetic_pack, [_from_east_end(4.0)], agl=40.0)
    assert high.zone == "yellow" and high.permission_required


def test_a_sector_is_20_degrees_either_side_of_the_centreline(synthetic_pack: DataPack) -> None:
    inside, outside = _states(synthetic_pack, [_from_east_end(4.0, 15.0), _from_east_end(4.0, 30.0)])
    assert inside.ceiling_agl_m == pytest.approx(30.48)
    assert outside.ceiling_agl_m == pytest.approx(120.0)  # 3.6 km from the outline: past the surrounding steps too
    # and off the other end
    west = GEOD.fwd(VOBG[0], VOBG[1], 270.0, 1650.0 + 3000.0)
    (other_end,) = _states(synthetic_pack, [(float(west[0]), float(west[1]))])
    assert other_end.zone == "yellow" and other_end.distance_from == "runway_end"


def test_sectors_in_the_hits_the_evidence_and_the_map(synthetic_pack: DataPack) -> None:
    lon, lat = _from_east_end(4.0)
    hits = zones_for_geometry(Point(lon, lat).buffer(0.0005), pack=synthetic_pack, rules=BR, altitude_agl_m=20.0)
    (hit,) = [h for h in hits if h.ident == "VOBG"]
    assert hit.ring is not None and hit.ring.startswith("Approach sector, 3.55–4.48 km")
    assert hit.distance_from == "runway_end" and hit.distance_km == pytest.approx(4.0, abs=0.08)
    assert hit.agl_margin_m == pytest.approx(30.48 - 20.0)

    (band,) = [b for b in band_evidence(np.array([lon]), np.array([lat]), 20.0, pack=synthetic_pack, rules=BR,
                                        sample_kind="vertices") if b.ident == "VOBG"]
    assert band.band.startswith("Approach sector, 3.55–4.48 km") and band.distance_from == "runway_end"

    drawn = {f["id"]: f for f in ring_polygons(synthetic_pack, BR)["features"] if f["properties"]["ident"] == "VOBG"}
    assert {i for i in drawn if "approach" in i} == {f"VOBG-approach-{n}" for n in (1, 2, 3, 4)}
    first = shape(drawn["VOBG-approach-1"]["geometry"])
    assert first.contains(Point(*_from_east_end(3.0))) and not first.contains(Point(*_from_east_end(3.0, 30.0)))
    assert drawn["VOBG-approach-1"]["properties"]["distance_from"] == "runway_end"
    # a wedge off each end, 40 degrees wide and 3.55 km deep (less what the 300 m inset adds)
    assert first.geom_type == "MultiPolygon" and len(first.geoms) == 2


def _pack_copy(synthetic_pack_dir: Path, tmp_path: Path) -> Path:
    root = tmp_path / "demo"
    shutil.copytree(synthetic_pack_dir / "demo", root)
    return root


def test_without_a_runway_the_sector_steps_go_all_round(synthetic_pack_dir: Path, tmp_path: Path) -> None:
    from seed.datapack import seal_pack

    root = _pack_copy(synthetic_pack_dir, tmp_path)
    manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    del manifest["layers"]["runways"]
    (root / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    (root / "runways.geojson").unlink()
    seal_pack(root)
    pack = DataPack(root)

    # 2.5 km south of HAL's outline, square to the runway: the surrounding zone says 200 ft there
    south = GEOD.fwd(VOBG[0], VOBG[1], 180.0, 3000.0)
    (state,) = _states(pack, [(float(south[0]), float(south[1]))])
    assert state.zone == "yellow" and state.permission_required
    assert state.label.endswith("(no runway in the data pack: every direction)")
    assert state.distance_from == "perimeter"


def test_an_estimated_runway_gives_a_wider_sector_and_no_outline(synthetic_pack_dir: Path, tmp_path: Path) -> None:
    from seed.datapack import seal_pack

    root = _pack_copy(synthetic_pack_dir, tmp_path)
    runways = json.loads((root / "runways.geojson").read_text(encoding="utf-8"))
    for f in runways["features"]:
        f["properties"]["estimated"] = True
    (root / "runways.geojson").write_text(json.dumps(runways), encoding="utf-8")
    seal_pack(root)
    pack = DataPack(root)
    assert all(r.estimated for rs in pack.runways().values() for r in rs)

    # 25 degrees off the centreline: outside a surveyed runway's sector, inside an estimated one's
    inside, outside = _states(pack, [_from_east_end(4.0, 25.0), _from_east_end(4.0, 35.0)])
    assert inside.ceiling_agl_m == pytest.approx(30.48)
    assert inside.label.endswith("(runway direction estimated from its number)")
    assert outside.ceiling_agl_m == pytest.approx(120.0)

    # VOJK has a runway and no mapped boundary: an estimate is no outline to measure from
    jakkur = next(a for a in pack.aerodromes() if a.ident == "VOJK")
    near = GEOD.fwd(jakkur.lon, jakkur.lat, 0.0, 1500.0)
    (estimate,) = _states(pack, [(float(near[0]), float(near[1]))])
    (surveyed,) = classify_points(np.array([near[0]]), np.array([near[1]]), pack=DataPack(synthetic_pack_dir / "demo"), rules=BR, agl=20.0)
    assert (estimate.distance_from, surveyed.distance_from) == ("reference_point", "runway_hull")


def test_heliports_have_no_sectors_and_an_audit_raises_the_sector_steps_too() -> None:
    by_type = {t: r for r in BR.rules for t in r.aerodrome_types}
    assert by_type["heliport"].approach is None
    approach = by_type["large_airport"].approach
    assert approach is not None and (approach.half_angle_deg, approach.vertex_inset_m) == (20.0, 300.0)
    assert [(r.inner_km, r.outer_km, r.ceiling_agl_m) for r in approach.rings] == [
        (0.0, 3.55, None), (3.55, 4.48, 30.48), (4.48, 5.4, 60.96), (5.4, 6.32, 91.44)]

    raised = flight_audit._raised_band_ceilings(BR, 100.0)
    steps = raised.rules[0].approach
    assert steps is not None and [r.ceiling_agl_m for r in steps.rings] == [None, 100.0, 100.0, 100.0]
