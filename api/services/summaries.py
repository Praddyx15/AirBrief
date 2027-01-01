"""``analyses.summary``: what a list of analyses shows of each run, kept next to the row.

A run's params and result can be megabytes, and listings never read them (docs/SPEC.md section 4).
The few values that tell runs apart are copied here when the run is created and again when it
completes: its main settings, with the value the result echoes where the request left one out, and
the name and verdict of an audited flight. It is a copy. ``params`` and ``result`` stay the source,
and :func:`fill_summaries` builds it again from them.
"""

from __future__ import annotations

import math
from collections.abc import Mapping
from typing import Any

import sqlalchemy as sa

from ..models import JSONType

SUMMARY_VERSION = 1
"""Raise it when :func:`summarize` changes, with a migration that calls :func:`fill_summaries`."""

MAX_TEXT = 200

_NUMBERS = (
    "max_dimension_m",
    "max_speed_ms",
    "top_n",
    "min_separation_km",
    "min_separation_m",
    "corridor_width_m",
    "cruise_altitude_amsl_m",
    "target_gsd_cm",
    "front_overlap_pct",
    "side_overlap_pct",
    "max_distance_from_home_m",
    "utc_offset_min",
    "min_sun_elevation_deg",
    "frequency_mhz",
)
# the result names the value it used
_ECHOED = ("altitude_agl_m", "cruise_altitude_agl_m", "ceiling_agl_m", "height_agl_m", "target_height_agl_m")
_TEXTS = (
    "height_reference",
    "cruise_reference",
    "zone_profile",
    "unverified_band",
    "buffer_rule",
    "audience_buffer_rule",
    "band_ceiling",
    "mode",
    "coverage",
    "origin_name",
    "destination_name",
    "date",
    "window_start",
    "window_end",
    "daylight_profile",
)
_FLAGS = ("grid", "transit_legs", "radio_check")
_COUNTS = {
    "tracks": "drone_count",
    "observers": "observer_count",
    "assemblies": "assembly_count",
    "zone_dataset_ids": "zone_layer_count",
}


def _number(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, int | float) or not math.isfinite(value):
        return None
    return value


def _text(value: Any) -> str | None:
    return value.strip()[:MAX_TEXT] or None if isinstance(value, str) else None


def _mapping(value: Any) -> Mapping[str, Any]:
    return value if isinstance(value, Mapping) else {}


def summarize(
    params: Mapping[str, Any] | None, result: Mapping[str, Any] | None, feature_indices: list[int] | None
) -> dict[str, Any]:
    """The stored summary of one run: the fields of :class:`~api.schemas.AnalysisSummary` it has.

    @relation(LLR-API-029, scope=function)
    """
    p, r = _mapping(params), _mapping(result)
    camera, spray, flight = p.get("camera"), _mapping(p.get("spray")), _mapping(r.get("flight"))
    batch = p.get("batch")
    out: dict[str, Any] = {key: _number(p.get(key)) for key in _NUMBERS}
    for key in _ECHOED:
        value = _number(p.get(key))
        out[key] = _number(r.get(key)) if value is None else value
    out |= {key: _text(p.get(key)) for key in _TEXTS}
    out |= {key: p[key] for key in _FLAGS if isinstance(p.get(key), bool)}
    out |= {name: len(p[key]) for key, name in _COUNTS.items() if isinstance(p.get(key), list)}
    if "drone_count" not in out:
        out["drone_count"] = _number(r.get("drone_count"))
    if p.get("zone_rules"):
        out["custom_zone_rules"] = True
    if isinstance(p.get("volume"), Mapping):
        out["sora_volume"] = True
    # a preset's id, or the name of a camera given in full
    out["camera"] = _text(camera) or _text(_mapping(camera).get("name")) or _text(_mapping(r.get("camera")).get("name"))
    out["spray_rate_l_per_ha"] = _number(spray.get("rate_l_per_ha"))
    out["spray_swath_m"] = _number(spray.get("swath_m"))
    if isinstance(batch, Mapping):
        features = _mapping(batch.get("features")).get("features")
        out["per_feature"] = True
        out["batch_feature_count"] = len(features) if isinstance(features, list) else None
    if feature_indices:
        out["feature_count"] = len(feature_indices)
    out["flight_name"] = (
        _text(flight.get("file_name")) or _text(flight.get("track_name")) or _text(_mapping(p.get("track")).get("name"))
    )
    out["report_id"] = _text(flight.get("report_id"))
    out["flight_source"] = _text(flight.get("source"))
    out["verdict"] = _text(r.get("verdict"))
    return {"version": SUMMARY_VERSION, **{k: v for k, v in out.items() if v is not None}}


_analyses = sa.table(
    "analyses",
    sa.column("id", sa.String()),
    sa.column("feature_indices", JSONType),
    sa.column("params", JSONType),
    sa.column("result", JSONType),
    sa.column("summary", JSONType),
)


def fill_summaries(connection: sa.Connection, batch_size: int = 200) -> int:
    """Write the summary of every row that has none, or one of an older version. Returns how many.

    Ids are read ``batch_size`` at a time and rows one by one, so memory holds a single result.

    @relation(LLR-API-029, scope=function)
    """
    t = _analyses
    outdated = sa.or_(t.c.summary.is_(None), t.c.summary["version"].as_integer() < SUMMARY_VERSION)
    done, last = 0, ""
    while True:
        ids = connection.scalars(sa.select(t.c.id).where(outdated, t.c.id > last).order_by(t.c.id).limit(batch_size)).all()
        if not ids:
            return done
        for analysis_id in ids:
            row = connection.execute(
                sa.select(t.c.params, t.c.result, t.c.feature_indices).where(t.c.id == analysis_id)
            ).one_or_none()
            if row is None:
                continue
            summary = summarize(row.params, row.result, row.feature_indices)
            connection.execute(t.update().where(t.c.id == analysis_id).values(summary=summary))
            done += 1
        last = ids[-1]
