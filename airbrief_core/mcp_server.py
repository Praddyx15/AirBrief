"""AirBrief for AI assistants: an MCP server over stdio.

    python -m airbrief_core.mcp_server [--datapacks DIR] [--files DIR ...] [--timeout SECONDS]

It runs the analyses the API runs, with the same validation, limits and choice of data pack, on
inputs an assistant passes: a pin or an area as GeoJSON, a file the user points at, a FlightMD
report. Results come back as the analysis models (``AnalysisEnvelope``, ``Brief``) with
``schema_version``; facts and margins only, never a go or no-go.

Local and read-only: no network, no keys. It reads the data packs under ``--datapacks``
(``DATAPACK_DIR``, else ``data/datapacks``) and files under the ``--files`` folders (the current
one by default), and keeps the runs of this session in memory for ``get_brief``. Needs the
``mcp`` extra: ``pip install -e ".[mcp]"``.
"""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import os
import threading
import uuid
from collections import OrderedDict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from mcp.server import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import ToolAnnotations

from . import __version__
from .analyses import REGISTRY
from .brief import build_brief
from .data.datapack import DataPackRegistry
from .errors import AirBriefError, AnalysisCancelled
from .geo.parse import check_json_limits
from .inputs import (
    GEOMETRY_KINDS,
    MAX_PARAM_VERTICES,
    POLYGON_KINDS,
    ZONE_PROFILE_KINDS,
    corridor_centreline,
    input_bbox,
    union_geometry,
)
from .io.ingest import IngestLimits
from .models.brief import BriefDatasetRef, BriefSource, OperationMeta
from .models.common import SCHEMA_VERSION
from .orchestrator import run_analysis, validate_params
from .processing import process_file

INSTRUCTIONS = (
    "AirBrief gathers pre-flight evidence for drone and eVTOL flights: airspace zones and rules, "
    "terrain and obstacles, ground risk, sun, wind and magnetic field, line of sight, survey effort, "
    "drone shows and audits of flown tracks. It reports facts and margins. It never says whether a "
    "flight may go and grants no permission: pass its findings on as evidence, with its notes, and "
    "point the pilot to the national authority's map before flight. Start with list_analyses and "
    "list_datapacks; describe_analysis gives the inputs of one kind."
)
MAX_RUNS = 50
MAX_REPORT_BYTES = 10 * 1024 * 1024
SUMMARY_ITEMS = 20
READ_ONLY = ToolAnnotations(read_only_hint=True, open_world_hint=False)
GEOMETRY_TYPES = {"Point", "MultiPoint", "LineString", "MultiLineString", "Polygon", "MultiPolygon"}


@dataclass
class _Run:
    envelope: dict[str, Any]
    bbox: list[float] | None
    dataset: BriefDatasetRef | None


@dataclass
class _State:
    registry: DataPackRegistry
    roots: list[Path]
    timeout_s: float
    runs: OrderedDict[str, _Run] = field(default_factory=OrderedDict)

    def path(self, given: str) -> Path:
        """``given`` resolved, if it is a file inside one of the folders this server may read.

        @relation(LLR-MCP-004, scope=function)
        """
        p = Path(given).expanduser()
        if not p.is_absolute():
            p = self.roots[0] / p
        p = p.resolve()
        if not any(p.is_relative_to(root) for root in self.roots):
            folders = ", ".join(str(r) for r in self.roots)
            raise ToolError(f"{given} is outside the folders this server reads ({folders})")
        if not p.is_file():
            raise ToolError(f"no file at {given}")
        return p

    # @relation(LLR-MCP-012, scope=function)
    def keep(self, envelope: dict[str, Any], bbox: list[float] | None, dataset: BriefDatasetRef | None) -> str:
        run_id = uuid.uuid4().hex[:12]
        self.runs[run_id] = _Run(envelope, bbox, dataset)
        while len(self.runs) > MAX_RUNS:
            self.runs.popitem(last=False)
        return run_id


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _summary(value: Any) -> Any:
    """``value`` with long lists cut to their first items and geometries reduced to their type,
    so a result fits an assistant's context; ``get_run`` has the whole of it.

    @relation(LLR-MCP-011, scope=function)
    """
    if isinstance(value, dict):
        if value.get("type") in GEOMETRY_TYPES and "coordinates" in value:
            return {"type": value["type"], "coordinates": "left out (get_run has them)"}
        return {k: _summary(v) for k, v in value.items()}
    if isinstance(value, list):
        if len(value) > SUMMARY_ITEMS:
            return {"first": [_summary(v) for v in value[:SUMMARY_ITEMS]], "left_out": len(value) - SUMMARY_ITEMS}
        return [_summary(v) for v in value]
    return value


# @relation(LLR-MCP-006, scope=function)
def _error(exc: AirBriefError) -> ToolError:
    return ToolError(f"{exc.code}: {exc.message}")


def build_server(datapacks: Path, files: list[Path], timeout_s: float = 600.0) -> MCPServer:
    """The MCP server, reading packs under ``datapacks`` and files under ``files``.

    @relation(LLR-MCP-001, scope=function)
    """
    state = _State(DataPackRegistry(datapacks), [f.resolve() for f in files], timeout_s)
    server = MCPServer("airbrief", title="AirBrief", version=__version__, instructions=INSTRUCTIONS)

    # @relation(LLR-MCP-002, scope=function)
    @server.tool(annotations=READ_ONLY)
    def list_analyses() -> dict[str, Any]:
        """The analysis kinds AirBrief runs, with the data-pack layers each needs or can use."""
        kinds = [{k: v for k, v in spec.meta().items() if k != "params_schema"} for spec in REGISTRY.values()]
        return {"schema_version": SCHEMA_VERSION, "analyses": kinds}

    # @relation(LLR-MCP-002, scope=function)
    @server.tool(annotations=READ_ONLY)
    def describe_analysis(kind: str) -> dict[str, Any]:
        """One analysis kind with the JSON schema of its params."""
        spec = REGISTRY.get(kind)
        if spec is None:
            raise ToolError(f"unknown kind {kind!r}; known: {', '.join(sorted(REGISTRY))}")
        return {"schema_version": SCHEMA_VERSION, **spec.meta()}

    # @relation(LLR-MCP-003, scope=function)
    @server.tool(annotations=READ_ONLY)
    def list_datapacks() -> dict[str, Any]:
        """The data packs installed: area, layers, sources, integrity and the rules they bring.
        An analysis uses the pack covering its inputs unless one is named."""
        return {"schema_version": SCHEMA_VERSION, "folder": str(state.registry.directory.resolve()),
                "datapacks": [p.info() for p in state.registry.list()]}

    # @relation(LLR-MCP-005, scope=function)
    @server.tool(annotations=READ_ONLY)
    async def ingest_file(path: str, max_features: int = 50) -> dict[str, Any]:
        """Read and measure a file (Shapefile zip, KML/KMZ, GeoJSON, GPX or CSV track): its
        features with their areas and lengths, its CRS and any issues. Geometries are left out;
        run_analysis takes the file itself."""
        p = state.path(path)
        try:
            ds = await asyncio.to_thread(process_file, p, p.name, limits=IngestLimits())
        except AirBriefError as exc:
            raise _error(exc) from exc
        shown = ds.features[:max(0, max_features)]
        return {
            "schema_version": SCHEMA_VERSION,
            **ds.model_dump(mode="json", exclude={"features"}),
            "features": [f.model_dump(mode="json", exclude={"geometry", "geometry_wgs84"}) for f in shown],
            "features_left_out": ds.feature_count - len(shown),
        }

    # @relation(LLR-MCP-006, LLR-MCP-007, LLR-MCP-008, LLR-MCP-009, LLR-MCP-010, scope=function)
    async def run(kind: str, params: dict[str, Any] | None, file: str | None, feature_indices: list[int] | None,
                  datapack: str | None, detail: Literal["summary", "full"]) -> dict[str, Any]:
        if kind not in REGISTRY:
            raise ToolError(f"unknown kind {kind!r}; known: {', '.join(sorted(REGISTRY))}")
        params = dict(params or {})
        try:
            check_json_limits(params, max_vertices=MAX_PARAM_VERTICES)
        except AirBriefError as exc:
            raise _error(exc) from exc
        if "zone_dataset_ids" in params:
            raise ToolError("zone_dataset_ids names datasets uploaded to the API; pass those zones as user_zones")
        # zones from datasets are the API's to fill, as there
        params.pop("dataset_zones", None)

        dataset = None
        if file is not None:
            p = state.path(file)
            dataset = BriefDatasetRef(id=p.name, filename=p.name, sha256=_sha256(p), size_bytes=p.stat().st_size)
            if kind == "flight_audit":
                if p.stat().st_size > MAX_REPORT_BYTES:
                    raise ToolError(f"{file} is over {MAX_REPORT_BYTES // (1024 * 1024)} MB")
                try:
                    params.setdefault("report", json.loads(p.read_text(encoding="utf-8-sig")))
                except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                    raise ToolError(f"{file} is not a FlightMD report (JSON): {exc}") from exc
            elif kind in GEOMETRY_KINDS:
                try:
                    ds = await asyncio.to_thread(process_file, p, p.name, limits=IngestLimits())
                except AirBriefError as exc:
                    raise _error(exc) from exc
                features = ds.features
                if feature_indices:
                    wanted = set(feature_indices)
                    features = [f for f in ds.features if f.index in wanted]
                geometries = [f.geometry_wgs84 for f in features]
                try:
                    if kind == "survey" and params.get("coverage") == "corridor":
                        params.setdefault("geometry", corridor_centreline(geometries))
                    else:
                        params.setdefault("geometry", union_geometry(kind, geometries, kind in POLYGON_KINDS))
                except AirBriefError as exc:
                    raise _error(exc) from exc
            else:
                raise ToolError(f"a file gives the area of {', '.join(sorted(GEOMETRY_KINDS))} or the report of "
                                f"flight_audit; give the inputs of {kind} in params")

        try:
            model = validate_params(kind, params)
            bbox = input_bbox(kind, model)
        except AirBriefError as exc:
            raise _error(exc) from exc
        if datapack is not None:
            pack = state.registry.get(datapack)
            if pack is None:
                raise ToolError(f"no data pack {datapack!r}; installed: {', '.join(state.registry.names()) or 'none'}")
        else:
            pack = state.registry.select(bbox)
        if kind in ZONE_PROFILE_KINDS:
            # the rules default to the pack's, as in the API
            default = (pack.rule_profile if pack is not None else None) or "dgca_2021"
            params.setdefault("zone_profile", "custom" if params.get("zone_rules") is not None else default)

        cancel = threading.Event()
        timer = threading.Timer(state.timeout_s, cancel.set) if state.timeout_s > 0 else None
        if timer is not None:
            timer.daemon = True
            timer.start()
        try:
            envelope = await run_analysis(kind, params, datapack=pack, cancel_event=cancel)
        except AnalysisCancelled as exc:
            raise ToolError(f"job_timeout: the analysis ran over {state.timeout_s:g} s and was stopped") from exc
        except AirBriefError as exc:
            raise _error(exc) from exc
        finally:
            if timer is not None:
                timer.cancel()
        result = envelope.model_dump(mode="json")
        run_id = state.keep(result, list(bbox) if bbox is not None else None, dataset)
        return {"run_id": run_id, "envelope": result if detail == "full" else _summary(result)}

    # "run_analysis" for assistants; in here that name is the orchestrator's
    # @relation(LLR-MCP-011, scope=function)
    @server.tool(name="run_analysis", annotations=READ_ONLY)
    async def run_analysis_tool(
        kind: str,
        params: dict[str, Any] | None = None,
        file: str | None = None,
        feature_indices: list[int] | None = None,
        datapack: str | None = None,
        detail: Literal["summary", "full"] = "summary",
    ) -> dict[str, Any]:
        """Run one analysis. ``params`` follow describe_analysis(kind); ``file`` (a path) fills the
        area of an area kind with the union of its features (``feature_indices`` picks some), or
        is the FlightMD report of a flight_audit. The data pack is the one covering the inputs
        unless ``datapack`` names one, and its rules are the default zone_profile. ``detail``
        "summary" cuts long lists; get_run returns the whole envelope. Keep the run_id for get_brief."""
        return await run(kind, params, file, feature_indices, datapack, detail)

    # @relation(LLR-MCP-008, scope=function)
    @server.tool(annotations=READ_ONLY)
    async def audit_flight(
        report_file: str,
        params: dict[str, Any] | None = None,
        datapack: str | None = None,
        detail: Literal["summary", "full"] = "summary",
    ) -> dict[str, Any]:
        """Check a flown track, from a FlightMD report (JSON) file, against the zones, the
        planned limits and the terrain: the flight_audit analysis."""
        return await run("flight_audit", params, report_file, None, datapack, detail)

    # @relation(LLR-MCP-012, scope=function)
    @server.tool(annotations=READ_ONLY)
    def get_run(run_id: str) -> dict[str, Any]:
        """The whole envelope of an earlier run of this session."""
        kept = state.runs.get(run_id)
        if kept is None:
            raise ToolError(f"no run {run_id!r} in this session (it keeps the last {MAX_RUNS})")
        return {"run_id": run_id, "envelope": kept.envelope}

    # @relation(LLR-MCP-013, scope=function)
    @server.tool(annotations=READ_ONLY)
    def get_brief(run_ids: list[str], operation: dict[str, Any] | None = None) -> dict[str, Any]:
        """The one-page evidence brief of runs of this session, with its SHA-256
        (``provenance.brief_sha256``). ``operation`` is what the operator tells the brief, all
        optional: operator, reference, aircraft, pilot_position [lon, lat], planned_start_utc,
        planned_end_utc, utc_offset_min, notes."""
        missing = [r for r in run_ids if r not in state.runs]
        if missing or not run_ids:
            raise ToolError(f"no runs {', '.join(missing) or '(none given)'} in this session")
        sources = [BriefSource(analysis_id=r, envelope=state.runs[r].envelope, dataset=state.runs[r].dataset,
                               bbox=state.runs[r].bbox) for r in dict.fromkeys(run_ids)]
        try:
            meta = OperationMeta.model_validate(operation) if operation else None
            brief = build_brief(sources, meta, packs={p.name: p.manifest for p in state.registry.list()})
        except AirBriefError as exc:
            raise _error(exc) from exc
        except ValueError as exc:  # pydantic: a bad operation
            raise ToolError(f"invalid operation: {exc}") from exc
        return brief.model_dump(mode="json")

    return server


# @relation(LLR-MCP-014, scope=function)
def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="python -m airbrief_core.mcp_server", description=__doc__.splitlines()[0])
    parser.add_argument("--datapacks", type=Path, default=Path(os.environ.get("DATAPACK_DIR") or "data/datapacks"),
                        help="folder of data packs (default: DATAPACK_DIR, else data/datapacks)")
    parser.add_argument("--files", type=Path, action="append",
                        help="a folder the server may read files from; repeat for more (default: the current folder)")
    parser.add_argument("--timeout", type=float, default=600.0, help="seconds an analysis may run (0: no limit)")
    args = parser.parse_args(argv)
    build_server(args.datapacks, args.files or [Path.cwd()], args.timeout).run("stdio")


if __name__ == "__main__":
    main()
