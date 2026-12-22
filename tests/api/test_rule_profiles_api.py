"""A pack's rule_profile: analyses in its area default to it, and India-only text stays in India.

covers: REQ-API-003
"""

from __future__ import annotations

import json
import shutil
from collections.abc import Callable
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.testclient import TestClient
from shapely.geometry import box, mapping

from airbrief_core.models.presets import ZONES_NOTICE

NEAR_VOBG = mapping(box(77.70, 12.95, 77.71, 12.96))  # inside VOBG's DGCA bands in the synthetic pack


@pytest.fixture
def eu_client(tmp_path: Path, synthetic_pack_dir: Path, make_client: Callable[..., TestClient]) -> TestClient:
    packs = tmp_path / "packs"
    shutil.copytree(synthetic_pack_dir / "demo", packs / "demo")
    manifest = json.loads((packs / "demo" / "manifest.json").read_text(encoding="utf-8"))
    manifest["rule_profile"] = "eu_open"
    (packs / "demo" / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    return make_client(datapack_dir=packs)


def _run(client: TestClient, helpers: SimpleNamespace, kind: str, params: dict[str, Any]) -> dict[str, Any]:
    info = helpers.run_analysis(client, {"kind": kind, "params": params})
    assert info["status"] == "COMPLETED", info["error"]
    return info  # type: ignore[no-any-return]


def test_the_packs_rules_are_the_default(eu_client: TestClient, helpers: SimpleNamespace) -> None:
    (pack,) = eu_client.get("/api/meta/").json()["datapacks"]
    assert pack["rule_profile"] == "eu_open" and pack["integrity"] == "verified"

    done = _run(eu_client, helpers, "airspace", {"geometry": NEAR_VOBG, "grid": False, "altitude_agl_m": 60})
    assert done["params"]["zone_profile"] == "eu_open"
    result = done["result"]
    assert not [b for b in result["band_evidence"] if b.get("ident")]  # no rings around airports
    assert result["assessment_banner"].startswith(ZONES_NOTICE)
    assert "Digital Sky" not in json.dumps(result) and "DGCA" not in json.dumps(result)

    # asked for, India's rules still apply in the same pack
    dgca = _run(eu_client, helpers, "airspace", {"geometry": NEAR_VOBG, "grid": False, "altitude_agl_m": 60,
                                                 "zone_profile": "dgca_2021"})
    assert [b for b in dgca["result"]["band_evidence"] if b.get("ident") == "VOBG"]
    assert "Digital Sky" in dgca["result"]["assessment_banner"]


def test_audits_and_the_map_rings_follow_the_pack(eu_client: TestClient, helpers: SimpleNamespace) -> None:
    track = {"coordinates": [[77.700 + 0.001 * i, 12.955, 60.0] for i in range(10)], "altitude_mode": "relativeToGround"}
    audit = _run(eu_client, helpers, "flight_audit", {"track": track})
    assert audit["params"]["zone_profile"] == "eu_open"
    assert "Digital Sky" not in json.dumps(audit["result"])

    view = {"bbox": "77.6,12.9,77.8,13.0", "layers": "rings"}
    assert eu_client.get("/api/context/", params=view).json()["counts"]["rings"] == 0
    assert eu_client.get("/api/context/", params={**view, "profile": "dgca_2021"}).json()["counts"]["rings"] > 0


def test_a_pack_without_rules_keeps_dgca(api_client: TestClient, helpers: SimpleNamespace) -> None:
    (pack,) = api_client.get("/api/meta/").json()["datapacks"]
    assert pack["rule_profile"] is None
    done = _run(api_client, helpers, "airspace", {"geometry": NEAR_VOBG, "grid": False})
    assert done["params"]["zone_profile"] == "dgca_2021"
    assert "Digital Sky" in done["result"]["assessment_banner"]
