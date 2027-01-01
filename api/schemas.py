"""Pydantic models of the HTTP API (docs/SPEC.md §4; mirrored in ``frontend/lib/types.ts``).

Domain fragments (layers, totals, issues, measurements, presets, zone rules) reuse the core
models from :mod:`airbrief_core.models` so the contract has a single source of truth.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from airbrief_core.models.analyses import AnalysisKind
from airbrief_core.models.common import AnalysisStatus, FileStatus, Issue, ZoneRules
from airbrief_core.models.environment import ShearPreset, WindLimitPreset
from airbrief_core.models.features import LayerInfo, Measurement, MeasurementTotals
from airbrief_core.models.presets import CameraSpec, UasPreset


class ApiModel(BaseModel):
    """Base of response models."""

    model_config = ConfigDict(extra="ignore")


class ErrorInfo(ApiModel):
    """Error object inside ``{"error": ...}`` and on FileInfo / AnalysisInfo."""

    code: str
    message: str
    details: dict[str, Any] = Field(default_factory=dict)


class ErrorResponse(ApiModel):
    """Body of every error response."""

    error: ErrorInfo


class FileInfo(ApiModel):
    """A dataset (uploaded or sample file) and its processing state."""

    id: str
    filename: str
    file_type: str | None = None
    size_bytes: int
    status: FileStatus
    feature_count: int = 0
    layer_count: int = 0
    crs: str | None = None
    crs_source: str | None = None
    bbox: list[float] | None = Field(default=None, description="[min_lon, min_lat, max_lon, max_lat]")
    layers: list[LayerInfo] = Field(default_factory=list)
    totals: MeasurementTotals | None = None
    issues: list[Issue] = Field(default_factory=list)
    error: ErrorInfo | None = None
    created_at: datetime
    processed_at: datetime | None = None
    processing_ms: int | None = None
    sample: str | None = None
    # Only in the creation response: keep it to delete/cancel later (see api/ownership.py).
    owner_token: str | None = None


class FilesPage(ApiModel):
    items: list[FileInfo]
    total: int


class MeasurementItem(ApiModel):
    feature_index: int
    layer: str
    name: str | None = None
    geometry_type: str
    crs: str | None = None
    measurement: Measurement


class MeasurementsPage(ApiModel):
    file_id: str
    items: list[MeasurementItem]
    total: int
    limit: int
    offset: int
    totals: MeasurementTotals


class SampleInfo(ApiModel):
    name: str
    title: str
    description: str
    filename: str
    module: str | None = None


class AnalysisRequest(BaseModel):
    """Body of ``POST /api/analyses/``. Missing inputs are resolved from the dataset."""

    model_config = ConfigDict(extra="forbid")

    kind: AnalysisKind
    dataset_id: str | None = Field(default=None, max_length=64)
    feature_indices: list[int] | None = Field(default=None, max_length=100_000)
    params: dict[str, Any] = Field(default_factory=dict)


class AnalysisSummary(ApiModel):
    """What tells runs of one kind apart (``api/services/summaries.py``): the main settings, with
    the value the result used where the request left one out, and an audited flight's verdict.
    Only the fields a run has are set."""

    version: int = 1
    altitude_agl_m: float | None = None
    height_reference: str | None = None
    grid: bool | None = None
    zone_profile: str | None = None
    custom_zone_rules: bool | None = None
    zone_layer_count: int | None = None
    unverified_band: str | None = None
    max_dimension_m: float | None = None
    max_speed_ms: float | None = None
    buffer_rule: str | None = None
    sora_volume: bool | None = None
    assembly_count: int | None = None
    top_n: int | None = None
    min_separation_km: float | None = None
    origin_name: str | None = None
    destination_name: str | None = None
    corridor_width_m: float | None = None
    cruise_reference: str | None = None
    cruise_altitude_agl_m: float | None = None
    cruise_altitude_amsl_m: float | None = None
    drone_count: int | None = None
    min_separation_m: float | None = None
    audience_buffer_rule: str | None = None
    mode: str | None = None
    coverage: str | None = None
    camera: str | None = Field(default=None, description="A camera preset's id, or the name of a camera given in full")
    target_gsd_cm: float | None = None
    front_overlap_pct: float | None = None
    side_overlap_pct: float | None = None
    transit_legs: bool | None = None
    spray_rate_l_per_ha: float | None = None
    spray_swath_m: float | None = None
    ceiling_agl_m: float | None = None
    max_distance_from_home_m: float | None = None
    band_ceiling: str | None = None
    flight_name: str | None = None
    flight_source: str | None = None
    report_id: str | None = None
    verdict: str | None = None
    date: str | None = None
    window_start: str | None = None
    window_end: str | None = None
    utc_offset_min: float | None = None
    daylight_profile: str | None = None
    min_sun_elevation_deg: float | None = None
    height_agl_m: float | None = None
    target_height_agl_m: float | None = None
    observer_count: int | None = None
    radio_check: bool | None = None
    frequency_mhz: float | None = None
    per_feature: bool | None = None
    batch_feature_count: int | None = None
    feature_count: int | None = Field(default=None, description="Features the run was limited to; null = the whole dataset")


class AnalysisListItem(ApiModel):
    """An analysis without its parameters and result, as listings return it."""

    id: str
    kind: str
    status: AnalysisStatus
    progress: float = 0.0
    stage: str | None = None
    dataset_id: str | None = None
    by_dataset_owner: bool = Field(
        default=False,
        description="Created with the dataset's owner token (always false without a dataset). "
        "Where owner tokens are enforced, a dataset's listing holds only these and the ids the caller names.",
    )
    summary: AnalysisSummary | None = None
    error: ErrorInfo | None = None
    datapack: str | None = None
    datapack_synthetic: bool = False
    backend: str | None = None
    created_at: datetime
    started_at: datetime | None = None
    finished_at: datetime | None = None
    duration_ms: int | None = None


class AnalysisInfo(AnalysisListItem):
    """One analysis with its parameters and result."""

    feature_indices: list[int] | None = None
    params: dict[str, Any] = Field(default_factory=dict)
    result: dict[str, Any] | None = None
    # Only in the creation response: keep it to delete/cancel later (see api/ownership.py).
    owner_token: str | None = None


class AnalysesPage(ApiModel):
    items: list[AnalysisListItem]
    total: int


class FullAnalysesPage(ApiModel):
    """``GET /api/analyses/?full=true``."""

    items: list[AnalysisInfo]
    total: int


class ModuleMeta(ApiModel):
    kind: str
    title: str
    description: str
    requires: list[str] = Field(default_factory=list)
    optional: list[str] = Field(default_factory=list)
    params_schema: dict[str, Any] = Field(default_factory=dict)


class ZoneFileInfo(ApiModel):
    """The national zone file a pack's zones layer came from (``seed.datapack --zones``; ``aixm``
    for an AIXM 5.1 file), the FAA UAS Facility Map of a US pack (``faa_uasfm``) or the NATS
    dataset of a UK one (``nats_uas``)."""

    source: Literal["ed269", "ed318", "faa_uasfm", "aixm", "nats_uas"]
    feature_count: int | None = Field(default=None, description="Zones kept: those reaching into the pack's area")
    zones_in_file: int | None = None
    published: str | None = Field(default=None, description="The date the file gives itself (YYYY-MM-DD), if any")
    published_from: str | None = Field(default=None, description="Where that date was read in the file")
    provider: str | None = None
    licence: str = ""
    redistributable: bool = False
    url: str | None = None
    file_name: str | None = None
    imported_utc: str | None = None


class DatapackInfo(ApiModel):
    name: str
    bbox: list[float]
    synthetic: bool
    layers: list[str]
    version: str | None = None
    created_utc: str | None = None
    attribution: list[str] = Field(default_factory=list)
    integrity: Literal["verified", "unverified", "mismatch"] = Field(
        default="unverified",
        description="verified: the files match the manifest's SHA-256 values; unverified: an older pack "
        "without hashes; mismatch: a file changed or is missing, so analyses refuse the pack",
    )
    content_sha256: str | None = Field(default=None, description="SHA-256 over the layer hashes, as the manifest states it")
    zone_file: ZoneFileInfo | None = None
    rule_profile: str | None = Field(default=None, description="The zone_profile analyses in the pack's area default to; null: dgca_2021")


class SigningMeta(ApiModel):
    """The key that signs brief bundles (``signature.json``): publish it so recipients can check."""

    algorithm: Literal["Ed25519"] = "Ed25519"
    key_id: str = Field(description="First 16 hex characters of the SHA-256 of the raw public key")
    public_key: str = Field(description="The raw 32-byte public key, base64")


class FlightmdMeta(ApiModel):
    configured: bool
    url: str | None = None


class MetaResponse(ApiModel):
    version: str
    schema_version: str
    modules: list[ModuleMeta]
    cameras: dict[str, CameraSpec]
    uas_presets: dict[str, UasPreset]
    shear_presets: dict[str, ShearPreset] = Field(default_factory=dict)
    wind_limit_presets: dict[str, WindLimitPreset] = Field(default_factory=dict)
    zone_rules: ZoneRules = Field(description="The rules of default_zone_profile (what every module uses unless told otherwise)")
    zone_profiles: dict[str, ZoneRules] = Field(
        default_factory=dict,
        description="Named airspace rule sets for zone_profile (each says its source in 'reference'); 'custom' means the analysis' own zone_rules",
    )
    default_zone_profile: str = "dgca_2021"
    datapacks: list[DatapackInfo]
    basemap_labels: bool = Field(
        default=False,
        description="The offline map can show place names: its fonts and sprites are installed beside the packs "
        "(seed.datapack --label-assets), served under /api/basemap-assets/",
    )
    pack_builds: bool = Field(default=False, description="POST /api/datapacks/build/ builds a pack (ALLOW_PACK_BUILDS)")
    limits: dict[str, float]
    flightmd: FlightmdMeta
    global_listing: bool = True
    owner_tokens_required: bool = False
    app_env: Literal["development", "production"]
    signing: SigningMeta | None = Field(default=None, description="null: brief bundles are not signed")


class HealthResponse(ApiModel):
    status: Literal["ok", "degraded"]
    version: str
    schema_version: str
    db: Literal["ok", "error"]
    datapacks: list[str]
    native_backend: str
    refusals: dict[str, int] | None = Field(
        None,
        description="Refused requests per error code since the process started, for monitoring. "
        "Only for a request from the server itself (loopback, not through a proxy); null otherwise.",
    )


class FlightmdFetchRequest(BaseModel):
    """Body of ``POST /api/flightmd/fetch/``."""

    model_config = ConfigDict(extra="forbid")

    url: str = Field(min_length=1, max_length=2000)


class ContextResponse(ApiModel):
    """``GET /api/context/``: context layers of the data pack that covers a map view."""

    datapack: str | None = Field(description="Name of the data pack used; null when no pack covers the view")
    synthetic: bool = False
    bbox: list[float] = Field(description="[min_lon, min_lat, max_lon, max_lat] of the request")
    layers: dict[str, dict[str, Any]] = Field(description="Layer name → GeoJSON FeatureCollection")
    truncated: dict[str, bool] = Field(description="Layer name → true when it was cut at the feature or vertex limit")
    counts: dict[str, int] = Field(description="Layer name → features that matched before the cut")
    limit: int
    attribution: list[str] = Field(default_factory=list)


class PlaceResult(ApiModel):
    """One ``GET /api/places/`` match: typed coordinates or a data-pack aerodrome."""

    label: str
    kind: Literal["coordinates", "aerodrome"]
    ident: str | None = None
    lon: float
    lat: float
    detail: str = ""
    datapack: str | None = None


class PackBuildRequest(BaseModel):
    """Body of ``POST /api/datapacks/build/``: what ``python -m seed.datapack --bbox`` takes."""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$", description="Folder name of the new pack")
    bbox: tuple[float, float, float, float] = Field(description="min_lon, min_lat, max_lon, max_lat; at most 2° × 2°")
    iso3: str | None = Field(
        default=None, pattern=r"^[A-Za-z]{3}$",
        description="Country (ISO 3166-1 alpha-3) of the WorldPop population file; without it the pack has no population",
    )
    skip: list[str] = Field(default_factory=list, max_length=20, description="Layers to leave out (docs/data-guide.md)")
    lite: bool = Field(default=False, description="90 m terrain (Copernicus GLO-90) instead of 30 m")


class PackBuildInfo(ApiModel):
    name: str
    bbox: tuple[float, float, float, float]
    state: Literal["running", "done", "failed", "cancelled"]
    layers: dict[str, Literal["running", "done", "failed", "skipped"]] = Field(
        description="Each layer the build has reached, in build order"
    )
    log: list[str] = Field(description="The builder's last lines of output")
    started_at: datetime
    finished_at: datetime | None = None


class GeometryParseRequest(BaseModel):
    """Body of ``POST /api/geometry/parse``."""

    model_config = ConfigDict(extra="forbid")

    # The core caps the text at 100 kB with a clear message; this only bounds the request.
    text: str = Field(max_length=400_000)
    shape: Literal["auto", "point", "line", "polygon"] = "auto"


class GeometryParseResponse(ApiModel):
    """Result of ``POST /api/geometry/parse``: one WGS84 GeoJSON geometry and how it was read."""

    geometry: dict[str, Any]
    kind: str = Field(description="GeoJSON geometry type of `geometry`")
    source: Literal["geojson", "wkt", "coordinates"]
    vertices: int
    issues: list[Issue] = Field(default_factory=list)


__all__ = [
    "AnalysesPage",
    "AnalysisInfo",
    "AnalysisListItem",
    "AnalysisSummary",
    "FullAnalysesPage",
    "AnalysisRequest",
    "ApiModel",
    "ContextResponse",
    "DatapackInfo",
    "ErrorInfo",
    "ErrorResponse",
    "FileInfo",
    "FilesPage",
    "FlightmdFetchRequest",
    "FlightmdMeta",
    "GeometryParseRequest",
    "GeometryParseResponse",
    "HealthResponse",
    "MeasurementItem",
    "MeasurementsPage",
    "MetaResponse",
    "ModuleMeta",
    "PlaceResult",
    "SampleInfo",
    "SigningMeta",
]
