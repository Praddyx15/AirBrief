/**
 * Workspace module types and static metadata. The components are wired up in
 * `components/modules/registry.tsx`, which builds each `ModuleDefinition` from `MODULE_META` plus
 * the module's Panel / Results / buildLayers.
 *
 * `ModuleId` is the `?m=` URL value (kebab-case); `kinds` are API analysis kinds (snake_case).
 */

import type { ComponentType } from "react";
import type { Layer, PickingInfo } from "@deck.gl/core";
import type { HatchAtlas } from "./colors";
import { formatDate, formatHeight, formatLength, formatNumber, formatSpeed, formatUtcOffset } from "./format";
import { DAYLIGHT_PROFILE_SHORT } from "./labels";
import { tr } from "./messages";
import type { Units } from "./store";
import type { AnalysisInfo, AnalysisKind, AnalysisListItem, AnalysisSummary, DatasetFeatureCollection, FeatureCollection, FileInfo, ZoneKind } from "./types";

export type ModuleId = "measure" | "airspace" | "ground-risk" | "evtol" | "shows" | "survey" | "flight-audit" | "environment" | "line-of-sight";

export const MODULE_IDS: readonly ModuleId[] = [
  "measure",
  "airspace",
  "ground-risk",
  "evtol",
  "shows",
  "survey",
  "flight-audit",
  "environment",
  "line-of-sight",
];

/** Lucide icon component names used by the rail (import these by name from lucide-react). */
export type ModuleIconName = "Ruler" | "Plane" | "Users" | "Building2" | "Sparkles" | "Grid3x3" | "Route" | "Sun" | "RadioTower";

export interface ModuleMetaEntry {
  id: ModuleId;
  /** short rail label */
  label: string;
  /** one sentence for tooltips, the command palette and the landing page */
  description: string;
  /** lucide-react icon component name */
  icon: ModuleIconName;
  /** analysis kinds this module runs/displays; empty for the measure module */
  kinds: readonly AnalysisKind[];
}

export const MODULE_META: Readonly<Record<ModuleId, ModuleMetaEntry>> = {
  measure: {
    id: "measure",
    label: tr("app.moduleMeta.measure.label"),
    description: tr("app.moduleMeta.measure.description"),
    icon: "Ruler",
    kinds: [],
  },
  airspace: {
    id: "airspace",
    label: tr("app.moduleMeta.airspace.label"),
    description: tr("app.moduleMeta.airspace.description"),
    icon: "Plane",
    kinds: ["airspace"],
  },
  "ground-risk": {
    id: "ground-risk",
    label: tr("app.moduleMeta.groundRisk.label"),
    description: tr("app.moduleMeta.groundRisk.description"),
    icon: "Users",
    kinds: ["ground_risk"],
  },
  evtol: {
    id: "evtol",
    label: tr("app.moduleMeta.evtol.label"),
    description: tr("app.moduleMeta.evtol.description"),
    icon: "Building2",
    kinds: ["evtol_siting", "evtol_corridor"],
  },
  shows: {
    id: "shows",
    label: tr("app.moduleMeta.shows.label"),
    description: tr("app.moduleMeta.shows.description"),
    icon: "Sparkles",
    kinds: ["show"],
  },
  survey: {
    id: "survey",
    label: tr("app.moduleMeta.survey.label"),
    description: tr("app.moduleMeta.survey.description"),
    icon: "Grid3x3",
    kinds: ["survey"],
  },
  "flight-audit": {
    id: "flight-audit",
    label: tr("app.moduleMeta.flightAudit.label"),
    description: tr("app.moduleMeta.flightAudit.description"),
    icon: "Route",
    kinds: ["flight_audit"],
  },
  environment: {
    id: "environment",
    label: tr("app.moduleMeta.environment.label"),
    description: tr("app.moduleMeta.environment.description"),
    icon: "Sun",
    kinds: ["environment"],
  },
  "line-of-sight": {
    id: "line-of-sight",
    label: tr("app.moduleMeta.lineOfSight.label"),
    description: tr("app.moduleMeta.lineOfSight.description"),
    icon: "RadioTower",
    kinds: ["line_of_sight"],
  },
};

/** Modules in rail order. */
export const MODULE_LIST: readonly ModuleMetaEntry[] = MODULE_IDS.map((id) => MODULE_META[id]);

export function isModuleId(value: unknown): value is ModuleId {
  return typeof value === "string" && (MODULE_IDS as readonly string[]).includes(value);
}

/** The module that owns an analysis kind (e.g. "evtol_corridor" → "evtol"). */
export function moduleForKind(kind: AnalysisKind): ModuleId {
  for (const id of MODULE_IDS) {
    if (MODULE_META[id].kinds.includes(kind)) return id;
  }
  return "measure";
}

/**
 * Result layers (`analysis.result.layers` keys) that show where an analysis' answer is. The
 * workspace brings these into view when a result arrives. Other layers can reach far beyond
 * them (e.g. airspace zone rings around distant aerodromes), so they are left out.
 */
export const RESULT_FOCUS_LAYERS: Readonly<Record<AnalysisKind, readonly string[]>> = {
  airspace: ["input"],
  ground_risk: ["footprint", "input"],
  evtol_siting: ["candidates", "input"],
  evtol_corridor: ["route", "corridor", "endpoints"],
  show: ["paths", "show_box", "audience_buffer"],
  survey: ["input", "blocks", "lines"],
  flight_audit: ["path", "home", "training_box"],
  environment: ["input", "emi_search"],
  line_of_sight: ["input", "observers", "radio_paths"],
};

function zoneRulesPart(s: Partial<AnalysisSummary>): string | null {
  if (s.zone_profile === "custom" || s.custom_zone_rules) return tr("app.summary.customRules");
  // no zone_profile: stored before profiles, with the conservative rules
  return s.zone_profile === "dgca_2021" ? null : tr("app.summary.conservativeRules");
}

/**
 * A one-line summary of the parameters that tell runs of the same kind apart, for the
 * History table, e.g. "60 m AGL · grid" or "P4 RTK · 100 m AGL · 80/70% overlap", from the
 * `summary` the API keeps of each run; unknown parts are skipped.
 * `cameras` maps survey camera preset ids to their specs (`Meta.cameras`).
 */
export function analysisParamsSummary(
  analysis: Pick<AnalysisListItem, "kind" | "summary">,
  units: Units,
  cameras?: Readonly<Record<string, { name: string }>>,
): string {
  const s: Partial<AnalysisSummary> = analysis.summary ?? {};
  const agl = (m: number | null | undefined) => (m == null ? null : tr("app.summary.agl", { height: formatHeight(m, units) }));
  const metres = (key: Parameters<typeof tr>[0], m: number | null | undefined) => (m == null ? null : tr(key, { length: formatLength(m, units) }));
  // A planned height in its reference (airbrief_core heights): "120 m above take-off", "1,050 m AMSL".
  const planned = (m: number | null | undefined, reference: string | null | undefined) =>
    m == null
      ? null
      : reference === "takeoff"
        ? tr("app.summary.aboveTakeoff", { height: formatHeight(m, units) })
        : reference === "amsl"
          ? tr("app.summary.amsl", { height: formatHeight(m, units) })
          : reference === "ellipsoid"
            ? tr("app.summary.aboveEllipsoid", { height: formatHeight(m, units) })
            : agl(m);
  const parts: (string | null)[] = [];
  switch (analysis.kind) {
    case "airspace":
      parts.push(planned(s.altitude_agl_m, s.height_reference));
      if (s.grid !== false) parts.push(tr("app.summary.grid"));
      parts.push(zoneRulesPart(s));
      if (s.zone_layer_count) parts.push(tr("app.summary.zoneLayers", { count: s.zone_layer_count }));
      break;
    case "ground_risk":
      parts.push(metres("app.summary.span", s.max_dimension_m));
      parts.push(s.max_speed_ms == null ? null : formatSpeed(s.max_speed_ms, units));
      parts.push(agl(s.altitude_agl_m));
      if (s.buffer_rule === "ballistic") parts.push(tr("app.summary.ballisticBuffer"));
      if (s.sora_volume) parts.push(tr("app.summary.soraVolume"));
      if (s.assembly_count) parts.push(tr("app.summary.events", { count: s.assembly_count }));
      break;
    case "evtol_siting":
      parts.push(s.top_n == null ? null : tr("app.summary.top", { count: formatNumber(s.top_n) }));
      parts.push(s.min_separation_km == null ? null : metres("app.summary.apart", s.min_separation_km * 1000));
      parts.push(zoneRulesPart(s));
      if (s.unverified_band === "exclude") parts.push(tr("app.summary.airportBandsOut"));
      break;
    case "evtol_corridor":
      parts.push(s.origin_name && s.destination_name ? `${s.origin_name} → ${s.destination_name}` : null);
      parts.push(metres("app.summary.wide", s.corridor_width_m));
      parts.push(s.cruise_reference === "amsl" ? planned(s.cruise_altitude_amsl_m, "amsl") : agl(s.cruise_altitude_agl_m));
      parts.push(zoneRulesPart(s));
      if (s.unverified_band === "exclude") parts.push(tr("app.summary.airportBandsOut"));
      break;
    case "show":
      parts.push(s.drone_count == null ? null : tr("app.summary.drones", { count: s.drone_count }));
      parts.push(metres("app.summary.separation", s.min_separation_m));
      if (s.audience_buffer_rule === "ballistic" || s.audience_buffer_rule === "one_to_one") {
        parts.push(s.audience_buffer_rule === "ballistic" ? tr("app.summary.ballisticAudience") : tr("app.summary.oneToOneAudience"));
      }
      break;
    case "survey": {
      const corridor = s.coverage === "corridor" ? metres("app.summary.corridor", s.corridor_width_m) : null;
      if (s.mode === "spraying") {
        // e.g. "Spraying · 20 L/ha · 5 m swath · corridor 30 m wide"
        parts.push(
          tr("app.summary.spraying"),
          tr("app.summary.rate", { rate: formatNumber(s.spray_rate_l_per_ha ?? 20) }),
          metres("app.summary.swath", s.spray_swath_m ?? 5),
          corridor,
        );
        break;
      }
      parts.push(s.camera ? (cameras?.[s.camera]?.name ?? s.camera) : null);
      parts.push(
        s.target_gsd_cm == null ? planned(s.altitude_agl_m, s.height_reference) : tr("app.summary.gsd", { gsd: formatNumber(s.target_gsd_cm) }),
      );
      parts.push(
        s.front_overlap_pct == null || s.side_overlap_pct == null
          ? null
          : tr("app.summary.overlap", { front: formatNumber(s.front_overlap_pct), side: formatNumber(s.side_overlap_pct) }),
      );
      parts.push(corridor);
      if (s.transit_legs) parts.push(tr("app.summary.transitLegs"));
      break;
    }
    case "flight_audit":
      parts.push(s.ceiling_agl_m == null ? null : tr("app.summary.ceiling", { height: formatHeight(s.ceiling_agl_m, units) }));
      parts.push(s.flight_name ?? null);
      parts.push(metres("app.summary.fromTakeoff", s.max_distance_from_home_m));
      parts.push(zoneRulesPart(s));
      if (s.band_ceiling === "permission") parts.push(tr("app.summary.bandCeilingsPermission"));
      break;
    case "environment": {
      // e.g. "21 Jun 2026 · 17:30–19:30 UTC+05:30 · FAA Part 107 · 120 m AGL"
      parts.push(s.date ? formatDate(s.date, { withTime: false, utc: true }) : null);
      const offset = s.utc_offset_min == null ? "" : ` ${formatUtcOffset(s.utc_offset_min)}`;
      parts.push(s.window_start && s.window_end ? `${s.window_start}–${s.window_end}${offset}` : null);
      const profile = s.daylight_profile && s.daylight_profile in DAYLIGHT_PROFILE_SHORT
        ? (s.daylight_profile as keyof typeof DAYLIGHT_PROFILE_SHORT)
        : "india_daylight";
      const minSun = s.min_sun_elevation_deg ?? 0;
      parts.push(profile === "custom" ? tr("app.summary.sun", { degrees: formatNumber(minSun) }) : DAYLIGHT_PROFILE_SHORT[profile]);
      parts.push(agl(s.height_agl_m));
      break;
    }
    case "line_of_sight": {
      // e.g. "120 m AGL · 2 observers · 2.4 GHz"
      parts.push(agl(s.target_height_agl_m ?? 120));
      parts.push(s.observer_count ? tr("app.summary.observers", { count: s.observer_count }) : null);
      const mhz = s.radio_check === false ? null : (s.frequency_mhz ?? 2400);
      parts.push(
        mhz === null
          ? null
          : mhz >= 1000
            ? tr("app.summary.ghz", { value: formatNumber(mhz / 1000, { maximumFractionDigits: 3 }) })
            : tr("app.summary.mhz", { value: formatNumber(mhz) }),
      );
      break;
    }
    default:
      break;
  }
  if (s.per_feature) {
    parts.push(s.batch_feature_count == null ? tr("app.summary.perFeature") : tr("app.summary.perFeatureCount", { count: formatNumber(s.batch_feature_count) }));
  }
  return parts.filter((s): s is string => Boolean(s)).join(" · ");
}

// What a module implementation provides. The prose verison is in frontend/README.md, "Module contract".

/** Props for a module's inspector panel (form + run). */
export interface ModulePanelProps {
  datasetId: string | null;
  file: FileInfo | null;
  /** WGS84 features of the dataset (null while loading or without a dataset) */
  features: DatasetFeatureCollection | null;
  /** selected feature indices (from the URL `f`), empty when nothing is selected */
  selectedFeatures: number[];
  /** the analysis shown in the URL (`a`), only when its kind is one of this module's `kinds` */
  analysis: AnalysisInfo | null;
  /** call after `createAnalysis` succeeds so the workspace writes `?a=` and opens the drawer */
  onAnalysisStarted: (analysis: AnalysisInfo) => void;
}

/**
 * Props for a module's results drawer content.
 *
 * For modules with analysis `kinds`, the workspace renders `Results` only when `analysis` is
 * non-null AND `analysis.kind` is one of the module's kinds (any status: show progress /
 * error states yourself or rely on the drawer's job header). The measure module (no kinds)
 * receives `analysis: null` and works from `datasetId` / `file`.
 */
export interface ModuleResultsProps {
  analysis: AnalysisInfo | null;
  datasetId: string | null;
  file: FileInfo | null;
}

/** Everything a module needs to build its deck.gl layers. */
export interface ModuleLayerContext {
  /** same object as the first argument of `buildLayers` (kept for convenience) */
  analysis: AnalysisInfo | null;
  features: DatasetFeatureCollection | null;
  /** layer ids hidden by the user (`useUi().hiddenLayers`) */
  hiddenLayers: ReadonlySet<string>;
  hoveredFeature: number | null;
  selectedFeature: number | null;
  /** playback time in seconds (shows, flight audit); live while playing */
  time: number;
  /** highlighted result row of the active module (`useUi().resultHighlight`), e.g. "block-2" */
  resultHighlight: string | null;
  reducedMotion: boolean;
  units: Units;
  /** hatch atlas for zone fills (FillStyleExtension), null until created in the browser */
  hatch: HatchAtlas | null;
  theme: "dark" | "light";
  /** the map is in 3D (pitched) mode. Layer factories already apply the height rule (`withHeights`): flat in 2D, above the ground in 3D */
  view3d: boolean;
}

/** A toggleable map layer of a module, listed in the Layers panel with its legend. */
export interface ModuleLayerInfo {
  /**
   * Unique id, convention `${moduleId}:${layerKey}`, e.g. "airspace:zones". Every deck.gl
   * layer returned by `buildLayers` must have `id === info.id` or start with `${info.id}/`
   * (e.g. "airspace:zones/labels"): the workspace hides those when the user turns the layer
   * off. Deck layers whose id matches no ModuleLayerInfo are always shown.
   */
  id: string;
  label: string;
  /** analysis kinds for which this layer exists (omit = all of the module's kinds) */
  kinds?: readonly AnalysisKind[];
  /**
   * Key in `analysis.result.layers` (or in the module's `derivedLayers`) holding this layer's
   * GeoJSON, used by the drawer's "Layers as table" tab. Omit when the layer has no GeoJSON.
   */
  resultLayer?: string;
  /** listed only for one-result-per-feature analyses (`components/modules/batch.tsx`), which list nothing else */
  batch?: boolean;
}

/** One entry of a categorical legend. Never rely on colour alone: the label is required. */
export interface LegendItem {
  label: string;
  /** CSS colour: hex, rgb() or `var(--token)` */
  color: string;
  /** swatch shape (default "fill"); "hatch" = diagonal lines in `color` (e.g. a buffer ring) */
  shape?: "fill" | "line" | "dashed-line" | "point" | "ring" | "hex" | "hatch";
  /** draw the zone hatch swatch (colour + pattern) instead of `color` */
  zone?: ZoneKind;
  /** muted text after the label, e.g. a count or a range */
  detail?: string;
}

/** A legend block shown on the map (bottom-left). */
export interface LegendSpec {
  /** unique per map, e.g. "airspace:zones" */
  id: string;
  title: string;
  kind: "categorical" | "ramp";
  /** categorical entries */
  items?: readonly LegendItem[];
  /** ramp: CSS colours from low to high, evenly spaced along the bar */
  stops?: readonly string[];
  /** ramp: numeric break values (at least 2), evenly spaced along the bar, low to high */
  breaks?: readonly number[];
  /** unit printed after the breaks, e.g. "people/km²", "m", "score" */
  unit?: string;
  /** custom break formatter (default: formatNumber) */
  formatBreak?: (value: number) => string;
  /** id of the ModuleLayerInfo this legend describes: hidden with it, and "View as table" opens it */
  layerId?: string;
  /** one short sentence under the legend (e.g. "Indicative, not an official map") */
  note?: string;
}

export interface ModuleLayerOutput {
  layers: Layer[];
  legends: LegendSpec[];
}

export interface ModuleDefinition extends ModuleMetaEntry {
  /** inspector panel (form, presets, Advanced, Run) */
  Panel: ComponentType<ModulePanelProps>;
  /** results drawer content (KPIs, charts, tables) */
  Results?: ComponentType<ModuleResultsProps>;
  /** toggleable map layers (Layers panel + hiding) */
  layers?: readonly ModuleLayerInfo[];
  /**
   * Map layers + legends for an analysis of this module. Called by the workspace only when
   * `analysis.status === "COMPLETED"` and `analysis.result !== null` and the kind is one of
   * `kinds`. Must be pure and cheap (it runs on every hover/selection/time change; memoise
   * heavy data transforms by `analysis.id`). Return deck.gl layers with ids following
   * `ModuleLayerInfo.id`, `pickable: true` where hover/click should work.
   */
  buildLayers?: (analysis: AnalysisInfo, ctx: ModuleLayerContext) => ModuleLayerOutput;
  /** hover tooltip text for a picked object of one of this module's layers (null = none) */
  describePick?: (info: PickingInfo) => string | null;
  /** click on one of this module's layers; return true when handled (skips feature selection) */
  onPick?: (info: PickingInfo) => boolean;
  /**
   * Extra GeoJSON layers built from result fields that are not in `result.layers` (e.g. H3 cells
   * as polygons), merged with them for the Layers panel and "Layers as table". Called for a
   * completed analysis of this module; memoise by the source arrays (`derived`).
   */
  derivedLayers?: (analysis: AnalysisInfo) => Record<string, FeatureCollection>;
}
