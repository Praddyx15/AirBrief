"use client";

/**
 * Survey module: effort estimate for a photogrammetry survey (GSD and its range over relief,
 * footprint, line spacing, photos, flight time, battery-sized work blocks, transit legs, GCPs and
 * storage) or a spraying job (spray mix, tank loads, sorties, work rates), over an area or along a
 * corridor centreline. It is an estimate only: no flight plan or waypoints are generated (mission
 * planning belongs to UAOP), and the lines are a visual aid.
 */

import type { PickingInfo } from "@deck.gl/core";
import { categorical } from "@/lib/colors";
import { formatDuration } from "@/lib/format";
import { tr } from "@/lib/messages";
import {
  MODULE_META,
  type LegendSpec,
  type ModuleDefinition,
  type ModuleLayerContext,
  type ModuleLayerOutput,
} from "@/lib/modules";
import type { AnalysisInfo, FeatureCollection, Geometry, SurveyResult, TakeoffPoint } from "@/lib/types";
import { boundsCenter, derived, geoJsonLayer, geometryBounds, mapPalette, textLabelLayer } from "@/components/map/layers/common";
import { withBatch } from "../batch";
import { resultLayer } from "../shared";
import { ESTIMATE_NOTE, SPRAY_NOTE, blockColor } from "./model";
import { SurveyPanel } from "./panel";
import { SurveyResults } from "./results";

const LAYERS = [
  { id: "survey:input", label: tr("survey.layers.input"), resultLayer: "input" },
  { id: "survey:blocks", label: tr("survey.layers.blocks"), resultLayer: "blocks" },
  { id: "survey:lines", label: tr("survey.layers.lines"), resultLayer: "lines" },
  { id: "survey:takeoff", label: tr("survey.layers.takeoff"), resultLayer: "takeoff" },
] as const;

type AnyFc = FeatureCollection<Geometry | null, Record<string, unknown>>;

function buildSurveyLayers(analysis: AnalysisInfo, ctx: ModuleLayerContext): ModuleLayerOutput {
  const result = analysis.result as SurveyResult | null;
  if (!result) return { layers: [], legends: [] };
  const palette = mapPalette();
  const highlight = ctx.resultHighlight;
  const spraying = result.mode === "spraying";
  const blockName = (index: number) => (spraying ? tr("survey.sortieN", { index }) : tr("survey.batteryN", { index }));
  // `label` names the block as the table does ("Sortie 3" when spraying), for the map tooltip.
  type BlockFeature = { type: "Feature"; geometry: Geometry; properties: { index: number; label: string } };
  const blockFeatures = derived(result.blocks, "survey:block-features", (): BlockFeature[] =>
    result.blocks.map((b) => ({
      type: "Feature",
      geometry: b.polygon as unknown as Geometry,
      properties: {
        index: b.index,
        label: spraying ? tr("survey.sortieN", { index: b.index }) : tr("survey.map.batteryBlockN", { index: b.index }),
      },
    })),
  );
  const labelData = derived(result.blocks, "survey:block-labels", () =>
    result.blocks
      .map((b) => {
        const bounds = geometryBounds(b.polygon as unknown as Geometry);
        return bounds ? { index: b.index, position: boundsCenter(bounds) } : null;
      })
      .filter((d): d is { index: number; position: [number, number] } => d !== null),
  );

  const layers = [
    geoJsonLayer({
      id: "survey:input",
      data: result.layers.input as AnyFc | undefined,
      fillColor: [palette.accent[0], palette.accent[1], palette.accent[2], 20],
      lineColor: palette.accent,
      lineWidth: 2,
      pickable: false,
      updateTriggers: [ctx.theme],
    }),
    geoJsonLayer<{ index: number }>({
      id: "survey:blocks",
      data: blockFeatures,
      fillColor: (p) => categorical(p.index - 1, highlight === `block-${p.index}` ? 120 : 60),
      lineColor: (p) => categorical(p.index - 1, 255),
      lineWidth: (p) => (highlight === `block-${p.index}` ? 3 : 1.5),
      updateTriggers: [highlight],
    }),
    textLabelLayer<{ index: number; position: [number, number] }>({
      id: "survey:blocks/labels",
      data: labelData,
      getPosition: (d) => d.position,
      getText: (d) => blockName(d.index),
      size: 11,
      updateTriggers: [ctx.theme],
    }),
    geoJsonLayer({
      id: "survey:lines",
      data: result.layers.lines as AnyFc | undefined,
      filled: false,
      lineColor: [palette.text[0], palette.text[1], palette.text[2], 140],
      lineWidth: 1,
      pickable: false,
      updateTriggers: [ctx.theme],
    }),
  ];
  const legends: LegendSpec[] = [
    {
      id: "survey:blocks",
      title: spraying ? tr("survey.map.sorties") : tr("survey.map.batteryBlocks"),
      kind: "categorical",
      layerId: "survey:blocks",
      items: result.blocks.slice(0, 8).map((b) => ({
        label: blockName(b.index),
        color: blockColor(b.index),
        detail: formatDuration(b.minutes * 60),
      })),
      note:
        result.blocks.length > 8
          ? tr("survey.map.moreInTable", { count: result.blocks.length - 8, note: spraying ? SPRAY_NOTE : ESTIMATE_NOTE })
          : spraying
            ? SPRAY_NOTE
            : ESTIMATE_NOTE,
    },
  ];

  const takeoff = resultLayer(result.layers, "takeoff");
  if (takeoff.features.length > 0 && result.takeoff) {
    const t = result.takeoff;
    layers.push(
      geoJsonLayer({
        id: "survey:takeoff",
        data: takeoff as AnyFc,
        fillColor: palette.accent,
        lineColor: palette.text,
        lineWidth: 2,
        pointRadius: 7,
        updateTriggers: [ctx.theme],
      }),
      textLabelLayer<TakeoffPoint>({
        id: "survey:takeoff/label",
        data: derived(t, "survey:takeoff-label", () => [t]),
        getPosition: (d) => [d.lon, d.lat],
        getText: () => tr("survey.map.takeoff"),
        pixelOffset: [0, -18],
        size: 11,
        updateTriggers: [ctx.theme],
      }),
    );
    legends.push({
      id: "survey:takeoff",
      title: tr("survey.map.takeoff"),
      kind: "categorical",
      layerId: "survey:takeoff",
      items: [
        {
          label: result.transit_km != null ? tr("survey.map.takeoffTransit") : tr("survey.map.takeoff"),
          color: "var(--accent)",
          shape: "point",
        },
      ],
    });
  }
  return { layers, legends };
}

function describeSurveyPick(info: PickingInfo): string | null {
  const id = info.layer?.id ?? "";
  if (id.startsWith("survey:takeoff")) return tr("survey.map.takeoff");
  if (!id.startsWith("survey:blocks") || !info.object) return null;
  const props = (info.object as { properties?: { index?: number; label?: string } }).properties;
  if (typeof props?.label === "string") return props.label;
  return typeof props?.index === "number" ? tr("survey.map.batteryBlockN", { index: props.index }) : null;
}

export const definition: ModuleDefinition = withBatch({
  ...MODULE_META.survey,
  Panel: SurveyPanel,
  Results: SurveyResults,
  layers: LAYERS,
  buildLayers: buildSurveyLayers,
  describePick: describeSurveyPick,
});

export default definition;
