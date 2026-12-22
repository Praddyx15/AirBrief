"""Regression tests for the problem reports in docs/lifecycle/10-configuration/problem-reports.md.

Each test names its report. PR-003 is in test_zones.py, PR-013 in test_groundrisk.py
(test_grid_is_coarsened_to_the_cell_limit), PR-012 is checked by ruff and mypy.

covers: LLR-BLD-005
"""

from __future__ import annotations

import json
import math
import os
import re
import shutil
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest

from airbrief_core import __version__
from airbrief_core.analyses import zones
from airbrief_core.analyses.groundrisk import density_band, igrc_lookup, igrc_table
from airbrief_core.data.datapack import CURRENCY_DAYS, DataPack, DataPackRegistry
from airbrief_core.data.sources import USER_AGENT
from airbrief_core.errors import AnalysisError, DataPackError
from airbrief_core.integrations.flightmd import detect_schema_version
from airbrief_core.orchestrator import run_analysis_sync

ROOT = Path(__file__).resolve().parents[2]
AREA = {"type": "Polygon", "coordinates": [[[77.48, 12.90], [77.50, 12.90], [77.50, 12.91], [77.48, 12.91], [77.48, 12.90]]]}
AGE_CODES = ("datapack_stale", "datapack_expired", "datapack_age_unknown")


@pytest.fixture
def real_pack(tmp_path: Path, synthetic_pack: DataPack) -> Path:
    """A copy of the synthetic pack whose manifest says it holds real (downloaded) data."""
    root = tmp_path / "packs" / "real"
    shutil.copytree(synthetic_pack.root, root)
    _edit_manifest(root, synthetic=False, created_utc=_iso(datetime.now(UTC)))
    return root


def _iso(when: datetime) -> str:
    return when.strftime("%Y-%m-%dT%H:%M:%SZ")


def _edit_manifest(root: Path, **changes: Any) -> dict[str, Any]:
    path = root / "manifest.json"
    raw: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))
    layers = changes.pop("layers", {})
    raw.update(changes)
    for key, extra in layers.items():
        raw["layers"][key].update(extra)
    path.write_text(json.dumps(raw), encoding="utf-8")
    return raw


def _issues(root: Path, **params: Any) -> dict[str, str]:
    envelope = run_analysis_sync("airspace", {"geometry": AREA, **params}, datapack=DataPack(root))
    return {i["code"]: i["message"] for i in envelope.result["issues"]}


# --- PR-001: data age ----------------------------------------------------------------------


def test_pr001_old_pack_data_is_warned_about(real_pack: Path) -> None:
    """PR-001: data older than its currency period no longer looks current.
    covers: LLR-DPK-017, LLR-DPK-019, REQ-DPK-006
    """
    _edit_manifest(real_pack, created_utc="2020-01-01T00:00:00Z")
    found = _issues(real_pack)
    assert "datapack_stale" in found
    message = found["datapack_stale"]
    assert "'demo'" in message and "aerodromes (2020-01-01" in message and "currency 28 days" in message


def test_pr001_fresh_pack_has_no_age_warning(real_pack: Path, synthetic_pack: DataPack) -> None:
    """PR-001: a pack built today, and a synthetic pack of any date, carry no age warning.
    covers: LLR-DPK-017
    """
    assert not set(AGE_CODES) & set(_issues(real_pack))
    assert not set(AGE_CODES) & set(_issues(synthetic_pack.root))


def test_pr001_age_is_judged_at_the_planned_date(real_pack: Path) -> None:
    """PR-001: data current today but past its period at the planned start is warned about.
    covers: LLR-DPK-017, LLR-DPK-019
    """
    now = datetime.now(UTC)
    _edit_manifest(real_pack, created_utc=_iso(now - timedelta(days=20)))
    assert "datapack_stale" not in _issues(real_pack)
    start = now + timedelta(days=30)
    found = _issues(real_pack, planned_start_utc=start.isoformat(), planned_end_utc=(start + timedelta(hours=1)).isoformat())
    assert "datapack_stale" in found and start.date().isoformat() in found["datapack_stale"]
    assert "dem (" not in found["datapack_stale"]  # 50 days is well inside the DEM's period


def test_pr001_published_date_and_end_of_validity_are_used(real_pack: Path) -> None:
    """PR-001: a layer's own published date beats the build date; a past valid_until is expired.
    covers: LLR-DPK-017
    """
    old = _iso(datetime.now(UTC) - timedelta(days=CURRENCY_DAYS["zones"] + 5))
    yesterday = (datetime.now(UTC) - timedelta(days=1)).date().isoformat()
    _edit_manifest(real_pack, layers={"zones": {"published": old, "valid_until": yesterday}})
    found = _issues(real_pack)
    assert "zones (" in found["datapack_stale"] and "aerodromes" not in found["datapack_stale"]
    assert f"zones (valid until {yesterday})" in found["datapack_expired"]


def test_pr001_undated_pack_says_its_age_is_unknown(real_pack: Path) -> None:
    """PR-001: a pack with no creation date cannot pass as current.
    covers: LLR-DPK-017
    """
    _edit_manifest(real_pack, created_utc="")
    assert "aerodromes" in _issues(real_pack)["datapack_age_unknown"]


# --- PR-002: non-finite density ----------------------------------------------------------


@pytest.mark.parametrize("density", [math.nan, math.inf, -math.inf, -1.0])
def test_pr002_non_finite_density_is_refused_by_every_helper(density: float) -> None:
    """PR-002: the band and table helpers refuse what igrc_lookup refuses.
    covers: LLR-GRK-011, LLR-GRK-003
    """
    for call in (lambda: density_band(density), lambda: igrc_table(1.0, 10.0, density),
                 lambda: igrc_lookup(1.0, 10.0, density)):
        with pytest.raises(AnalysisError) as exc:
            call()
        assert exc.value.code == "invalid_params"
    assert density_band(0.0) == igrc_table(1.0, 10.0, 0.0).rows[igrc_table(1.0, 10.0, 0.0).row_index].label


# --- PR-004: geoid range -------------------------------------------------------------------


def test_pr004_geoid_range_covers_egm2008() -> None:
    """PR-004: the widening without a geoid grid covers the EGM2008 extremes (-106.9 m, +85.8 m).
    covers: LLR-ZON-009
    """
    low, high = zones._GEOID_N
    assert low <= -106.91 and high >= 85.84


# --- PR-005: unknown take-off elevation -------------------------------------------------


def test_pr005_unknown_takeoff_elevation_is_never_a_pass(synthetic_pack: DataPack) -> None:
    """PR-005 (not a defect): above take-off with no take-off elevation gives at best caution.
    covers: LLR-HGT-008, LLR-HGT-011, REQ-HGT-004
    """
    envelope = run_analysis_sync("airspace", {
        "geometry": AREA, "altitude_agl_m": 50, "height_reference": "takeoff", "takeoff": [77.25, 12.905],
        "grid": False,
    }, datapack=synthetic_pack)
    result = envelope.result
    codes = {i["code"] for i in result["issues"]}
    assert "takeoff_elevation_unknown" in codes
    assert result["heights_assessed"] is False
    assert result["verdict"] != "pass"


# --- PR-006: hash cache ----------------------------------------------------------------------


def test_pr006_small_layer_rewritten_with_old_times_fails_on_reopen(tmp_path: Path, synthetic_pack: DataPack) -> None:
    """PR-006: a small layer rewritten with the same size and mtime is caught when the pack is
    opened again, without a restart.
    covers: LLR-DPK-004
    """
    root = tmp_path / "packs" / "demo"
    shutil.copytree(synthetic_pack.root, root)
    assert DataPack(root).integrity == "verified"  # fills the hash cache
    path = root / "obstacles.geojson"
    st = path.stat()
    data = path.read_bytes()
    i = data.index(b"1")
    path.write_bytes(data[:i] + b"2" + data[i + 1:])
    os.utime(path, ns=(st.st_atime_ns, st.st_mtime_ns))
    assert path.stat().st_size == st.st_size and path.stat().st_mtime_ns == st.st_mtime_ns
    reopened = DataPack(root)
    assert reopened.integrity == "mismatch"
    assert any("obstacles" in p for p in reopened.integrity_problems)


# --- PR-007: unverified packs ------------------------------------------------------------


def test_pr007_registry_can_refuse_unverified_packs(tmp_path: Path, synthetic_pack: DataPack) -> None:
    """PR-007: with unverified packs not allowed, stripping the hashes refuses the pack.
    covers: LLR-DPK-020
    """
    root = tmp_path / "packs" / "demo"
    shutil.copytree(synthetic_pack.root, root)
    raw = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    raw.pop("content_sha256")
    for layer in raw["layers"].values():
        layer.pop("sha256", None)
    (root / "manifest.json").write_text(json.dumps(raw), encoding="utf-8")

    assert DataPackRegistry(root.parent).get("demo").integrity == "unverified"  # type: ignore[union-attr]
    pack = DataPackRegistry(root.parent, allow_unverified=False).get("demo")
    assert pack is not None and pack.integrity == "mismatch"
    with pytest.raises(DataPackError) as exc:
        run_analysis_sync("airspace", {"geometry": AREA}, datapack=pack)
    assert exc.value.code == "datapack_integrity" and "unverified" in exc.value.message


def test_pr007_production_refuses_unverified_packs_by_default() -> None:
    """PR-007: the API refuses unverified packs in production unless told otherwise.
    covers: LLR-DPK-020
    """
    from api.config import Settings

    common: dict[str, Any] = {"cors_origins": "https://brief.example.org", "database_url": "sqlite:///./x.db"}
    assert Settings(app_env="development", **common).unverified_packs_allowed is True
    assert Settings(app_env="production", **common).unverified_packs_allowed is False
    assert Settings(app_env="production", allow_unverified_packs=True, **common).unverified_packs_allowed is True


# --- PR-008, PR-009, PR-010: documents and versions ------------------------------------


def test_pr008_spec_names_every_schema_the_parser_reads() -> None:
    """PR-008: SPEC section 3 states the FlightMD schemas the parser marks (1.0 to 1.7)."""
    assert detect_schema_version({"schema_version": "1.7", "metadata": {}})[0] == "1.7"
    spec = (ROOT / "docs" / "SPEC.md").read_text(encoding="utf-8")
    line = next(x for x in spec.splitlines() if "`parse_flightmd_report` accepts" in x)
    assert "1.0 to 1.7" in line


def test_pr009_user_agent_carries_the_package_version() -> None:
    """PR-009: the builder's User-Agent names the package version, not a fixed 0.1."""
    assert re.match(rf"AirBrief-seed/{re.escape(__version__)} ", USER_AGENT)


def test_pr010_both_documented_builder_forms_parse() -> None:
    """PR-010 (not a defect): --region and --bbox/--name/--iso3 are both valid builder options."""
    source = (ROOT / "seed" / "datapack.py").read_text(encoding="utf-8")
    for option in ("--region", "--bbox", "--name", "--iso3"):
        assert f'add_argument("{option}"' in source


# --- PR-011: origin fields -----------------------------------------------------------------


def test_pr011_layers_without_source_or_licence_are_warned_about(real_pack: Path, synthetic_pack: DataPack) -> None:
    """PR-011: a real pack whose layers record no origin says so; a synthetic one does not.
    covers: LLR-DPK-018, LLR-DPK-019
    """
    _edit_manifest(real_pack, layers={"aerodromes": {"source": ""}, "dem": {"licence": " "}})
    message = _issues(real_pack)["datapack_origin_missing"]
    assert "aerodromes" in message and "dem" in message and "obstacles" not in message
    assert "datapack_origin_missing" not in _issues(synthetic_pack.root)
