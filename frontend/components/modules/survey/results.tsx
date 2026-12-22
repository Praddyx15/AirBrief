"use client";

/**
 * Survey results: effort evidence for a mapping survey (GSD and its range over the terrain
 * relief, worst-case overlap at the highest ground, photos, time, batteries, transit, GCPs and
 * storage) or for a spraying job (spray mix, tank loads, sorties, work rates, in local area
 * units). The lines and blocks are a visual aid: nothing here is a flight plan.
 */

import * as React from "react";
import { Grid3x3 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useLocalAreaUnit } from "@/lib/area-units";
import {
  LOCAL_AREA_UNITS,
  LOCAL_AREA_UNIT_LABEL,
  areaParts,
  formatArea,
  formatDuration,
  formatHeight,
  formatLength,
  formatLocalArea,
  formatNumber,
  formatSpeed,
  heightParts,
  lengthParts,
  localAreaParts,
  localAreaSize,
  localizeUnits,
  type LocalAreaUnit,
} from "@/lib/format";
import { CAMERA_KIND_LABEL, HEIGHT_REFERENCE_SUFFIX } from "@/lib/labels";
import { tr } from "@/lib/messages";
import type { ModuleResultsProps } from "@/lib/modules";
import { useUi, useUnits, type Units } from "@/lib/store";
import { analysisResult, type AnalysisInfo, type Geometry, type Issue, type SurveyBlock, type SurveyResult } from "@/lib/types";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { KpiGrid, KpiTile } from "@/components/ui/kpi-tile";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { DemCaveat, IssueList, ModuleSection, useFocusMap } from "../shared";
import { paramNumber } from "../analysis-form";
import { HeightsNotAssessedBanner, heightRangeParts } from "../height-profile";
import { DEFAULTS, ESTIMATE_NOTE, SPRAY_NOTE, blockColor } from "./model";

const fmtGsd = (cm: number | null | undefined) => formatNumber(cm, { maximumFractionDigits: 2 });

/** The planned GSD and its range over the relief differ by more than display rounding. */
function hasGsdRange(r: SurveyResult): boolean {
  return r.gsd_min_cm != null && r.gsd_max_cm != null && Math.abs(r.gsd_max_cm - r.gsd_min_cm) >= 0.005;
}

/**
 * The headline of a survey over relief, e.g. "GSD 2.6–3.4 cm/px (85 m relief); worst side
 * overlap 58 %" (null when the GSD does not vary).
 */
export function gsdRangeSentence(r: SurveyResult, units: Units): string | null {
  if (!hasGsdRange(r)) return null;
  const relief = r.relief_m != null ? tr("survey.results.gsdRelief", { relief: formatHeight(r.relief_m, units) }) : "";
  const worst =
    r.worst_side_overlap_pct != null
      ? tr("survey.results.gsdWorstOverlap", { overlap: formatNumber(r.worst_side_overlap_pct, { maximumFractionDigits: 0 }) })
      : "";
  return tr("survey.results.gsdRange", { min: fmtGsd(r.gsd_min_cm), max: fmtGsd(r.gsd_max_cm), relief, worst });
}

function Warnings({ issues }: { issues: readonly Issue[] }) {
  const t = useTranslations("survey");
  const units = useUnits();
  if (issues.length === 0) return null;
  return (
    <Alert variant={issues.some((i) => i.severity === "critical") ? "danger" : "warn"}>
      <AlertTitle>{t("results.warnings", { count: issues.length })}</AlertTitle>
      <AlertDescription>
        <ul className="list-disc space-y-1 pl-4 text-fg">
          {issues.map((issue, i) => (
            <li key={`${issue.code}-${i}`}>{localizeUnits(issue.message, units)}</li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}

/** The battery blocks (sorties when spraying): click a row to show it on the map. */
function BlocksTable({ result }: { result: SurveyResult }) {
  const t = useTranslations("survey");
  const units = useUnits();
  const focus = useFocusMap();
  const setHighlight = useUi((s) => s.setResultHighlight);
  const spraying = result.mode === "spraying";
  // The clicked block stays highlighted; hovering previews another one and falls back to it.
  const [selectedBlock, setSelectedBlock] = React.useState<string | null>(null);
  const withTransit = result.blocks.some((b) => b.transit_in_m != null);
  const withGsd = !spraying && result.blocks.some((b) => b.gsd_min_cm != null && b.gsd_max_cm != null && Math.abs(b.gsd_max_cm - b.gsd_min_cm) >= 0.005);
  const columns = React.useMemo<DataTableColumn<SurveyBlock>[]>(() => {
    const cols: DataTableColumn<SurveyBlock>[] = [
      {
        id: "block",
        header: spraying ? t("results.sortie") : t("results.battery"),
        rowHeader: true,
        cell: (b) => (
          <span className="flex items-center gap-2">
            <span aria-hidden className="inline-block size-3 rounded-sm" style={{ background: blockColor(b.index) }} />
            {spraying ? t("sortieN", { index: b.index }) : t("batteryN", { index: b.index })}
          </span>
        ),
        sortValue: (b) => b.index,
      },
      { id: "area", header: t("results.area"), numeric: true, cell: (b) => areaParts(b.area_ha * 10_000, units).text, sortValue: (b) => b.area_ha },
      { id: "lines", header: t("results.lineLength"), numeric: true, cell: (b) => formatLength(b.line_km * 1000, units), sortValue: (b) => b.line_km },
      { id: "minutes", header: t("results.flightTime"), numeric: true, cell: (b) => formatDuration(b.minutes * 60), sortValue: (b) => b.minutes },
    ];
    if (spraying) {
      cols.push({ id: "litres", header: t("results.sprayMix"), numeric: true, cell: (b) => `${formatNumber(b.litres, { maximumFractionDigits: 1 })} L`, sortValue: (b) => b.litres ?? null });
    } else {
      cols.push({ id: "photos", header: t("results.photos"), numeric: true, cell: (b) => formatNumber(b.photos), sortValue: (b) => b.photos });
    }
    if (withTransit) {
      cols.push({
        id: "transit",
        header: t("results.transitInOut"),
        numeric: true,
        cell: (b) => `${formatLength(b.transit_in_m ?? null, units)} / ${formatLength(b.transit_out_m ?? null, units)}`,
        sortValue: (b) => (b.transit_in_m ?? 0) + (b.transit_out_m ?? 0),
      });
    }
    if (withGsd) {
      cols.push({
        id: "gsd",
        header: t("results.gsd"),
        numeric: true,
        cell: (b) => `${fmtGsd(b.gsd_min_cm)}–${fmtGsd(b.gsd_max_cm)} cm/px`,
        sortValue: (b) => b.gsd_max_cm ?? null,
      });
      cols.push({
        id: "agl",
        header: t("results.aboveGround"),
        numeric: true,
        cell: (b) => heightRangeParts(b.agl_min_m, b.agl_max_m, units).text,
        sortValue: (b) => b.agl_min_m ?? null,
      });
    }
    return cols;
  }, [t, units, spraying, withTransit, withGsd]);
  const extraBatteries = result.batteries > result.blocks.length;
  return (
    <ModuleSection
      title={spraying ? t("results.sortiesCount", { count: result.blocks.length }) : t("results.batteryBlocksCount", { count: result.blocks.length })}
    >
      <DataTable
        data={result.blocks}
        columns={columns}
        getRowId={(b) => `block-${b.index}`}
        caption={
          spraying
            ? t("results.sortiesCaption")
            : extraBatteries
              ? t("results.blocksExtraCaption")
              : t("results.blocksCaption")
        }
        onRowClick={(b) => {
          setSelectedBlock(`block-${b.index}`);
          setHighlight(`block-${b.index}`);
          focus(b.polygon as unknown as Geometry);
        }}
        onRowHover={(b) => setHighlight(b ? `block-${b.index}` : selectedBlock)}
        selectedRowIds={selectedBlock ? [selectedBlock] : []}
        getRowLabel={(b) => (spraying ? t("results.showSortie", { index: b.index }) : t("results.showBatteryBlock", { index: b.index }))}
        dense
      />
    </ModuleSection>
  );
}

function Footnotes({ result }: { result: SurveyResult }) {
  const t = useTranslations("survey");
  const units = useUnits();
  return (
    <div className="space-y-2">
      {result.heights_note ? <p className="text-xs text-fg-muted">{localizeUnits(result.heights_note, units)}</p> : null}
      {result.relief_m != null ? <DemCaveat dem={result.dem} /> : null}
      {result.gcp ? <p className="text-xs text-fg-muted">{t("results.gcpReference", { reference: result.gcp.reference })}</p> : null}
      {result.method ? (
        <p className="text-xs text-fg-muted">
          {t.rich("results.method", {
            label: (chunks) => <span className="font-medium text-fg">{chunks}</span>,
            method: result.method,
          })}
        </p>
      ) : null}
    </div>
  );
}

function MappingResults({ analysis, result }: { analysis: AnalysisInfo; result: SurveyResult }) {
  const t = useTranslations("survey");
  const units = useUnits();
  const { unit: areaUnit, bighaM2 } = useLocalAreaUnit();
  const camera = result.camera;
  // The limit the run checked (older results only have it in the parameters).
  const heightLimit = result.max_altitude_agl_m ?? paramNumber(analysis.params, "max_altitude_agl_m", null) ?? DEFAULTS.maxAltitude;
  const aboveLimit = result.altitude_agl_m > heightLimit + 1e-6;
  const footprintAcross = lengthParts(result.footprint_across_m, units);
  const footprintAlong = lengthParts(result.footprint_along_m, units);
  // Warnings come first, where they are seen; information notes stay at the end.
  const warnings = result.issues.filter((i) => i.severity !== "info");
  const notes = result.issues.filter((i) => i.severity === "info");
  const extraBatteries = result.batteries > result.blocks.length;
  const reference = result.height_reference ?? "agl";
  const terrainTrue = reference !== "agl";
  const range = hasGsdRange(result);
  const headline = gsdRangeSentence(result, units);
  const worst = result.worst_side_overlap_pct ?? null;
  const reserve = result.battery_reserve_pct ?? 0;
  const transit = result.transit_km != null;
  const corridor = result.coverage === "corridor";

  return (
    <div className="space-y-4">
      <p className="text-sm text-fg-muted">
        {camera ? `${camera.name}${camera.kind && camera.kind !== "rgb" ? ` (${CAMERA_KIND_LABEL[camera.kind].toLowerCase()})` : ""}. ` : ""}
        {ESTIMATE_NOTE}
      </p>
      <HeightsNotAssessedBanner assessed={result.heights_assessed} message={result.issues.find((i) => i.code === "heights_not_assessed")?.message} />
      <Warnings issues={warnings} />
      {headline ? <p className="text-sm font-medium text-fg">{localizeUnits(headline, units)}.</p> : null}
      <KpiGrid label={t("results.estimate")}>
        <KpiTile
          label={t("results.gsdTile")}
          value={range ? `${fmtGsd(result.gsd_min_cm)}–${fmtGsd(result.gsd_max_cm)}` : fmtGsd(result.gsd_cm)}
          unit="cm/px"
          explanation={
            range
              ? t("results.gsdPlanned", { gsd: fmtGsd(result.gsd_cm), height: formatHeight(result.altitude_agl_m, units) })
              : result.gsd_along_cm !== result.gsd_cm
                ? t("results.gsdAlongTrack", { gsd: fmtGsd(result.gsd_along_cm) })
                : t("results.squarePixels")
          }
        />
        <KpiTile
          label={t("results.height")}
          value={heightParts(result.altitude_agl_m, units)}
          tone={aboveLimit ? "warn" : "neutral"}
          toneLabel={aboveLimit ? t("results.aboveLimit", { limit: formatHeight(heightLimit, units) }) : undefined}
          explanation={
            terrainTrue
              ? result.flight_level_amsl_m != null
                ? t("results.aboveTakeoffLevel", {
                    reference: HEIGHT_REFERENCE_SUFFIX[reference],
                    level: formatHeight(result.flight_level_amsl_m, units),
                  })
                : t("results.aboveTakeoff", { reference: HEIGHT_REFERENCE_SUFFIX[reference] })
              : t("results.aboveGround")
          }
        />
        {terrainTrue && result.heights_assessed !== false && result.agl_min_m != null ? (
          <KpiTile
            label={t("results.heightAboveGround")}
            value={heightRangeParts(result.agl_min_m, result.agl_max_m, units)}
            tone={result.agl_min_m <= 0 ? "danger" : "neutral"}
            toneLabel={result.agl_min_m <= 0 ? t("results.groundAboveLevel") : undefined}
            explanation={result.relief_m != null ? t("results.overRelief", { relief: formatHeight(result.relief_m, units) }) : t("results.lowestToHighest")}
          />
        ) : null}
        {terrainTrue && range ? (
          <KpiTile
            label={t("results.worstOverlap")}
            value={worst === null ? t("results.none") : formatNumber(worst, { maximumFractionDigits: 0 })}
            unit={worst === null ? undefined : t("results.sideUnit")}
            tone={worst === null || worst <= 0 ? "danger" : "neutral"}
            toneLabel={worst === null ? t("results.groundReachesLevel") : worst <= 0 ? t("results.gaps") : undefined}
            explanation={t("results.worstOverlapExplanation", {
              front: formatNumber(result.worst_front_overlap_pct, { maximumFractionDigits: 0 }),
              plannedSide: formatNumber(analysisOverlap(analysis, "side_overlap_pct", 70)),
              plannedFront: formatNumber(analysisOverlap(analysis, "front_overlap_pct", 80)),
            })}
          />
        ) : null}
        <KpiTile
          label={t("results.footprint")}
          value={
            <>
              {footprintAcross.value}
              <span className="text-sm font-normal text-fg-muted"> {footprintAcross.unit}</span> × {footprintAlong.value}
              <span className="text-sm font-normal text-fg-muted"> {footprintAlong.unit}</span>
            </>
          }
          explanation={t("results.footprintExplanation")}
        />
        <KpiTile
          label={t("results.lineSpacing")}
          value={lengthParts(result.line_spacing_m, units)}
          explanation={
            corridor
              ? t("results.linesAlongCentreline", { count: result.line_count })
              : t("results.linesAtDirection", { count: result.line_count, direction: formatNumber(result.direction_deg, { maximumFractionDigits: 0 }) })
          }
        />
        <KpiTile
          label={t("results.triggerDistance")}
          value={lengthParts(result.trigger_distance_m, units)}
          explanation={t("results.triggerEvery", { seconds: formatNumber(result.trigger_interval_s, { maximumFractionDigits: 1 }) })}
        />
        <KpiTile
          label={t("results.photos")}
          value={formatNumber(result.photos)}
          explanation={
            result.storage && result.storage.images_per_capture > 1
              ? t("results.imagesPerCapture", { images: formatNumber(result.storage.images), perCapture: result.storage.images_per_capture })
              : undefined
          }
        />
        <KpiTile label={t("results.lineLength")} value={lengthParts(result.line_km * 1000, units)} explanation={t("results.segments", { count: result.segment_count })} />
        <KpiTile
          label={t("results.flightTime")}
          value={formatDuration(result.flight_minutes * 60)}
          explanation={
            result.batteries > 1
              ? t("results.withSwaps", { total: formatDuration(result.total_minutes * 60), count: result.batteries - 1 })
              : transit
                ? t("results.oneBatteryTransit")
                : t("results.oneBattery")
          }
        />
        <KpiTile
          label={t("results.batteries")}
          value={formatNumber(result.batteries)}
          explanation={
            reserve > 0 && result.usable_battery_minutes != null
              ? t("results.reserve", { reserve: formatNumber(reserve), minutes: formatDuration(result.usable_battery_minutes * 60) })
              : extraBatteries
                ? t("results.extraBatteries", { blocks: formatNumber(result.blocks.length) })
                : result.batteries === result.blocks.length
                  ? t("results.onePerBlock")
                  : undefined
          }
        />
        {transit ? (
          <KpiTile
            label={t("results.transit")}
            value={lengthParts((result.transit_km ?? 0) * 1000, units)}
            explanation={t("results.transitInFlight", { duration: formatDuration((result.transit_minutes ?? 0) * 60) })}
          />
        ) : null}
        <KpiTile
          label={t("results.area")}
          value={areaParts(result.area_ha * 10_000, units)}
          explanation={
            // The land-area unit chosen in Settings, when it is not already the unit shown.
            areaUnit === "ha" || (areaUnit === "acre" && units === "imperial")
              ? t("results.perHour", { area: areaParts(result.ha_per_hour * 10_000, units).text })
              : t("results.perHourLocal", {
                  area: areaParts(result.ha_per_hour * 10_000, units).text,
                  local: formatLocalArea(result.area_ha * 10_000, areaUnit, bighaM2),
                })
          }
        />
        {corridor && result.centreline_km != null ? (
          <KpiTile
            label={t("results.corridor")}
            value={lengthParts(result.centreline_km * 1000, units)}
            explanation={t("results.corridorExplanation", { width: formatLength(result.corridor_width_m ?? null, units) })}
          />
        ) : null}
        {result.gcp ? (
          <KpiTile label={t("results.gcp")} value={formatNumber(result.gcp.count)} explanation={t("results.gcpRule", { rule: result.gcp.rule })} />
        ) : null}
        {result.storage ? (
          <KpiTile
            label={t("results.storage")}
            value={formatNumber(result.storage.total_gb, { maximumFractionDigits: 1 })}
            unit="GB"
            explanation={t("results.storageExplanation", {
              images: formatNumber(result.storage.images),
              mb: formatNumber(result.storage.mb_per_image),
              source: result.storage.source,
            })}
          />
        ) : null}
      </KpiGrid>

      <BlocksTable result={result} />
      <IssueList issues={notes} />
      <Footnotes result={result} />
    </div>
  );
}

function analysisOverlap(analysis: AnalysisInfo, key: string, fallback: number): number {
  return paramNumber(analysis.params, key, fallback) ?? fallback;
}

function AreaUnitPicker({ unit, onChange }: { unit: LocalAreaUnit; onChange: (unit: LocalAreaUnit) => void }) {
  const t = useTranslations("survey");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs text-fg-muted" id="survey-area-unit">
        {t("results.areaUnit")}
      </span>
      <ToggleGroup type="single" size="sm" value={unit} onValueChange={(v) => v && onChange(v as LocalAreaUnit)} aria-labelledby="survey-area-unit">
        {LOCAL_AREA_UNITS.map((u) => (
          <ToggleGroupItem key={u} value={u}>
            {LOCAL_AREA_UNIT_LABEL[u]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

function SprayResults({ result }: { result: SurveyResult }) {
  const t = useTranslations("survey");
  const units = useUnits();
  const { unit, bighaM2, setUnit } = useLocalAreaUnit();
  const spray = result.spray;
  if (!spray) return null;
  const warnings = result.issues.filter((i) => i.severity !== "info");
  const notes = result.issues.filter((i) => i.severity === "info");
  const areaM2 = result.area_ha * 10_000;
  const unitM2 = localAreaSize(unit, bighaM2);
  const unitArea = localAreaParts(areaM2, unit, bighaM2);
  // A rate per hectare (L/ha) per local unit: L/ha × (m² per unit) / 10 000 m².
  const perUnit = (perHa: number) => (perHa * unitM2) / 10_000;
  // A work rate in hectares per hour as local units per hour: ha/h × 10 000 m² / (m² per unit).
  const unitsPerHour = (haPerHour: number) => (haPerHour * 10_000) / unitM2;
  const unitSymbol = unitArea.unit || LOCAL_AREA_UNIT_LABEL[unit].toLowerCase();
  const stops = spray.refills;
  const transit = result.transit_km != null;
  return (
    <div className="space-y-4">
      <p className="text-sm text-fg-muted">{SPRAY_NOTE}</p>
      <Warnings issues={warnings} />
      <AreaUnitPicker unit={unit} onChange={setUnit} />
      <KpiGrid label={t("results.sprayEstimate")}>
        <KpiTile
          label={t("results.area")}
          value={unitArea}
          explanation={
            unit === "ha"
              ? formatArea(areaM2, units)
              : unit === "bigha"
                ? t("results.hectaresBigha", {
                    ha: formatNumber(result.area_ha, { maximumFractionDigits: 2 }),
                    bigha: formatNumber(bighaM2, { maximumFractionDigits: 0 }),
                  })
                : t("results.hectares", { ha: formatNumber(result.area_ha, { maximumFractionDigits: 2 }) })
          }
        />
        <KpiTile
          label={t("results.sprayMix")}
          value={formatNumber(spray.litres, { maximumFractionDigits: 1 })}
          unit="L"
          explanation={
            unit === "ha"
              ? t("results.sprayRate", { rate: formatNumber(spray.rate_l_per_ha), swath: formatLength(spray.swath_m, units) })
              : t("results.sprayRateLocal", {
                  rate: formatNumber(spray.rate_l_per_ha),
                  perUnit: formatNumber(perUnit(spray.rate_l_per_ha), { maximumFractionDigits: 2 }),
                  unit: unitSymbol,
                  swath: formatLength(spray.swath_m, units),
                })
          }
        />
        <KpiTile label={t("results.tankLoads")} value={formatNumber(spray.tank_loads)} explanation={t("results.tankSize", { tank: formatNumber(spray.tank_l) })} />
        <KpiTile
          label={t("results.sorties")}
          value={formatNumber(spray.sorties)}
          explanation={stops > 0 ? t("results.stops", { count: stops }) : t("results.oneSortie")}
        />
        <KpiTile
          label={t("results.sprayingRate")}
          value={formatNumber(unitsPerHour(spray.effective_ha_per_hour), { maximumFractionDigits: 2 })}
          unit={`${unitSymbol}/h`}
          explanation={t("results.fieldEfficiency", {
            efficiency: formatNumber(spray.field_efficiency_pct, { maximumFractionDigits: 0 }),
            theoretical: formatNumber(unitsPerHour(spray.theoretical_ha_per_hour), { maximumFractionDigits: 2 }),
            unit: unitSymbol,
          })}
        />
        <KpiTile
          label={t("results.pumpOutput")}
          value={formatNumber(spray.flow_l_per_min, { maximumFractionDigits: 2 })}
          unit="L/min"
          tone={spray.flow_limited ? "warn" : "neutral"}
          toneLabel={spray.flow_limited ? t("results.pumpLimited", { speed: formatSpeed(spray.speed_ms, units, { maximumFractionDigits: 2 }) }) : undefined}
          explanation={t("results.pumpOf", {
            max: formatNumber(spray.max_flow_l_per_min),
            speed: formatSpeed(spray.speed_ms, units, { maximumFractionDigits: 2 }),
          })}
        />
        <KpiTile label={t("results.sprayingTime")} value={formatDuration(spray.spray_minutes * 60)} explanation={t("results.sprayLinesOnly")} />
        <KpiTile
          label={t("results.totalTime")}
          value={formatDuration(result.total_minutes * 60)}
          explanation={t(transit ? "results.flyingTransitStops" : "results.flyingStops", { flying: formatDuration(result.flight_minutes * 60) })}
        />
        <KpiTile
          label={t("results.sprayHeight")}
          value={heightParts(spray.height_m, units, { maximumFractionDigits: 1 })}
          explanation={t("results.aboveCrop")}
        />
        {transit ? (
          <KpiTile
            label={t("results.transit")}
            value={lengthParts((result.transit_km ?? 0) * 1000, units)}
            explanation={t("results.transitLegs", { duration: formatDuration((result.transit_minutes ?? 0) * 60) })}
          />
        ) : null}
      </KpiGrid>
      <p className="text-xs text-fg-muted">
        {t("results.localAreas", {
          acre: formatLocalArea(areaM2, "acre", bighaM2),
          guntha: formatLocalArea(areaM2, "guntha", bighaM2),
          bigha: formatLocalArea(areaM2, "bigha", bighaM2),
          bighaM2: formatNumber(bighaM2, { maximumFractionDigits: 0 }),
        })}
      </p>
      <BlocksTable result={result} />
      <IssueList issues={notes} />
      <Footnotes result={result} />
    </div>
  );
}

export function SurveyResults({ analysis }: ModuleResultsProps) {
  const t = useTranslations("survey");
  const setHighlight = useUi((s) => s.setResultHighlight);
  const analysisId = analysis?.id ?? null;
  React.useEffect(() => {
    // A different survey: forget the block picked in the previous one.
    setHighlight(null);
  }, [analysisId, setHighlight]);
  const result = analysisResult(analysis, "survey");
  if (!analysis) return null;
  if (!result) {
    return analysis.status === "COMPLETED" ? (
      <EmptyState compact icon={<Grid3x3 />} title={t("results.noResult")} description={t("results.noResultDescription")} />
    ) : null;
  }
  // Keyed by analysis: a different survey starts with no block selected.
  return result.mode === "spraying" ? (
    <SprayResults key={analysis.id} result={result} />
  ) : (
    <MappingResults key={analysis.id} analysis={analysis} result={result} />
  );
}
