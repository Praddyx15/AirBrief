"""One small generated report per FlightMD schema version the adapter reads (1.0 to 1.7), and what
happens with a newer one. Each version adds the fields its section of FlightMD's schema changelog
lists; no value comes from a real log."""

from __future__ import annotations

import json
from typing import Any

import pytest

from airbrief_core.analyses import flight_audit
from airbrief_core.analyses.base import AnalysisContext
from airbrief_core.integrations import parse_flightmd_report
from airbrief_core.models.analyses import FlightAuditParams

GPS_PATH = [[12.9 + i * 1e-4, 77.5, 900.0 + 5.0 * min(i, 6)] for i in range(12)]
VERSIONS = ("1.0", "1.1", "1.2", "1.3", "1.4", "1.5", "1.6", "1.7")


def flightmd_report(version: str) -> dict[str, Any]:
    """A report as FlightMD ``version`` writes it."""
    minor = int(version.split(".")[1])
    finding: dict[str, Any] = {
        "id": "sag", "category": "battery", "severity": "warning", "title": "Voltage sag",
        "technical_summary": "", "plain_english": "", "recommendation": "Land earlier.", "confidence": 0.9,
        "timestamp_start_ms": 14_000, "timestamp_end_ms": 16_000,
        "param_changes": [{
            "param_name": "BATT_LOW_VOLT", "current_value": 14.0, "suggested_value": 14.4, "unit": "V",
            "change_direction": "increase", "reason": "The pack sagged below 3.5 V a cell.",
        }],
    }
    analyser: dict[str, Any] = {"analyser": "battery", "display_name": "Battery", "health_score": 82, "findings": [finding]}
    metadata: dict[str, Any] = {"duration_seconds": 11.0, "vehicle_type": "Quadrotor", "log_start_utc": "2026-10-01T06:00:00Z"}
    report: dict[str, Any] = {
        "report_id": f"generated-{version}", "schema_version": version, "overall_score": 82, "score_label": "Good",
        "file_name": "generated.bin", "file_size_bytes": 1_000, "processing_time_ms": 20, "executive_summary": "Generated.",
        "param_change_sheet": finding["param_changes"], "metadata": metadata, "findings": [finding], "analyser_results": [analyser],
    }
    if minor < 2:
        report["gps_path"] = GPS_PATH
        return report
    metadata |= {"gps_path": GPS_PATH, "weather": None}
    report["letter_grade"] = "B"
    if minor >= 3:
        analyser["key_metrics"] = {"min_voltage": 13.8}
    if minor >= 4:
        metadata |= {"gps_path_wind_speed_ms": [2.0] * len(GPS_PATH), "gps_path_hdop": [0.8] * len(GPS_PATH)}
    if minor >= 5:
        metadata["location_name"] = "Generated field"
    if minor >= 6:
        finding |= {"t_start_s": 14.0, "t_end_s": 16.0, "kind": "battery.sag", "confidence_level": "high"}
        metadata |= {"armed_windows": [[9.0, 22.0]], "parse_warnings": ["2 messages skipped"]}
        analyser["assessed"] = True
        report["assessed_fraction"] = 1.0
    if minor >= 7:
        finding["params"] = ["BATT_LOW_VOLT"]
        metadata |= {
            "gps_path_t_s": [10.0 + i for i in range(len(GPS_PATH))], "log_sha256": "a1" * 32,
            "source_format": "ardupilot_bin", "planning_brief_sha256": None, "airframe_name": "Quad X",
        }
        report["generated_at"] = "2026-10-01T07:00:00Z"
    return report


@pytest.mark.parametrize("version", VERSIONS)
# covers: LLR-AUD-001, LLR-AUD-002, LLR-AUD-003, LLR-AUD-004
def test_every_schema_version_is_read(version: str) -> None:
    minor = int(version.split(".")[1])
    track = parse_flightmd_report(json.dumps(flightmd_report(version)))
    info = track.info

    assert track.points == [[lon, lat, alt] for lat, lon, alt in GPS_PATH]
    # a letter grade is the adapter's sign of 1.5, whatever older version the report declares
    assert track.schema_version == ("1.5" if 2 <= minor < 5 else version)
    assert info.report_id == f"generated-{version}" and info.overall_score == 82
    assert info.letter_grade == ("B" if minor >= 2 else None)
    assert info.location_name == ("Generated field" if minor >= 5 else None)
    assert info.armed_windows == ([[9.0, 22.0]] if minor >= 6 else None)
    assert info.parse_warnings == (["2 messages skipped"] if minor >= 6 else [])
    assert info.log_sha256 == ("a1" * 32 if minor >= 7 else None)
    assert info.airframe_name == ("Quad X" if minor >= 7 else None)
    assert (track.times is not None) is (minor >= 7)

    (finding,) = track.findings
    assert (finding.t_start_s, finding.t_end_s) == (14.0, 16.0)
    assert finding.params == ["BATT_LOW_VOLT"]


def _from_the_future(version: str) -> dict[str, Any]:
    """A 1.7 report with fields nobody has defined yet, at every level."""
    report = flightmd_report("1.7") | {"schema_version": version, "future_section": {"rows": [1, 2, 3]}}
    report["metadata"] |= {"future_series": [[0.0, None]] * 5, "future_flag": True}
    report["findings"][0] |= {"future_evidence": {"plots": []}, "severity": "warning"}
    report["analyser_results"].append({"analyser": "future", "future_state": "partial"})
    return report


@pytest.mark.parametrize("version", ["1.8", "1.10", "1.8.2"])
# covers: LLR-AUD-003
def test_a_newer_minor_version_is_read_like_the_newest_known_one(version: str) -> None:
    known = parse_flightmd_report(flightmd_report("1.7"))
    newer = parse_flightmd_report(_from_the_future(version))

    assert newer.schema_version == newer.info.schema_version == version
    assert newer.notes == known.notes
    assert (newer.points, newer.times, newer.findings) == (known.points, known.times, known.findings)
    same = {"schema_version": None}
    assert newer.info.model_copy(update=same) == known.info.model_copy(update=same)


# covers: LLR-AUD-003
def test_a_newer_major_version_is_read_with_a_note() -> None:
    track = parse_flightmd_report(_from_the_future("2.0"))
    assert track.schema_version == "2.0"
    assert any("2.0 is newer than this reader" in note for note in track.notes)
    assert len(track.points) == len(GPS_PATH)


# covers: LLR-AUD-003
def test_an_audit_of_a_newer_report_equals_the_audit_of_a_17_report() -> None:
    def audit(report: dict[str, Any]) -> dict[str, Any]:
        params = FlightAuditParams(report=report, include_datapack_zones=False)
        result = flight_audit.run(params, AnalysisContext()).model_dump(mode="json")
        result["flight"].pop("schema_version")
        return result

    assert audit(_from_the_future("1.8")) == audit(flightmd_report("1.7"))
