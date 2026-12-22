/**
 * Display names for API enum values and export formats, shared by every screen that shows them
 * (recent datasets, the workspace, the report), so the same thing is never called two names.
 */

import labels from "@/messages/en/labels.json";
import { tr } from "./messages";

import type {
  AircraftType,
  AnalysisExportFormat,
  AssemblyBand,
  AssemblyHit,
  BandCeiling,
  CrsSource,
  DaylightProfile,
  DaylightSegmentKind,
  DaylightSegmentStatus,
  Ed318Limits,
  EmiKind,
  FileExportFormat,
  FileType,
  ZoneProfileKey,
  CameraKind,
  DistanceFrom,
  HeightReference,
  LandCoverClass,
  ObstacleHeightSource,
  TakeoffSource,
  UnverifiedBand,
} from "./types";

/** "shapefile" → "Shapefile" (never the raw enum, never upper-cased "GEOJSON"). */
export const FILE_TYPE_LABEL: Readonly<Record<FileType, string>> = labels.fileType;

/** Where the coordinate system came from, as a noun phrase: "From the .prj file". */
export const CRS_SOURCE_LABEL: Readonly<Record<CrsSource, string>> = labels.crsSource;

export function fileTypeLabel(type: FileType | null | undefined): string | null {
  return type ? FILE_TYPE_LABEL[type] ?? type : null;
}

export function crsSourceLabel(source: CrsSource | null | undefined): string | null {
  return source ? CRS_SOURCE_LABEL[source] ?? source : null;
}

export interface ExportLabel {
  label: string;
  description: string;
}

/** An export menu entry's note while the menu fetches a file: `self` on that entry, `other` on the rest. */
export const EXPORT_BUSY_NOTE = labels.exportBusyNote;

/** Dataset exports (`GET /api/files/{id}/export/?format=`). */
export const FILE_EXPORT_LABEL: Readonly<Record<FileExportFormat, ExportLabel>> = labels.fileExport;

/** Analysis exports (`GET /api/analyses/{id}/export/?format=`). */
export const ANALYSIS_EXPORT_LABEL: Readonly<Record<AnalysisExportFormat, ExportLabel>> = labels.analysisExport;

/** Data-pack layer keys (airbrief_core/data/datapack.py LAYER_KEYS). */
export const DATAPACK_LAYER_LABEL: Readonly<Record<string, string>> = labels.datapackLayer;

export function datapackLayerLabel(key: string): string {
  const known = DATAPACK_LAYER_LABEL[key];
  if (known) return known;
  const words = key.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Daylight profiles, as offered in the environment form. */
export const DAYLIGHT_PROFILE_LABEL: Readonly<Record<DaylightProfile, string>> = labels.daylightProfile;

/** Short profile names for one-line summaries (History). */
export const DAYLIGHT_PROFILE_SHORT: Readonly<Record<DaylightProfile, string>> = labels.daylightProfileShort;

export const DAYLIGHT_SEGMENT_LABEL: Readonly<Record<DaylightSegmentKind, string>> = labels.daylightSegment;

/** How the chosen profile treats a segment (evidence wording, never a go/no-go). */
export const DAYLIGHT_STATUS_LABEL: Readonly<Record<DaylightSegmentStatus, string>> = labels.daylightStatus;

/** Power and communication features near an operation (interference-proximity evidence). */
export const EMI_KIND_LABEL: Readonly<Record<EmiKind, string>> = labels.emiKind;

// SORA 2.5 operational volume (airbrief_core/models/ground_risk_volume.py)

/** Contingency-manoeuvre family of the aircraft. */
export const AIRCRAFT_TYPE_LABEL: Readonly<Record<AircraftType, string>> = labels.aircraftType;

/** Ground risk buffer rules. */
export const GRB_RULE_LABEL: Readonly<Record<"one_to_one" | "ballistic", string>> = labels.grbRule;

/** Where an outdoor assembly came from. */
export const ASSEMBLY_SOURCE_LABEL: Readonly<Record<AssemblyHit["source"], string>> = labels.assemblySource;

/** Assembly venue kinds of the data pack (OSM tags) and user events. */
export const ASSEMBLY_KIND_LABEL: Readonly<Record<string, string>> = labels.assemblyKind;

/** Size bands of SORA 2.5 Tables 8–13 (Step #8). */
export const ASSEMBLY_BAND_LABEL: Readonly<Record<AssemblyBand, string>> = labels.assemblyBand;

/** Land-cover classes of the data pack (airbrief_core LAND_COVER_LABELS). */
export const LAND_COVER_LABEL: Readonly<Record<LandCoverClass, string>> = labels.landCover;

/** How the density grid cell size was chosen. */
export const GRID_SOURCE_LABEL: Readonly<Record<"auto" | "user" | "coarsened", string>> = labels.gridSource;

/** How a planned height is read (airbrief_core/analyses/heights.py), as a segmented-control label. */
export const HEIGHT_REFERENCE_LABEL: Readonly<Record<HeightReference, string>> = labels.heightReference;

/** The same, as words after a value: "120 m above take-off". */
export const HEIGHT_REFERENCE_SUFFIX: Readonly<Record<HeightReference, string>> = labels.heightReferenceSuffix;

/** What each reference means, for hints and tooltips. */
export const HEIGHT_REFERENCE_HINT: Readonly<Record<HeightReference, string>> = labels.heightReferenceHint;

/** Where the take-off point came from. */
export const TAKEOFF_SOURCE_LABEL: Readonly<Record<TakeoffSource, string>> = labels.takeoffSource;

/** How an obstacle's height is known (OSM tag, building levels, a per-kind assumption, or an authority's obstacle file). */
export const OBSTACLE_HEIGHT_SOURCE_LABEL: Readonly<Record<ObstacleHeightSource, string>> = labels.obstacleHeightSource;

export const CAMERA_KIND_LABEL: Readonly<Record<CameraKind, string>> = labels.cameraKind;

/** Airspace rule sets (`zone_profile`). */
export const ZONE_PROFILE_LABEL: Readonly<Record<ZoneProfileKey, string>> = labels.zoneProfile;

export const ZONE_PROFILE_HINT: Readonly<Record<ZoneProfileKey, string>> = labels.zoneProfileHint;

/** What an aerodrome band was measured from. */
export const DISTANCE_FROM_LABEL: Readonly<Record<DistanceFrom, string>> = labels.distanceFrom;

// Assessment choices (Settings, docs/features/choices.md)

export const BAND_CEILINGS: readonly BandCeiling[] = ["exceedance", "permission"];
export const UNVERIFIED_BANDS: readonly UnverifiedBand[] = ["permission", "exclude"];
export const ED318_LAYOUTS: readonly Ed318Limits[] = ["geometry", "properties"];

export const BAND_CEILING_LABEL: Readonly<Record<BandCeiling, string>> = labels.bandCeiling;

export const BAND_CEILING_HINT: Readonly<Record<BandCeiling, string>> = labels.bandCeilingHint;

export const UNVERIFIED_BAND_LABEL: Readonly<Record<UnverifiedBand, string>> = labels.unverifiedBand;

export const UNVERIFIED_BAND_HINT: Readonly<Record<UnverifiedBand, string>> = labels.unverifiedBandHint;

export const ED318_LIMITS_LABEL: Readonly<Record<Ed318Limits, string>> = labels.ed318Limits;

export const ED318_LIMITS_HINT: Readonly<Record<Ed318Limits, string>> = labels.ed318LimitsHint;

/** The ED-318 entry of an export menu, naming the layout the file gets. */
export function ed318ExportLabel(base: ExportLabel, limits: Ed318Limits): ExportLabel {
  return { label: tr("labels.ed318Export", { limits }), description: base.description };
}
