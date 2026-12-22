"""Rule sets per country: New Zealand's Part 101 band, and which rules a new pack takes from its country.

covers: REQ-ZON-001, REQ-ZON-010, LLR-ZON-017
covers: LLR-MOD-001
"""

from __future__ import annotations

import numpy as np
import pytest
from pyproj import Geod

from airbrief_core.analyses.zones import classify_points
from airbrief_core.data.datapack import DataPack
from airbrief_core.models.presets import (
    AU_CONTROLLED_AERODROMES,
    NZ_PART_101_ZONE_RULES,
    ZONE_RULE_PROFILES,
    country_profile,
)

GEOD = Geod(ellps="WGS84")
VOBG = (77.6682, 12.9499)  # HAL in the synthetic pack: a mapped outline 3.6 km by 1 km


def _south(km: float) -> tuple[float, float]:
    lon, lat, _ = GEOD.fwd(VOBG[0], VOBG[1], 180.0, km * 1000.0)
    return float(lon), float(lat)


def test_new_zealand_band_is_4_km_from_the_boundary(synthetic_pack: DataPack) -> None:
    # the outline reaches about 0.5 km south of the reference point
    near, beyond = _south(4.0), _south(5.5)
    lons, lats = np.array([VOBG[0], near[0], beyond[0]]), np.array([VOBG[1], near[1], beyond[1]])
    on, within, outside = classify_points(lons, lats, pack=synthetic_pack, rules=NZ_PART_101_ZONE_RULES, agl=100.0)
    assert on.zone == "yellow" and on.permission_required
    assert within.zone == "yellow" and within.permission_required
    assert outside.zone == "green" and outside.ceiling_agl_m == pytest.approx(121.92)
    above = classify_points(lons[2:], lats[2:], pack=synthetic_pack, rules=NZ_PART_101_ZONE_RULES, agl=130.0)[0]
    assert above.zone == "yellow"


def test_new_zealand_rules_say_where_they_come_from() -> None:
    rules = ZONE_RULE_PROFILES["nz_part101"]
    assert rules.jurisdiction == "NZ"
    assert "CATI 101-1" in rules.reference and "22 December 2025" in rules.reference
    assert "https://www.airshare.co.nz" in rules.reference
    kinds = {k for r in rules.rules for k in r.aerodrome_types}
    assert kinds == {"large_airport", "medium_airport", "small_airport", "heliport", "seaplane_base"}


@pytest.mark.parametrize(
    ("iso3", "profile"),
    [
        ("USA", "faa_part107"), ("pri", "faa_part107"), ("DEU", "eu_open"), ("CHE", "eu_open"),
        ("NZL", "nz_part101"), ("AUS", "au_part101"), ("IND", "dgca_2021"), ("KEN", None), (None, None),
        ("GBR", "uk_caa"), ("BRA", "br_decea"),
    ],
)
def test_a_new_pack_takes_its_country_rules(iso3: str | None, profile: str | None) -> None:
    assert country_profile(iso3) == profile


def test_a_rule_can_name_its_aerodromes(synthetic_pack: DataPack) -> None:
    # Australia's no-fly zone only around the aerodromes the instrument names: here only HAL
    au = ZONE_RULE_PROFILES["au_part101"]
    only_hal = au.model_copy(update={"rules": [type(r).model_validate({**r.model_dump(), "idents": [" vobg"]}) for r in au.rules]})
    near = _south(3.0)
    lons, lats = np.array([near[0]]), np.array([near[1]])
    state = classify_points(lons, lats, pack=synthetic_pack, rules=only_hal, agl=60.0)[0]
    assert state.zone == "red" and state.permission_required
    # none of the synthetic (Indian) aerodromes is on Australia's list
    assert classify_points(lons, lats, pack=synthetic_pack, rules=au, agl=60.0)[0].zone == "green"


def test_brazil_frz_steps_up_from_the_aerodrome(synthetic_pack: DataPack) -> None:
    # distances from HAL's outline, about 0.5 km south of its reference point
    br = ZONE_RULE_PROFILES["br_decea"]
    inside, step_b, beyond = _south(1.5), _south(2.6), _south(4.3)
    lons, lats = np.array([inside[0], step_b[0], beyond[0]]), np.array([inside[1], step_b[1], beyond[1]])
    a, b, out = classify_points(lons, lats, pack=synthetic_pack, rules=br, agl=20.0)
    assert a.zone == "yellow" and a.permission_required
    assert b.zone == "green" and b.ceiling_agl_m == pytest.approx(30.48)
    assert out.zone == "green" and out.ceiling_agl_m == pytest.approx(120.0)
    above = classify_points(lons[1:2], lats[1:2], pack=synthetic_pack, rules=br, agl=40.0)[0]
    assert above.zone == "yellow"


def test_brazilian_rules_say_where_they_come_from() -> None:
    rules = ZONE_RULE_PROFILES["br_decea"]
    assert rules.jurisdiction == "BR" and rules.default_ceiling_agl_m == 120.0
    assert "ICA 100-40" in rules.reference and "Art. 14" in rules.reference and "Art. 38" in rules.reference
    # what isn't drawn is said: the approach and departure sectors above all
    assert "SARPAS" in rules.reference and "ZAD" in rules.reference
    steps = [(r.inner_km, r.outer_km, r.ceiling_agl_m) for r in rules.rules[0].rings]
    assert steps == [(0.0, 1.74, None), (1.74, 2.35, 30.48), (2.35, 2.96, 60.96), (2.96, 3.57, 91.44)]
    assert {k for r in rules.rules for k in r.aerodrome_types} == {"large_airport", "medium_airport", "small_airport", "heliport"}


def test_australian_rules_say_where_they_come_from() -> None:
    rules = ZONE_RULE_PROFILES["au_part101"]
    assert rules.jurisdiction == "AU" and rules.default_ceiling_agl_m == pytest.approx(121.92)
    assert "OAR 086/26" in rules.reference and "101.238" in rules.reference and "MOS 4.02" in rules.reference
    assert len(AU_CONTROLLED_AERODROMES) == 42 and {"YSSY", "YMML", "YPDN", "YBTL", "YWLM"} <= set(AU_CONTROLLED_AERODROMES)
    band = rules.rules[0].rings[0]
    assert band.zone == "red" and band.outer_km == pytest.approx(5.556)
    assert all(r.idents == AU_CONTROLLED_AERODROMES for r in rules.rules)
