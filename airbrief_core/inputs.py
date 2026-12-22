"""Turning features into an analysis' inputs, and the area those inputs cover.

Shared by the API (``api.services.analyses``) and the MCP server (``airbrief_core.mcp_server``):
the union of selected features that becomes an analysis' ``geometry``, and the WGS84 bounds of
an analysis' inputs, which pick its data pack (``DataPackRegistry.select``).
"""

from __future__ import annotations

import logging
from collections.abc import Iterable, Sequence
from typing import Any

import shapely
from pydantic import BaseModel
from shapely.geometry.base import BaseGeometry

from .errors import AirBriefError, AnalysisError
from .geo.transform import geojson_to_geometry, geometry_to_geojson
from .geo.validity import lineal_part, polygonal_part
from .integrations.flightmd import parse_flightmd_report

log = logging.getLogger("airbrief.inputs")

GEOMETRY_KINDS = frozenset({"airspace", "ground_risk", "survey", "evtol_siting", "environment"})
POLYGON_KINDS = frozenset({"survey", "evtol_siting"})
ZONE_PROFILE_KINDS = frozenset({"airspace", "flight_audit", "evtol_siting", "evtol_corridor"})
# The UI copies dataset polygons into params (training area, show box), so this is well above
# the 10k of typed or pasted text; the JSON body limit still bounds the request.
MAX_PARAM_VERTICES = 100_000

Bounds = tuple[float, float, float, float]


def _shape(geometry: dict[str, Any] | None) -> BaseGeometry | None:
    if not geometry:
        return None
    try:
        geom = geojson_to_geometry(geometry)
    except AirBriefError:
        return None
    return None if geom.is_empty else geom


def union_geometry(kind: str, geometries: Iterable[dict[str, Any] | None], polygonal: bool) -> dict[str, Any]:
    """The union of ``geometries`` (WGS84 GeoJSON) as one analysis ``geometry``; with
    ``polygonal`` only their polygon parts. Raises ``no_features`` when none has a position and
    ``geometry_type_not_supported`` when a polygon is needed and there is none."""
    geoms = [g for g in (_shape(g) for g in geometries) if g is not None]
    if not geoms:
        raise AnalysisError(
            "no_features",
            "The selection has no features with a known position (unknown CRS or empty geometry).",
            details={"kind": kind},
        )
    if len({g.has_z for g in geoms}) > 1:
        # 2D and 3D features together (e.g. a GPX route and its track): every geometry module
        # works in 2D, and a union of mixed dimensions does not survive the GeoJSON round trip.
        geoms = [shapely.force_2d(g) for g in geoms]
    if polygonal:
        parts = [p for p in (polygonal_part(g) for g in geoms) if p is not None and not p.is_empty]
        if not parts:
            raise AnalysisError(
                "geometry_type_not_supported",
                f"The {kind.replace('_', ' ')} module needs a polygon. Select a polygon feature.",
                details={"kind": kind, "expected": "Polygon"},
            )
        geoms = list(parts)
    merged = geoms[0] if len(geoms) == 1 else shapely.unary_union(geoms)
    if polygonal:
        part = polygonal_part(merged)
        if part is None or part.is_empty:
            raise AnalysisError(
                "geometry_type_not_supported",
                f"The {kind.replace('_', ' ')} module needs a polygon. Select a polygon feature.",
                details={"kind": kind, "expected": "Polygon"},
            )
        merged = part
    return geometry_to_geojson(merged, decimals=8)


def corridor_centreline(geometries: Iterable[dict[str, Any] | None]) -> dict[str, Any]:
    """The line parts of ``geometries``, merged, for a corridor survey (``geometry_type_not_supported``
    without any, or when they do not join into one line)."""
    lines = [
        shapely.force_2d(part)
        for part in (lineal_part(g) for g in (_shape(g) for g in geometries) if g is not None)
        if part is not None and not part.is_empty
    ]
    if not lines:
        raise AnalysisError(
            "geometry_type_not_supported",
            "Corridor mapping needs a centreline. Select a line feature.",
            details={"kind": "survey", "coverage": "corridor", "expected": "LineString"},
        )
    merged = lines[0] if len(lines) == 1 else shapely.line_merge(shapely.unary_union(lines))
    if merged.geom_type != "LineString":
        # The module merges the lines the same way and refuses what does not join: say so now.
        raise AnalysisError(
            "geometry_type_not_supported",
            "Corridor mapping needs one connected centreline: the selected lines do not join into one. Select a single line.",
            details={"kind": "survey", "coverage": "corridor", "lines": len(lines)},
        )
    return geometry_to_geojson(merged, decimals=8)


def _bounds_of(points: Sequence[Sequence[float]]) -> Bounds | None:
    lons = [float(p[0]) for p in points if len(p) >= 2]
    lats = [float(p[1]) for p in points if len(p) >= 2]
    if not lons:
        return None
    return min(lons), min(lats), max(lons), max(lats)


def _merge_bounds(a: Bounds | None, b: Bounds | None) -> Bounds | None:
    if a is None:
        return b
    if b is None:
        return a
    return min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])


def _geometry_bounds(geometry: dict[str, Any] | None) -> Bounds | None:
    if not geometry:
        return None
    geom = geojson_to_geometry(geometry)
    if geom.is_empty:
        return None
    min_lon, min_lat, max_lon, max_lat = geom.bounds
    return float(min_lon), float(min_lat), float(max_lon), float(max_lat)


def line_of_sight_bounds(data: dict[str, Any]) -> Bounds | None:
    """WGS84 bounds of the geometry, the observers and the radio target (pack selection)."""
    lons: list[float] = []
    lats: list[float] = []
    geometry = data.get("geometry")
    if geometry:
        geom = geojson_to_geometry(geometry)
        if not geom.is_empty:
            min_lon, min_lat, max_lon, max_lat = geom.bounds
            lons += [float(min_lon), float(max_lon)]
            lats += [float(min_lat), float(max_lat)]
    for point in [*(data.get("observers") or []), data.get("radio_target")]:
        if isinstance(point, dict) and point.get("lon") is not None and point.get("lat") is not None:
            lons.append(float(point["lon"]))
            lats.append(float(point["lat"]))
    if not lons:
        return None
    return min(lons), min(lats), max(lons), max(lats)


def flight_audit_track_bounds(data: dict[str, Any]) -> Bounds | None:
    """WGS84 bounds of an audited position track and its training area (pack selection)."""
    lons: list[float] = []
    lats: list[float] = []
    track = data.get("track") or {}
    for c in track.get("coordinates") or []:
        lons.append(float(c[0]))
        lats.append(float(c[1]))
    box = data.get("training_box")
    if box:
        geom = geojson_to_geometry(box)
        if not geom.is_empty:
            min_lon, min_lat, max_lon, max_lat = geom.bounds
            lons += [float(min_lon), float(max_lon)]
            lats += [float(min_lat), float(max_lat)]
    if not lons:
        return None
    return min(lons), min(lats), max(lons), max(lats)


def input_bbox(kind: str, model: BaseModel) -> Bounds | None:
    """WGS84 bounds of an analysis' inputs (used to pick the data pack)."""
    data = model.model_dump()
    if kind in GEOMETRY_KINDS:
        return _geometry_bounds(data.get("geometry"))
    if kind == "evtol_corridor":
        bounds = _bounds_of([data["origin"], data["destination"]])
        return _merge_bounds(bounds, _geometry_bounds(data.get("study_area")))
    if kind == "line_of_sight":
        return line_of_sight_bounds(data)
    if kind == "show":
        coords = [c for track in data.get("tracks", []) for c in track.get("coordinates", [])]
        bounds = _bounds_of(coords)
        origin = data.get("origin")
        if origin:
            bounds = _merge_bounds(bounds, _bounds_of([origin]))
        return bounds
    if kind == "flight_audit":
        if data.get("track"):
            return flight_audit_track_bounds(data)
        try:
            track = parse_flightmd_report(data["report"])
        except AirBriefError:
            raise
        except Exception as exc:  # any parser failure means the report is not usable
            log.warning("FlightMD report could not be parsed", exc_info=True)
            raise AnalysisError("report_invalid", "The FlightMD report could not be read.") from exc
        return _bounds_of([list(p) for p in track.points])
    return None
