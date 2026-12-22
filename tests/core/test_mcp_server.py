"""The MCP server (airbrief_core.mcp_server): its tools through an in-process client, and once
over stdio as an assistant would start it.

covers: REQ-MCP-001, REQ-MCP-002
"""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path
from typing import Any

import pytest
from mcp import StdioServerParameters
from mcp.client import Client

from airbrief_core.mcp_server import build_server
from airbrief_core.samples import build_sample


@pytest.fixture
def files(tmp_path: Path) -> Path:
    folder = tmp_path / "files"
    folder.mkdir()
    (folder / "survey.kml").write_bytes(build_sample("bengaluru_survey"))
    (folder / "flight.json").write_bytes(build_sample("flightmd_report_v15"))
    return folder


def _call(server: Any, *calls: tuple[str, dict[str, Any]]) -> list[Any]:
    async def go() -> list[Any]:
        async with Client(server) as client:
            return [await client.call_tool(name, args) for name, args in calls]

    return asyncio.run(go())


def _ok(result: Any) -> dict[str, Any]:
    assert not result.is_error, result.content[0].text
    return result.structured_content  # type: ignore[no-any-return]


# covers: LLR-MCP-001
def test_every_tool_is_read_only(synthetic_pack_dir: Path, files: Path) -> None:
    tools = asyncio.run(build_server(synthetic_pack_dir, [files]).list_tools())
    assert {t.name for t in tools} == {"list_analyses", "describe_analysis", "list_datapacks", "ingest_file",
                                       "run_analysis", "audit_flight", "get_run", "get_brief"}
    assert all(t.annotations and t.annotations.read_only_hint for t in tools)


# covers: LLR-MCP-002, LLR-MCP-003
def test_what_it_offers(synthetic_pack_dir: Path, files: Path) -> None:
    kinds, airspace, unknown, packs = _call(
        build_server(synthetic_pack_dir, [files]),
        ("list_analyses", {}), ("describe_analysis", {"kind": "airspace"}),
        ("describe_analysis", {"kind": "weather"}), ("list_datapacks", {}))
    assert {"airspace", "flight_audit", "survey"} <= {k["kind"] for k in _ok(kinds)["analyses"]}
    assert "params_schema" not in _ok(kinds)["analyses"][0]
    assert "geometry" in _ok(airspace)["params_schema"]["properties"]
    assert unknown.is_error and "unknown kind 'weather'" in unknown.content[0].text
    assert [p["name"] for p in _ok(packs)["datapacks"]] == ["demo"]


# covers: LLR-MCP-005
def test_a_file_is_measured_without_its_geometry(synthetic_pack_dir: Path, files: Path) -> None:
    (result,) = _call(build_server(synthetic_pack_dir, [files]), ("ingest_file", {"path": "survey.kml"}))
    ds = _ok(result)
    assert ds["file_type"] == "kml" and ds["feature_count"] == 1 and ds["features_left_out"] == 0
    feature = ds["features"][0]
    assert "geometry_wgs84" not in feature and feature["measurement"]["area_m2"] == pytest.approx(1.19e6, rel=0.01)


# covers: LLR-MCP-008, LLR-MCP-009, LLR-MCP-011, LLR-MCP-012, LLR-MCP-013
def test_a_check_and_a_flight_audit_make_a_brief(synthetic_pack_dir: Path, files: Path) -> None:
    server = build_server(synthetic_pack_dir, [files])
    check, audit = _call(server, ("run_analysis", {"kind": "airspace", "file": "survey.kml"}),
                         ("audit_flight", {"report_file": "flight.json"}))
    check_run, audit_run = _ok(check), _ok(audit)
    envelope = check_run["envelope"]
    assert envelope["kind"] == "airspace" and envelope["datapack"] == "demo"
    # the demo pack names no rules, so the API's default applies
    assert envelope["params"]["zone_profile"] == "dgca_2021"
    # a summary leaves the area out; get_run has it
    assert envelope["params"]["geometry"]["coordinates"].startswith("left out")
    assert audit_run["envelope"]["kind"] == "flight_audit"

    whole, brief = _call(server, ("get_run", {"run_id": check_run["run_id"]}),
                         ("get_brief", {"run_ids": [check_run["run_id"], audit_run["run_id"]],
                                        "operation": {"reference": "Survey north of the lake"}}))
    assert _ok(whole)["envelope"]["params"]["geometry"]["type"] == "Polygon"
    doc = _ok(brief)
    assert len(doc["provenance"]["brief_sha256"]) == 64 and len(doc["provenance"]["analyses"]) == 2
    assert doc["provenance"]["inputs"][0]["filename"] == "survey.kml"


# covers: LLR-MCP-004, LLR-MCP-007, LLR-MCP-009, LLR-MCP-013
def test_only_files_in_its_folders_and_named_packs(synthetic_pack_dir: Path, files: Path, tmp_path: Path) -> None:
    outside = tmp_path / "secret.kml"
    outside.write_bytes(build_sample("bengaluru_survey"))
    server = build_server(synthetic_pack_dir, [files])
    escaped, absolute, other_pack, zone_ids, no_run = _call(
        server,
        ("ingest_file", {"path": "../secret.kml"}),
        ("run_analysis", {"kind": "airspace", "file": str(outside)}),
        ("run_analysis", {"kind": "airspace", "file": "survey.kml", "datapack": "zurich"}),
        ("run_analysis", {"kind": "airspace", "file": "survey.kml", "params": {"zone_dataset_ids": ["x"]}}),
        ("get_brief", {"run_ids": ["nope"]}),
    )
    assert escaped.is_error and "outside the folders this server reads" in escaped.content[0].text
    assert absolute.is_error and "outside the folders" in absolute.content[0].text
    assert other_pack.is_error and "no data pack 'zurich'" in other_pack.content[0].text
    assert zone_ids.is_error and "user_zones" in zone_ids.content[0].text
    assert no_run.is_error


# covers: LLR-MCP-006
def test_bad_params_come_back_as_the_api_words_them(synthetic_pack_dir: Path, files: Path) -> None:
    (result,) = _call(build_server(synthetic_pack_dir, [files]),
                      ("run_analysis", {"kind": "airspace", "params": {"geometry": {"type": "Point", "coordinates": [77.5, 12.9]},
                                                                       "altitude_agl_m": -5}}))
    assert result.is_error and "invalid_params" in result.content[0].text and "altitude_agl_m" in result.content[0].text


# covers: LLR-MCP-014
def test_it_answers_over_stdio(synthetic_pack_dir: Path, files: Path) -> None:
    command = StdioServerParameters(command=sys.executable, args=[
        "-m", "airbrief_core.mcp_server", "--datapacks", str(synthetic_pack_dir), "--files", str(files)])

    async def go() -> tuple[list[str], dict[str, Any]]:
        async with Client(command) as client:
            tools = await client.list_tools()
            packs = await client.call_tool("list_datapacks", {})
            return [t.name for t in tools.tools], json.loads(packs.content[0].text)

    names, packs = asyncio.run(go())
    assert "run_analysis" in names and packs["datapacks"][0]["name"] == "demo"


# covers: LLR-MCP-011
def test_a_summary_cuts_long_lists_and_geometries() -> None:
    from airbrief_core.mcp_server import SUMMARY_ITEMS, _summary

    value = {"items": list(range(SUMMARY_ITEMS + 5)), "short": [1, 2],
             "area": {"type": "Polygon", "coordinates": [[[0, 0], [1, 0], [1, 1], [0, 0]]]}}
    out = _summary(value)
    assert out["items"] == {"first": list(range(SUMMARY_ITEMS)), "left_out": 5}
    assert out["short"] == [1, 2]
    assert out["area"] == {"type": "Polygon", "coordinates": "left out (get_run has them)"}


# covers: LLR-MCP-012
def test_the_session_keeps_only_the_last_runs() -> None:
    from airbrief_core.mcp_server import MAX_RUNS, _State

    state = _State(registry=None, roots=[], timeout_s=0)  # type: ignore[arg-type]
    ids = [state.keep({"n": i}, None, None) for i in range(MAX_RUNS + 3)]
    assert all(len(run_id) == 12 for run_id in ids)
    assert list(state.runs) == ids[3:]
