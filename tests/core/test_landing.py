"""Land cover and emergency landing candidates: the OSM land-cover layer (classes from tags, the
smallest area wins, the Overpass converter, the synthetic pack's areas) and the landing candidates
of the ground-risk operational volume, with known answers on the synthetic pack's knoll: a flat
field beats a slope beats a built-up area of the same population.

covers: REQ-GRK-005, LLR-GRK-013
"""

from __future__ import annotations

import math
import shutil
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from shapely.geometry import box, shape

from airbrief_core.analyses.base import AnalysisContext
from airbrief_core.analyses.groundrisk import LAND_COVER_SCORES, landing_factors, landing_score, run
from airbrief_core.data import DataPack
from airbrief_core.data.datapack import DEFAULT_FILES, DataPackManifest, LayerEntry, write_manifest
from airbrief_core.data.landcover import LandCoverIndex, land_cover_of
from airbrief_core.data.vectors import PolygonFeature
from airbrief_core.geo.geodesic import distance_m
from airbrief_core.geo.transform import geometry_to_geojson
from airbrief_core.models.analyses import GroundRiskParams, GroundRiskResult
from airbrief_core.models.presets import UAS_PRESETS
from seed.datapack import landcover_from_overpass, landcover_query

QUAD = UAS_PRESETS["mapping_quad"]
FIELD = (77.3710, 13.0200)  # flat meadow 1.3 km west of the knoll's top
FLANK = (77.3812, 13.0200)  # meadow on the knoll's west flank, 195 m from the top
VILLAGE = (77.3945, 13.0200)  # flat and built-up, 1.2 km east of the top
HEBBAL_LAKE = (77.5900, 13.0450)


def _run(pack: DataPack, geometry: dict[str, Any], **kw: Any) -> GroundRiskResult:
    params = {"geometry": geometry, "max_dimension_m": QUAD.max_dimension_m, "max_speed_ms": QUAD.max_speed_ms,
              "takeoff_mass_kg": QUAD.takeoff_mass_kg, "volume": QUAD.volume.model_dump(), "adjacent_area": False, **kw}
    return run(GroundRiskParams.model_validate(params), AnalysisContext(datapack=pack))


def _point(lonlat: tuple[float, float]) -> dict[str, Any]:
    return {"type": "Point", "coordinates": list(lonlat)}


@pytest.mark.parametrize(
    ("tags", "expected"),
    [
        ({"landuse": "meadow"}, ("grass_open", "landuse=meadow")),
        ({"landuse": "reservoir", "natural": "water"}, ("water", "natural=water")),
        ({"natural": "wood", "landuse": "forest"}, ("forest", "natural=wood")),
        ({"leisure": "pitch"}, ("grass_open", "leisure=pitch")),
        ({"landuse": "residential", "leisure": "park"}, ("built_up", "landuse=residential")),
        ({"landuse": "orchard"}, ("farmland", "landuse=orchard")),
        ({"landuse": "quarry"}, ("other", "landuse=quarry")),
        ({"building": "yes"}, None),
        ({"leisure": "stadium"}, None),
    ],
)
# covers: LLR-RAS-015
def test_land_cover_of_osm_tags(tags: dict[str, str], expected: tuple[str, str] | None) -> None:
    assert land_cover_of(tags) == expected


# covers: LLR-RAS-015
def test_the_smallest_area_gives_the_class() -> None:
    town = PolygonFeature("town", box(0.0, 0.0, 0.1, 0.1), {"land_cover": "built_up", "tag": "landuse=residential"})
    park = PolygonFeature("park", box(0.02, 0.02, 0.05, 0.05), {"land_cover": "grass_open", "tag": "leisure=park"})
    pond = PolygonFeature("pond", box(0.03, 0.03, 0.035, 0.035), {"land_cover": "water", "tag": "natural=water"})
    lava = PolygonFeature("lava", box(0.0, 0.0, 1.0, 1.0), {"land_cover": "lava"})  # not a class: left out
    index = LandCoverIndex([lava, town, pond, park])
    assert len(index) == 3
    classes, tags = index.classify([0.01, 0.025, 0.032, 0.5, math.nan], [0.01, 0.025, 0.032, 0.5, 0.0])
    assert classes == ["built_up", "grass_open", "water", None, None]
    assert tags == ["landuse=residential", "leisure=park", "natural=water", None, None]
    assert LandCoverIndex().classify([0.0], [0.0]) == ([None], [None])


def _ring(lon: float, lat: float, half: float) -> list[dict[str, float]]:
    corners = [(-1, -1), (1, -1), (1, 1), (-1, 1), (-1, -1)]
    return [{"lon": lon + dx * half, "lat": lat + dy * half} for dx, dy in corners]


def test_land_cover_from_overpass() -> None:
    query = landcover_query((77.3, 12.7, 77.9, 13.3))
    assert 'wr["landuse"~"^(reservoir|basin|residential|' in query and 'wr["leisure"~"^(park|pitch|' in query
    assert query.endswith(");out geom;")
    green = _ring(77.0, 13.0, 0.0005)  # 0.001° square: about 108 m × 111 m
    payload = {"elements": [
        {"type": "way", "id": 1, "tags": {"landuse": "meadow", "name": "Village green"}, "geometry": green},
        {"type": "way", "id": 1, "tags": {"landuse": "meadow"}, "geometry": green},
        {"type": "way", "id": 2, "tags": {"landuse": "farmland"}, "geometry": _ring(77.01, 13.0, 0.0002)},  # ≈ 1,900 m²
        {"type": "way", "id": 3, "tags": {"building": "yes"}, "geometry": green},
        {"type": "way", "id": 4, "tags": {"landuse": "forest"}, "geometry": green[:-1]},  # not closed
        {"type": "relation", "id": 5, "tags": {"type": "multipolygon", "natural": "wood"}, "members": [
            {"type": "way", "role": "outer", "geometry": _ring(77.02, 13.0, 0.001)},
            {"type": "way", "role": "inner", "geometry": _ring(77.02, 13.0, 0.00025)},
        ]},
    ]}
    features = landcover_from_overpass(payload)
    assert [f["id"] for f in features] == ["osm-w1", "osm-r5"]
    meadow, wood = (f["properties"] for f in features)
    assert meadow["land_cover"] == "grass_open" and meadow["tag"] == "landuse=meadow" and meadow["name"] == "Village green"
    cell_m2 = 0.001 * 111_320.0 * 0.001 * 110_574.0 * math.cos(math.radians(13.0))
    assert meadow["area_m2"] == pytest.approx(cell_m2, rel=0.01)
    assert wood["land_cover"] == "forest" and wood["area_m2"] == pytest.approx((4.0 - 0.25) * cell_m2, rel=0.01)
    assert len(shape(features[1]["geometry"]).interiors) == 1


def test_synthetic_pack_land_cover_and_knoll(synthetic_pack: DataPack) -> None:
    entry = synthetic_pack.manifest.layers["landcover"]
    assert entry.file == "landcover.geojson" and entry.source == "synthetic"
    index = synthetic_pack.landcover()
    assert len(index) == 6
    classes, _tags = index.classify(*zip(FIELD, FLANK, VILLAGE, (77.3897, 13.0200), (77.4900, 12.9050), strict=True))
    assert classes == ["grass_open", "grass_open", "built_up", None, "farmland"]
    dem = synthetic_pack.dem()
    assert dem is not None
    slope = dem.slope_deg(*zip(FIELD, FLANK, VILLAGE, strict=True))
    assert slope[0] < 0.5 and 9.0 < slope[1] < 11.0 and slope[2] < 0.5
    population = synthetic_pack.population()
    assert population is not None
    assert np.allclose(population.density_per_km2(*zip(FIELD, FLANK, VILLAGE, strict=True)), 250.0, rtol=0.01)


def test_landing_score_by_hand() -> None:
    factors = landing_factors(
        [0.0, 7.5, 15.0, 30.0, math.nan],
        ["grass_open", "farmland", "forest", "built_up", None],
        [0.0, 49.0, 50_000.0, 99_999.0, math.nan],
    )
    assert factors["slope"].tolist() == pytest.approx([1.0, 0.5, 0.0, 0.0, 0.0])
    assert factors["land_cover"].tolist() == [1.0, 0.8, 0.1, 0.0, 0.4]
    people = 1.0 - math.log10(50.0) / math.log10(50_001.0)
    assert factors["population"].tolist() == pytest.approx([1.0, people, 0.0, 0.0, 0.0])
    # 40 % slope + 40 % land cover + 20 % population, out of 100.
    assert landing_score(factors).tolist() == pytest.approx([100.0, 20.0 + 32.0 + 20.0 * people, 4.0, 0.0, 16.0])
    assert LAND_COVER_SCORES["water"] == 0.0


def test_a_flat_field_beats_a_slope_beats_a_built_up_area(synthetic_pack: DataPack) -> None:
    best = {}
    for name, where in (("field", FIELD), ("slope", FLANK), ("village", VILLAGE)):
        landing = _run(synthetic_pack, _point(where)).landing
        assert landing is not None and landing.candidates and landing.grid_m == 30.0
        best[name] = landing.candidates[0]
    field, slope, village = best["field"], best["slope"], best["village"]
    # One population (250 people/km²): slope and land cover make the margins.
    assert field.score == pytest.approx(89.6, abs=0.3)
    assert 60.0 < slope.score < 67.0
    assert village.score == pytest.approx(49.6, abs=0.3)
    assert field.score - slope.score > 20.0 and slope.score - village.score > 10.0
    assert field.id == "0_0"  # equal scores go to the cell under the flight geography
    assert field.reasons == ["Nearly level (0.1°).", "Grass or open ground (landuse=meadow).",
                             "About 250 people/km² (< 500 people/km²)."]
    assert slope.slope_deg is not None and 9.0 < slope.slope_deg < 11.0
    assert slope.reasons[0] == f"Steep ({slope.slope_deg:.1f}°): the aircraft may slide or tip over."
    assert village.land_cover == "built_up" and village.breakdown["land_cover"] == 0.0
    assert village.reasons[1] == "Built-up (landuse=residential): buildings, roads and people."


def test_one_volume_lists_the_flat_meadow_first_and_the_village_last(synthetic_pack: DataPack) -> None:
    strip = geometry_to_geojson(box(77.369, 13.018, 77.397, 13.022))
    result = _run(synthetic_pack, strip)
    landing = result.landing
    assert landing is not None and landing.land_cover_layer and landing.dem is not None and landing.dem.synthetic
    candidates = landing.candidates
    assert [c.rank for c in candidates] == list(range(1, 11))
    assert [c.score for c in candidates] == sorted((c.score for c in candidates), reverse=True)
    assert candidates[0].land_cover == "grass_open" and (candidates[0].slope_deg or 0.0) < 1.0
    assert candidates[-1].land_cover == "built_up"
    # Spread over the volume: every two at least the separation apart.
    for i, a in enumerate(candidates):
        for b in candidates[i + 1:]:
            assert float(distance_m(a.lon, a.lat, b.lon, b.lat)) > landing.min_separation_m - 1.0
    features = result.layers["landing_candidates"]["features"]
    assert [f["properties"]["rank"] for f in features] == list(range(1, 11))
    assert features[0]["geometry"]["coordinates"] == pytest.approx([candidates[0].lon, candidates[0].lat])
    assert features[0]["properties"]["reasons"] == " ".join(candidates[0].reasons)
    assert "Landing candidates:" in result.method and "not cleared landing sites" in result.method


@pytest.mark.parametrize("where", ["fair", "lake"])
def test_water_and_assembly_venues_are_left_out(synthetic_pack: DataPack, where: str) -> None:
    if where == "fair":
        fair = {"name": "Cattle fair", "geometry": geometry_to_geojson(box(77.3700, 13.0190, 77.3720, 13.0210))}
        result = _run(synthetic_pack, _point(FIELD), assemblies=[fair])
    else:
        result = _run(synthetic_pack, _point(HEBBAL_LAKE))
    landing = result.landing
    assert landing is not None and landing.candidates == []
    assert landing.cells_scored == 0 and landing.cells_excluded > 0
    assert any(i.code == "no_landing_candidates" for i in result.issues)


@pytest.fixture(scope="module")
def bare_pack(synthetic_pack: DataPack, tmp_path_factory: pytest.TempPathFactory) -> DataPack:
    """The synthetic terrain and population, without a land-cover layer."""
    root: Path = tmp_path_factory.mktemp("bare") / "bare"
    root.mkdir()
    for key in ("dem", "population"):
        source = synthetic_pack.path(key)
        assert source is not None
        shutil.copyfile(source, root / DEFAULT_FILES[key])
    layers = {key: LayerEntry(file=DEFAULT_FILES[key], source="synthetic") for key in ("dem", "population")}
    write_manifest(root, DataPackManifest(name="bare", bbox=synthetic_pack.bbox.as_list(), layers=layers))
    return DataPack(root)


def test_without_land_cover_the_slope_and_population_still_count(bare_pack: DataPack) -> None:
    result = _run(bare_pack, _point(FIELD))
    landing = result.landing
    assert landing is not None and not landing.land_cover_layer
    best = landing.candidates[0]
    assert best.land_cover is None and best.land_cover_tag is None
    assert best.reasons[1] == "Land cover unknown: the data pack has no land-cover layer."
    # Land cover counts as "other" (0.4): 100 × (0.4 × 0.994 + 0.4 × 0.4 + 0.2 × 0.489).
    assert best.score == pytest.approx(65.5, abs=0.3)
    assert any(i.code == "landcover_layer_missing" for i in result.issues)
