/**
 * Layers of the print-friendly SVG maps (`geometry-svg.tsx`): the report's overview map of one
 * dataset and analysis (`buildMapLayers`), and the operation evidence brief's map of several
 * analyses (`briefMapLayers`). Colours and names are the workspace map's for each module.
 */

import { batchVerdictColors, isBatchResult } from "@/lib/batch";
import { CATEGORICAL } from "@/lib/colors";
import { tr } from "@/lib/messages";
import type { AnalysisInfo, AnalysisKind, BatchResult, DatasetFeatureCollection } from "@/lib/types";
import type { FeatureStyle, GeometryLayer } from "./geometry-svg";

/** Layers with more features than this are listed instead of drawn (the exports hold them). */
export const MAX_LAYER_FEATURES = 5000;

/**
 * Drawing order: the dataset (muted context under an analysis), fills, highlights, lines, then
 * the analysed area's boundary and points on top, so no layer in the legend is hidden.
 */
const ORDER = { dataset: -1, fill: 0, halo: 1, line: 2, boundary: 4, point: 5 } as const;

type LayerStyle = Omit<GeometryLayer, "id" | "features"> & { order: number };

export function humanizeLayer(key: string): string {
  const s = key.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function obstacleStyle(conflictLabel: string) {
  return (p: Record<string, unknown>): FeatureStyle =>
    p.conflict === true ? { label: conflictLabel, color: "var(--danger)" } : { label: tr("report.mapLayers.obstacleClear"), color: "var(--text-muted)" };
}

/** Survey battery block number (1-based, as in the blocks table and the workspace map). */
function blockNumber(p: Record<string, unknown>): number | null {
  return typeof p.block === "number" && Number.isFinite(p.block) ? p.block : null;
}

/** Same colour per block as the workspace map and table (block 1 takes the first colour). */
function blockColor(block: number): string {
  const n = CATEGORICAL.length;
  return CATEGORICAL[(((block - 1) % n) + n) % n] as string;
}

function textProperty(key: string) {
  return (p: Record<string, unknown>): string | null => (typeof p[key] === "string" && p[key] ? (p[key] as string) : null);
}

const INPUT_STYLE = { color: "var(--accent)", outline: true, strokeWidth: 2, order: ORDER.boundary } as const;

export const RESULT_LAYER_STYLE: Readonly<Partial<Record<AnalysisKind, Readonly<Record<string, LayerStyle>>>>> = {
  airspace: {
    input: { label: tr("report.mapLayers.checkedArea"), ...INPUT_STYLE },
    zones: { label: tr("report.mapLayers.zones"), color: "var(--text-muted)", order: ORDER.fill },
    obstacles: {
      label: tr("report.mapLayers.obstacles"),
      color: "var(--text-muted)",
      order: ORDER.point,
      styleFeature: obstacleStyle(tr("report.mapLayers.obstacleConflict")),
    },
  },
  ground_risk: {
    footprint: { label: tr("report.mapLayers.footprint"), color: "var(--text)", outline: true, dashed: true, order: ORDER.fill },
    contingency_volume: { label: tr("report.mapLayers.contingencyVolume"), color: "var(--warn)", outline: true, dashed: true, order: ORDER.fill },
    flight_geography: { label: tr("report.mapLayers.flightGeography"), color: "var(--accent)", order: ORDER.fill },
    assemblies: { label: tr("report.mapLayers.assemblies"), color: "var(--danger)", order: ORDER.fill, labelFeature: textProperty("name") },
    landing_candidates: {
      label: tr("report.mapLayers.landingCandidates"),
      color: "var(--ok)",
      order: ORDER.point,
      labelFeature: (p) => (typeof p.rank === "number" ? tr("report.mapLayers.rank", { rank: String(p.rank) }) : null),
    },
    input: { label: tr("report.mapLayers.flightArea"), ...INPUT_STYLE },
  },
  evtol_siting: {
    input: { label: tr("report.mapLayers.studyArea"), ...INPUT_STYLE, dashed: true },
    candidates: {
      label: tr("report.mapLayers.candidateSites"),
      color: "var(--accent)",
      order: ORDER.point,
      labelFeature: (p) => (typeof p.rank === "number" ? tr("report.mapLayers.rank", { rank: String(p.rank) }) : null),
    },
  },
  evtol_corridor: {
    corridor: { label: tr("report.mapLayers.corridorEdge"), color: "var(--text)", outline: true, dashed: true, order: ORDER.fill },
    route: { label: tr("report.mapLayers.route"), color: "var(--accent)", strokeWidth: 3, order: ORDER.line },
    endpoints: { label: tr("report.mapLayers.endpoints"), color: "var(--accent)", order: ORDER.point, labelFeature: textProperty("name") },
    obstacles: { label: tr("report.mapLayers.obstacles"), color: "var(--text-muted)", order: ORDER.point, styleFeature: obstacleStyle(tr("report.mapLayers.obstacleInCorridor")) },
  },
  show: {
    show_box: { label: tr("report.mapLayers.showBox"), color: "var(--accent)", strokeWidth: 2, order: ORDER.fill },
    audience_buffer: {
      label: tr("report.mapLayers.audienceBuffer"),
      color: "var(--danger)",
      order: ORDER.fill,
      styleFeature: (p) => ({ label: p.role === "audience" ? tr("report.mapLayers.audienceArea") : tr("report.mapLayers.audienceBuffer"), zone: "red" }),
    },
    paths: { label: tr("report.mapLayers.flightPaths"), color: "var(--text-muted)", strokeWidth: 1, order: ORDER.line },
  },
  survey: {
    input: { label: tr("report.mapLayers.surveyArea"), ...INPUT_STYLE },
    blocks: {
      label: tr("report.mapLayers.batteryBlocks"),
      color: CATEGORICAL[0] as string,
      order: ORDER.fill,
      styleFeature: (p) => {
        const n = blockNumber(p);
        return n === null ? null : { label: tr("report.mapLayers.battery", { n: String(n) }), color: blockColor(n) };
      },
      labelFeature: (p) => {
        const n = blockNumber(p);
        return n === null ? null : tr("report.mapLayers.battery", { n: String(n) });
      },
    },
    lines: { label: tr("report.mapLayers.coverage"), color: "var(--text-muted)", strokeWidth: 0.75, order: ORDER.line },
  },
  flight_audit: {
    training_box: { label: tr("report.mapLayers.trainingArea"), color: "var(--accent)", outline: true, dashed: true, order: ORDER.fill },
    path: { label: tr("report.mapLayers.flightPath"), color: "var(--ok)", strokeWidth: 2.5, order: ORDER.line },
    exceedances: { label: tr("report.mapLayers.exceedances"), color: "var(--danger)", halo: true, order: ORDER.halo },
    area_exits: { label: tr("report.mapLayers.areaExits"), color: "var(--warn)", halo: true, order: ORDER.halo },
    distance_exceedances: { label: tr("report.mapLayers.distanceExceedances"), color: "var(--danger)", halo: true, order: ORDER.halo },
    home: { label: tr("report.mapLayers.takeoffPoint"), color: "var(--ok)", order: ORDER.point, labelFeature: () => tr("report.mapLayers.takeoff") },
  },
  environment: {
    emi_search: { label: tr("report.mapLayers.emiSearch"), color: "var(--text-muted)", outline: true, dashed: true, order: ORDER.fill },
    input: { label: tr("report.mapLayers.analysedArea"), ...INPUT_STYLE },
    emi: {
      label: tr("report.mapLayers.emi"),
      color: "var(--warn)",
      strokeWidth: 2.5,
      order: ORDER.line,
      labelFeature: textProperty("label"),
    },
    point: { label: tr("report.mapLayers.evaluationPoint"), color: "var(--accent)", order: ORDER.point },
  },
  line_of_sight: {
    input: { label: tr("report.mapLayers.losArea"), ...INPUT_STYLE, dashed: true },
    radio_paths: { label: tr("report.mapLayers.radioPaths"), color: "var(--text-muted)", dashed: true, order: ORDER.line },
    observers: { label: tr("report.mapLayers.observers"), color: "var(--accent)", order: ORDER.point, labelFeature: textProperty("name") },
  },
};

/** A one-result-per-feature run: each feature in its result's colour, as on the workspace map. */
function batchLayerStyle(result: BatchResult): Readonly<Record<string, LayerStyle>> {
  const colors = batchVerdictColors(result);
  return {
    features: {
      label: tr("report.mapLayers.resultPerFeature"),
      color: "var(--text-muted)",
      order: ORDER.fill,
      styleFeature: (p) =>
        p.status === "ok" && typeof p.verdict === "string"
          ? { label: typeof p.label === "string" ? p.label : p.verdict, color: colors.get(p.verdict) ?? "var(--text-muted)" }
          : { label: tr("report.mapLayers.notAssessed"), color: "var(--text-muted)" },
    },
  };
}

/** Overview-map layers of the report, in drawing order, plus the names of layers too large to draw. */
export function buildMapLayers(
  features: DatasetFeatureCollection | null,
  analysis: AnalysisInfo | null,
): { layers: GeometryLayer[]; skipped: string[] } {
  const ordered: { order: number; layer: GeometryLayer }[] = [];
  const skipped: string[] = [];
  const result = analysis?.status === "COMPLETED" ? analysis.result : null;
  if (features) {
    ordered.push({
      order: result ? ORDER.dataset : ORDER.fill,
      layer: {
        id: "dataset",
        label: tr("report.mapLayers.datasetFeatures"),
        features: features.features,
        // Under an analysis the dataset is context: muted, with the analysis input drawn above it.
        color: result ? "var(--text-muted)" : "var(--accent)",
      },
    });
  }
  if (analysis && result) {
    const styles = isBatchResult(result) ? batchLayerStyle(result) : (RESULT_LAYER_STYLE[analysis.kind] ?? {});
    Object.entries(result.layers).forEach(([key, fc], i) => {
      if (!fc || !Array.isArray(fc.features) || fc.features.length === 0) return;
      const style = styles[key];
      const label = style?.label ?? humanizeLayer(key);
      if (fc.features.length > MAX_LAYER_FEATURES) {
        skipped.push(label);
        return;
      }
      const { order, ...rest } = style ?? {
        label,
        color: CATEGORICAL[(i + 1) % CATEGORICAL.length] as string,
        order: ORDER.line,
      };
      ordered.push({ order, layer: { ...rest, id: `analysis-${key}`, features: fc.features } });
    });
  }
  // Array.prototype.sort is stable: equal orders keep the API's layer order.
  ordered.sort((a, b) => a.order - b.order);
  return { layers: ordered.map((o) => o.layer), skipped };
}

/**
 * The layers each kind draws on the brief map: the operation and its key evidence. Grids, density
 * cells, aerodrome rings, survey lines and flight paths of shows stay out, so the map shows the
 * operation rather than the region around it (the bundle's GeoJSON and KML hold every layer).
 * The same choice as `airbrief_core/brief_html.py` (the bundle's `brief.html`).
 */
const BRIEF_LAYERS: Readonly<Record<AnalysisKind, readonly string[]>> = {
  airspace: ["input", "obstacles"],
  ground_risk: ["footprint", "contingency_volume", "flight_geography", "assemblies", "landing_candidates", "input"],
  survey: ["blocks", "input"],
  evtol_siting: ["input", "candidates"],
  evtol_corridor: ["corridor", "route", "endpoints"],
  show: ["show_box", "audience_buffer"],
  flight_audit: ["training_box", "path", "home"],
  environment: ["input", "emi"],
  line_of_sight: ["input", "radio_paths", "observers"],
};

/** Features drawn per brief layer (the bundle's GeoJSON and KML hold every feature). */
export const MAX_BRIEF_LAYER_FEATURES = 2000;

/**
 * The brief map: each analysis' key layers (each with its legend entry) and the pilot / take-off
 * position. Areas first, then lines, then points.
 */
export function briefMapLayers(analyses: readonly AnalysisInfo[], pilot: readonly number[] | null): GeometryLayer[] {
  const ordered: { order: number; layer: GeometryLayer }[] = [];
  for (const analysis of analyses) {
    if (analysis.status !== "COMPLETED" || !analysis.result) continue;
    const layers = analysis.result.layers;
    const batch = isBatchResult(analysis.result) ? analysis.result : null;
    const styles = batch ? batchLayerStyle(batch) : (RESULT_LAYER_STYLE[analysis.kind] ?? {});
    for (const key of batch ? ["features"] : (BRIEF_LAYERS[analysis.kind] ?? [])) {
      const fc = layers[key];
      if (!fc || !Array.isArray(fc.features) || fc.features.length === 0) continue;
      const style = styles[key];
      const { order, ...rest } = style ?? { label: humanizeLayer(key), color: "var(--text-muted)", order: ORDER.line };
      ordered.push({
        order,
        layer: { ...rest, id: `${analysis.id}-${key}`, features: fc.features.slice(0, MAX_BRIEF_LAYER_FEATURES) },
      });
    }
  }
  if (pilot && pilot.length >= 2 && Number.isFinite(pilot[0]) && Number.isFinite(pilot[1])) {
    ordered.push({
      order: ORDER.point + 1,
      layer: {
        id: "operation-pilot",
        label: tr("report.mapLayers.pilotPosition"),
        color: "var(--text)",
        features: [{ type: "Feature", geometry: { type: "Point", coordinates: [pilot[0] as number, pilot[1] as number] }, properties: {} }],
        labelFeature: () => tr("report.mapLayers.pilot"),
      },
    });
  }
  ordered.sort((a, b) => a.order - b.order);
  return ordered.map((o) => o.layer);
}
