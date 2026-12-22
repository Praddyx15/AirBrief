"use client";

/**
 * Generic, print-friendly summary of any analysis: verdict, key numbers per kind (KPI tiles),
 * the main finding tables, notes and the disclaimer. Used by `/w/report`.
 *
 * Names, KPI labels and wording follow the workspace results drawer for the same analysis
 * (components/modules/<module>/index.tsx), so a printed report reads like the screen it came
 * from. The analysis name comes from `analysisKindLabel`, the one used by toasts and History.
 */

import { AlertTriangle, Info, OctagonAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { KpiGrid, KpiTile, type KpiTone } from "@/components/ui/kpi-tile";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { analysisKindLabel } from "@/components/workspace/analysis-runner";
import { auditLimits, describeLimit, describeOtherChecks, describeWithinLimit } from "@/components/modules/flight-audit/limits";
import { TRACK_FORMAT_LABEL } from "@/components/modules/flight-audit/tracks";
import { VERDICT_LABEL, ZONE_LABEL, toneForSeverity } from "@/lib/colors";
import { GRB_RULE_LABEL, LAND_COVER_LABEL } from "@/lib/labels";
import { DAYLIGHT_PROFILE_LABEL, DAYLIGHT_SEGMENT_LABEL, DAYLIGHT_STATUS_LABEL, EMI_KIND_LABEL } from "@/lib/labels";
import { localWithDay } from "@/components/modules/environment/time";
import {
  EMPTY,
  areaParts,
  formatArea,
  formatBearing,
  formatClock,
  formatCoord,
  formatDate,
  formatDuration,
  formatHeight,
  formatLength,
  formatNumber,
  formatSpeed,
  heightParts,
  lengthParts,
  localizeUnits,
  speedParts,
  type FormattedValue,
} from "@/lib/format";
import { tr } from "@/lib/messages";
import type { Units } from "@/lib/store";
import { BATCH_COLUMNS, isBatchResult } from "@/lib/batch";
import type { BatchItem, BatchResult } from "@/lib/types";
import {
  isAnalysisOfKind,
  type AuditSegment,
  type DemInfo,
  type EmiItem,
  type HeightReference,
  type HeightSegment,
  type Issue,
  type ObstacleHit,
  type ShowResult,
  type SunEvent,
  type TakeoffPoint,
  type Verdict,
  type ZoneHit,
  type AnalysisInfo,
} from "@/lib/types";
import { cn } from "@/lib/utils";

export interface ReportKpi {
  label: string;
  value: string | FormattedValue;
  explanation?: string;
  tone?: KpiTone;
  toneLabel?: string;
}

export interface ReportTable {
  caption: string;
  columns: { header: string; numeric?: boolean }[];
  rows: string[][];
  /** total rows before truncation */
  total: number;
}

export interface AnalysisSummaryData {
  title: string;
  verdict: Verdict | null;
  summary: string | null;
  /** prominent caveats ("Airspace not assessed: …", "Heights not assessed: …"), shown above the numbers */
  banners?: string[];
  kpis: ReportKpi[];
  tables: ReportTable[];
  issues: Issue[];
  disclaimer: string | null;
  /** a line under the key numbers (height reference, origin, method) */
  note?: string | null;
}

const MAX_ROWS = 25;

/** Same note as the survey results in the workspace. */
const SURVEY_ESTIMATE_NOTE = tr("report.summary.survey.estimateNote");

function table(caption: string, columns: ReportTable["columns"], rows: string[][]): ReportTable {
  return { caption, columns, rows: rows.slice(0, MAX_ROWS), total: rows.length };
}

function plain(value: string, unit = ""): FormattedValue {
  return { value, unit, text: unit ? `${value} ${unit}` : value };
}

function num(value: number | null | undefined, unit = "", decimals?: number): FormattedValue {
  return plain(formatNumber(value, decimals === undefined ? {} : { decimals }), value == null ? "" : unit);
}

function distanceKm(km: number | null | undefined, units: Units): string {
  return formatLength(km === null || km === undefined || !Number.isFinite(km) ? null : km * 1000, units);
}

/** Survey height, flagged when above the limit the run checked (120 m when the result predates it). */
function surveyHeightKpi(altitudeM: number, limit: unknown, units: Units): ReportKpi {
  const limitM = typeof limit === "number" && Number.isFinite(limit) ? limit : 120;
  const above = altitudeM > limitM + 1e-6;
  return {
    label: tr("report.summary.kpi.height"),
    value: heightParts(altitudeM, units),
    explanation: tr("report.summary.common.aboveGround"),
    tone: above ? "warn" : "neutral",
    toneLabel: above ? tr("report.summary.common.aboveLimit", { limit: formatHeight(limitM, units) }) : undefined,
  };
}

function zoneRows(zones: readonly ZoneHit[], units: Units): string[][] {
  return zones.map((z) => [
    z.name + (z.ident ? ` (${z.ident})` : ""),
    ZONE_LABEL[z.zone] + (z.ring ? ` · ${z.ring}` : ""),
    z.ceiling_agl_m === null ? EMPTY : formatHeight(z.ceiling_agl_m, units),
    z.permission_required ? tr("report.summary.common.required") : tr("report.summary.common.no"),
    z.distance_km === null ? EMPTY : formatLength(z.distance_km * 1000, units),
  ]);
}

const ZONE_COLUMNS: ReportTable["columns"] = [
  { header: tr("report.summary.col.name") },
  { header: tr("report.summary.col.zone") },
  { header: tr("report.summary.col.ceilingAgl"), numeric: true },
  { header: tr("report.summary.col.permission") },
  { header: tr("report.summary.col.distance"), numeric: true },
];

function issueMessage(issues: readonly Issue[], code: string): string | null {
  return issues.find((i) => i.code === code)?.message ?? null;
}

/** An obstacle's name, marked when its height was assumed (no mapped height). */
function obstacleName(o: ObstacleHit): string {
  const name = o.name ?? o.id;
  return o.height_assumed ? tr("report.summary.common.assumedHeight", { name }) : name;
}

const OBSTACLE_COLUMNS: ReportTable["columns"] = [
  { header: tr("report.summary.col.obstacle") },
  { header: tr("report.summary.col.kind") },
  { header: tr("report.summary.col.height"), numeric: true },
  { header: tr("report.summary.col.clearance"), numeric: true },
  { header: tr("report.summary.col.distance"), numeric: true },
  { header: tr("report.summary.col.check") },
];

/** Every obstacle, conflicts first then nearest first, as in the workspace tables. */
function obstacleRows(obstacles: readonly ObstacleHit[], units: Units): string[][] {
  return [...obstacles]
    .sort((a, b) => Number(b.conflict) - Number(a.conflict) || a.distance_m - b.distance_m)
    .map((o) => [
      obstacleName(o),
      // "communication_tower" → "Communication tower" (never the raw enum on paper)
      o.kind ? o.kind.charAt(0).toUpperCase() + o.kind.slice(1).replace(/_/g, " ") : EMPTY,
      formatHeight(o.height_m, units),
      o.clearance_m === null ? EMPTY : formatHeight(o.clearance_m, units),
      formatLength(o.distance_m, units),
      o.conflict ? tr("report.summary.common.conflict") : tr("report.summary.common.clear"),
    ]);
}

/** How a planned height is read (airbrief_core/analyses/heights.py). */
const HEIGHT_REFERENCE_TEXT: Readonly<Record<HeightReference, string>> = {
  agl: tr("report.summary.heightReference.agl"),
  takeoff: tr("report.summary.heightReference.takeoff"),
  amsl: tr("report.summary.heightReference.amsl"),
  ellipsoid: tr("report.summary.heightReference.ellipsoid"),
};

/** How a flown track's heights were read (same text as the flight-audit results). */
const ALTITUDE_REFERENCE_TEXT: Readonly<Record<string, string>> = {
  terrain_calibrated: tr("report.summary.altitudeReference.terrainCalibrated"),
  terrain_raw: tr("report.summary.altitudeReference.terrainRaw"),
  takeoff_relative: tr("report.summary.altitudeReference.takeoffRelative"),
  recorded_agl: tr("report.summary.altitudeReference.recordedAgl"),
};

const TAKEOFF_SOURCE_TEXT: Readonly<Record<string, string>> = {
  given: tr("report.summary.takeoffSource.given"),
  first_vertex: tr("report.summary.takeoffSource.firstVertex"),
  centroid: tr("report.summary.takeoffSource.centroid"),
  point: tr("report.summary.takeoffSource.point"),
  origin: tr("report.summary.takeoffSource.origin"),
};

/** Terrain-true height fields shared by airspace, survey and the eVTOL corridor (all optional). */
interface HeightFields {
  takeoff?: TakeoffPoint | null;
  flight_level_amsl_m?: number | null;
  agl_min_m?: number | null;
  agl_max_m?: number | null;
  min_agl_m?: number | null;
  ceiling_agl_m?: number | null;
  below_min_agl?: HeightSegment[];
  above_ceiling?: HeightSegment[];
  heights_assessed?: boolean;
  dem?: DemInfo | null;
}

const SEGMENT_COLUMNS: ReportTable["columns"] = [
  { header: tr("report.summary.col.from"), numeric: true },
  { header: tr("report.summary.col.to"), numeric: true },
  { header: tr("report.summary.col.length"), numeric: true },
  { header: tr("report.summary.col.heightAboveGround"), numeric: true },
];

/**
 * Key numbers and tables of the height reference: the reference itself, the take-off ground,
 * the flight level, the height above ground along the route and the stretches below the minimum
 * or above the ceiling (with a "Heights not assessed" banner when no DEM covered a take-off or
 * AMSL plan). Results stored before heights were reported give nothing.
 */
function heightDetails(
  r: HeightFields,
  reference: HeightReference,
  issues: readonly Issue[],
  units: Units,
): { kpis: ReportKpi[]; tables: ReportTable[]; banners: string[] } {
  const kpis: ReportKpi[] = [];
  const tables: ReportTable[] = [];
  const banners: string[] = [];
  if (r.heights_assessed === false) {
    banners.push(
      tr("report.summary.common.heightsNotAssessed", {
        reason: issueMessage(issues, "heights_not_assessed") ?? tr("report.summary.heights.noDem"),
      }),
    );
  }
  if (reference !== "agl") kpis.push({ label: tr("report.summary.heights.reference"), value: plain(HEIGHT_REFERENCE_TEXT[reference]) });
  if (r.takeoff && r.takeoff.elevation_m !== null) {
    kpis.push({
      label: tr("report.summary.heights.takeoffGround"),
      value: heightParts(r.takeoff.elevation_m, units),
      explanation: tr("report.summary.heights.takeoffGroundAt", {
        coord: formatCoord(r.takeoff.lon, r.takeoff.lat),
        source: TAKEOFF_SOURCE_TEXT[r.takeoff.source] ?? r.takeoff.source,
      }),
    });
  }
  if (typeof r.flight_level_amsl_m === "number") {
    kpis.push({ label: tr("report.summary.heights.flightLevel"), value: heightParts(r.flight_level_amsl_m, units) });
  }
  if (reference === "ellipsoid" && typeof r.takeoff?.geoid_height_m === "number") {
    kpis.push({
      label: tr("report.summary.heights.geoidHeight"),
      value: heightParts(r.takeoff.geoid_height_m, units),
      explanation: tr("report.summary.heights.geoidHeightNote"),
    });
  }
  const aglMin = r.agl_min_m;
  const aglMax = r.agl_max_m;
  if (typeof aglMin === "number" && typeof aglMax === "number" && (reference !== "agl" || Math.abs(aglMax - aglMin) > 0.5)) {
    kpis.push({
      label: tr("report.summary.kpi.heightAboveGround"),
      value: plain(`${formatNumber(aglMin, { maximumFractionDigits: 0 })}–${formatHeight(aglMax, units)}`),
      explanation: tr("report.summary.heights.aglRange"),
    });
  }
  const runs: [keyof HeightFields & ("below_min_agl" | "above_ceiling"), string, string, number | null | undefined][] = [
    ["below_min_agl", tr("report.summary.heights.belowMin"), tr("report.summary.heights.belowMinCaption"), r.min_agl_m],
    ["above_ceiling", tr("report.summary.heights.aboveCeiling"), tr("report.summary.heights.aboveCeiling"), r.ceiling_agl_m],
  ];
  for (const [key, label, caption, fallbackLimit] of runs) {
    const segments = r[key];
    if (!segments || (reference === "agl" && segments.length === 0)) continue;
    const total = segments.reduce((sum, s) => sum + s.length_m, 0);
    const limit = segments[0]?.limit_m ?? fallbackLimit ?? null;
    kpis.push({
      label,
      value: plain(tr("report.summary.heights.stretches", { count: segments.length })),
      tone: segments.length > 0 ? "warn" : "ok",
      toneLabel: segments.length > 0 ? tr("report.summary.common.found") : tr("report.summary.common.none"),
      explanation:
        segments.length > 0
          ? limit !== null
            ? tr("report.summary.heights.inTotalLimit", { length: formatLength(total, units), limit: formatHeight(limit, units) })
            : tr("report.summary.heights.inTotal", { length: formatLength(total, units) })
          : limit !== null
            ? tr("report.summary.common.limit", { limit: formatHeight(limit, units) })
            : undefined,
    });
    if (segments.length > 0) {
      tables.push(
        table(
          caption,
          SEGMENT_COLUMNS,
          segments.map((s) => [
            formatLength(s.start_m, units, { maximumFractionDigits: 1 }),
            formatLength(s.end_m, units, { maximumFractionDigits: 1 }),
            formatLength(s.length_m, units),
            formatHeight(s.peak_agl_m, units),
          ]),
        ),
      );
    }
  }
  if (r.dem) kpis.push({ label: tr("report.summary.heights.terrainModel"), value: plain(r.dem.title), explanation: r.dem.caveat });
  return { kpis, tables, banners };
}

/** Training-area exits or runs beyond the distance from take-off (flight audit). */
function auditSegmentRows(segments: readonly AuditSegment[], units: Units): string[][] {
  return segments.map((s) => [
    formatLength(s.start_distance_m, units, { maximumFractionDigits: 1 }),
    formatLength(s.end_distance_m, units, { maximumFractionDigits: 1 }),
    formatLength(s.length_m, units),
    s.duration_s === null ? EMPTY : formatDuration(s.duration_s),
    formatLength(s.peak_m, units),
  ]);
}

function auditSegmentColumns(peak: string): ReportTable["columns"] {
  return [
    { header: tr("report.summary.col.from"), numeric: true },
    { header: tr("report.summary.col.to"), numeric: true },
    { header: tr("report.summary.col.lengthFlown"), numeric: true },
    { header: tr("report.summary.col.duration"), numeric: true },
    { header: peak, numeric: true },
  ];
}

/** Show checks (same names as the drone-show results). */
const SHOW_VIOLATION_LABEL: Readonly<Record<string, string>> = {
  speed_h: tr("report.summary.show.violation.speedH"),
  climb: tr("report.summary.show.violation.climb"),
  descent: tr("report.summary.show.violation.descent"),
  acceleration: tr("report.summary.show.violation.acceleration"),
  geofence: tr("report.summary.show.violation.geofence"),
  audience: tr("report.summary.show.violation.audience"),
  ceiling: tr("report.summary.show.violation.ceiling"),
  endurance: tr("report.summary.show.violation.endurance"),
  low_altitude_motion: tr("report.summary.show.violation.lowAltitudeMotion"),
};

const AUDIENCE_RULE_LABEL: Readonly<Record<string, string>> = {
  fixed: tr("report.summary.show.audienceRule.fixed"),
  one_to_one: tr("report.summary.show.audienceRule.oneToOne"),
  ballistic: tr("report.summary.show.audienceRule.ballistic"),
};

/** The origin and height reference a show check used (as under the show results). */
function describeShowOrigin(r: ShowResult, units: Units): string {
  const [lon, lat, ground] = r.frames.origin;
  const heights =
    r.altitude_reference === "absolute"
      ? tr("report.summary.show.absoluteHeights", { ground: formatHeight(ground ?? 0, units) })
      : tr("report.summary.show.relativeHeights");
  return tr("report.summary.show.origin", { coord: formatCoord(lon, lat), source: r.origin_source ?? "", heights });
}

/** Site checks of a show: the box (given or derived), the audience rule, pads and endurance. */
function showSiteKpis(r: ShowResult, endurance: unknown, units: Units): ReportKpi[] {
  const kpis: ReportKpi[] = [];
  if (typeof r.max_altitude_m === "number") {
    kpis.push({
      label: tr("report.summary.show.maxHeight"),
      value: heightParts(r.max_altitude_m, units, { maximumFractionDigits: 1 }),
      explanation: tr("report.summary.show.aboveOrigin"),
    });
  }
  const site = r.site;
  kpis.push({
    label: tr("report.summary.show.showBox"),
    value:
      site.show_box_area_m2 === null || site.show_box_area_m2 === undefined
        ? plain(tr("report.summary.show.notDefined"))
        : areaParts(site.show_box_area_m2, units),
    explanation:
      site.show_box_source === "derived"
        ? tr("report.summary.show.boxDerived", { margin: formatLength(site.show_box_margin_m ?? 0, units) })
        : site.show_box_source === "given"
          ? tr("report.summary.show.boxGiven")
          : undefined,
  });
  if (site.audience_buffer) {
    const b = site.audience_buffer;
    kpis.push({
      label: tr("report.summary.show.audienceDistance"),
      value: lengthParts(b.distance_m, units, { maximumFractionDigits: 1 }),
      explanation: `${AUDIENCE_RULE_LABEL[b.rule] ?? b.rule}: ${localizeUnits(b.formula, units)}`,
    });
  }
  if (site.audience_area_m2 !== null && site.audience_area_m2 !== undefined) {
    kpis.push({
      label: tr("report.summary.show.boxToAudience"),
      value: lengthParts(site.box_audience_distance_m ?? null, units),
      tone: site.box_overlaps_audience_buffer ? "danger" : "ok",
      toneLabel: site.box_overlaps_audience_buffer ? tr("report.summary.show.overlapsBox") : tr("report.summary.show.clearOfBox"),
    });
  }
  if (r.pads) {
    const p = r.pads;
    const spacings = [p.takeoff_min_spacing_m, p.landing_min_spacing_m].filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    kpis.push({
      label: tr("report.summary.show.padSpacing"),
      value: lengthParts(spacings.length > 0 ? Math.min(...spacings) : null, units, { maximumFractionDigits: 2 }),
      tone: p.conflicts.length > 0 ? "danger" : "ok",
      toneLabel:
        p.conflicts.length > 0
          ? tr("report.summary.common.below", { limit: formatLength(p.limit_m, units) })
          : tr("report.summary.common.clear"),
      explanation: tr("report.summary.show.pads", { takeoff: formatNumber(p.takeoff_pads), landing: formatNumber(p.landing_pads) }),
    });
  }
  if (typeof endurance === "number" && Number.isFinite(endurance)) {
    const longest = r.drones.reduce((m, d) => Math.max(m, d.airborne_s), 0);
    const over = r.violations.filter((v) => v.kind === "endurance").length;
    kpis.push({
      label: tr("report.summary.show.endurance"),
      value: plain(formatDuration(longest)),
      tone: over > 0 ? "danger" : "ok",
      toneLabel: over > 0 ? tr("report.summary.show.dronesOver", { count: over }) : tr("report.summary.common.within"),
      explanation: tr("report.summary.show.enduranceNote", { endurance: formatDuration(endurance) }),
    });
  }
  return kpis;
}

function batchSummary(info: AnalysisInfo, r: BatchResult, units: Units): AnalysisSummaryData {
  const columns = BATCH_COLUMNS[info.kind] ?? [];
  const context = { units, area: (m2: number | null) => areaParts(m2, units).text };
  const labels = new Map(r.counts.map((c) => [c.verdict, c.label]));
  const rank = (i: BatchItem) => (i.status === "ok" ? (r.counts.findIndex((c) => c.verdict === i.verdict) + 1 || 50) : 100);
  const rows = [...r.items]
    .sort((a, b) => rank(a) - rank(b))
    .map((i) => [
      i.name && i.name !== i.key ? `${i.key} (${i.name})` : i.key,
      i.status === "ok"
        ? (labels.get(i.verdict ?? "") ?? EMPTY)
        : tr("report.summary.batch.notAssessedReason", { reason: i.error ?? tr("report.summary.batch.noReason") }),
      ...columns.map((col) => (i.status === "ok" ? col.text(i, context) : EMPTY)),
    ]);
  const missing = r.errors + r.skipped;
  return {
    title: tr("report.summary.batch.title", { kind: analysisKindLabel(info.kind) }),
    verdict: null,
    summary: r.summary,
    banners:
      missing > 0 ? [tr("report.summary.batch.missing", { count: missing, total: formatNumber(r.feature_count) })] : [],
    kpis: [
      {
        label: tr("report.summary.batch.features"),
        value: plain(formatNumber(r.feature_count)),
        explanation: tr("report.summary.batch.featuresNote"),
      },
      ...r.counts.map<ReportKpi>((c) => ({
        label: c.label,
        value: plain(formatNumber(c.count)),
        explanation: tr("report.summary.batch.countNote"),
      })),
      ...(missing > 0
        ? [
            {
              label: tr("report.summary.batch.notAssessed"),
              value: plain(formatNumber(missing)),
              tone: "warn" as const,
              toneLabel: tr("report.summary.batch.seeRows"),
            },
          ]
        : []),
    ],
    tables: [
      table(
        tr("report.summary.batch.table"),
        [
          { header: tr("report.summary.col.feature") },
          { header: tr("report.summary.col.result") },
          ...columns.map((c) => ({ header: c.header, numeric: c.numeric })),
        ],
        rows,
      ),
    ],
    issues: r.issues,
    disclaimer: r.disclaimer,
    note: r.method,
  };
}

/** Key numbers and tables for an analysis; null when it has no result yet. */
export function summarizeAnalysis(info: AnalysisInfo, units: Units): AnalysisSummaryData | null {
  const base = { title: analysisKindLabel(info.kind), summary: null as string | null };
  if (info.status === "COMPLETED" && isBatchResult(info.result)) return batchSummary(info, info.result, units);

  if (isAnalysisOfKind(info, "survey") && info.result) {
    const r = info.result;
    const spraying = r.mode === "spraying";
    const reference = r.height_reference ?? "agl";
    // A range only when the terrain makes one (as the survey panel), never "2.74–2.74".
    const hasRange =
      typeof r.gsd_min_cm === "number" && typeof r.gsd_max_cm === "number" && Math.abs(r.gsd_max_cm - r.gsd_min_cm) >= 0.005;
    const gsd = hasRange
      ? plain(`${formatNumber(r.gsd_min_cm, { maximumFractionDigits: 2 })}–${formatNumber(r.gsd_max_cm, { maximumFractionDigits: 2 })}`, "cm/px")
      : num(r.gsd_cm, "cm/px", 2);
    const heights = heightDetails(r, reference, r.issues, units);
    const kpis: ReportKpi[] = [];
    if (!spraying) {
      kpis.push({
        label: tr("report.summary.survey.gsd"),
        value: gsd,
        explanation: hasRange
          ? r.heights_note ?? tr("report.summary.survey.overRelief")
          : r.gsd_along_cm !== r.gsd_cm
            ? tr("report.summary.survey.alongTrack", { gsd: formatNumber(r.gsd_along_cm, { maximumFractionDigits: 2 }) })
            : tr("report.summary.survey.squarePixels"),
      });
    }
    const heightKpi = surveyHeightKpi(r.altitude_agl_m, r.max_altitude_agl_m ?? info.params.max_altitude_agl_m, units);
    kpis.push({ ...heightKpi, explanation: HEIGHT_REFERENCE_TEXT[reference] });
    if (r.coverage === "corridor") {
      kpis.push({
        label: tr("report.summary.survey.corridor"),
        value: lengthParts(r.corridor_width_m ?? null, units),
        explanation: tr("report.summary.survey.corridorNote", { length: formatLength((r.centreline_km ?? 0) * 1000, units) }),
      });
    }
    if (!spraying) {
      kpis.push(
        {
          label: tr("report.summary.survey.footprint"),
          value: plain(`${formatLength(r.footprint_across_m, units)} × ${formatLength(r.footprint_along_m, units)}`),
          explanation: tr("report.summary.survey.footprintNote"),
        },
        {
          label: tr("report.summary.survey.triggerDistance"),
          value: lengthParts(r.trigger_distance_m, units),
          explanation: tr("report.summary.survey.triggerEvery", {
            seconds: formatNumber(r.trigger_interval_s, { maximumFractionDigits: 1 }),
          }),
        },
        { label: tr("report.summary.kpi.photos"), value: num(r.photos) },
      );
    }
    kpis.push(
      {
        label: tr("report.summary.survey.lineSpacing"),
        value: lengthParts(r.line_spacing_m, units),
        explanation: tr("report.summary.survey.linesAt", { count: r.line_count, bearing: formatBearing(r.direction_deg) }),
      },
      {
        label: tr("report.summary.kpi.lineLength"),
        value: lengthParts(r.line_km * 1000, units),
        explanation: tr("report.summary.survey.segments", { count: r.segment_count }),
      },
      {
        label: tr("report.summary.kpi.flightTime"),
        value: plain(formatDuration(r.flight_minutes * 60)),
        explanation: spraying
          ? tr("report.summary.survey.withSwapsAndRefills", { duration: formatDuration(r.total_minutes * 60) })
          : tr("report.summary.survey.withSwaps", { duration: formatDuration(r.total_minutes * 60) }),
      },
      {
        label: tr("report.summary.survey.batteries"),
        value: num(r.batteries),
        explanation:
          typeof r.battery_reserve_pct === "number" && r.battery_reserve_pct > 0
            ? tr("report.summary.survey.reserve", { pct: formatNumber(r.battery_reserve_pct) })
            : undefined,
      },
      {
        label: tr("report.summary.kpi.area"),
        value: areaParts(r.area_ha * 10_000, units),
        explanation: tr("report.summary.survey.perHour", { area: formatArea(r.ha_per_hour * 10_000, units) }),
      },
    );
    if (typeof r.transit_km === "number" && r.transit_km > 0) {
      kpis.push({
        label: tr("report.summary.survey.transit"),
        value: lengthParts(r.transit_km * 1000, units),
        explanation: tr("report.summary.survey.transitNote", { duration: formatDuration((r.transit_minutes ?? 0) * 60) }),
      });
    }
    if (typeof r.worst_side_overlap_pct === "number") {
      kpis.push({
        label: tr("report.summary.survey.worstSideOverlap"),
        value: num(r.worst_side_overlap_pct, "%", 0),
        explanation: tr("report.summary.common.atHighestGround"),
      });
    }
    if (typeof r.worst_front_overlap_pct === "number") {
      kpis.push({
        label: tr("report.summary.survey.worstFrontOverlap"),
        value: num(r.worst_front_overlap_pct, "%", 0),
        explanation: tr("report.summary.common.atHighestGround"),
      });
    }
    if (r.gcp) kpis.push({ label: tr("report.summary.survey.gcp"), value: num(r.gcp.count), explanation: r.gcp.rule });
    if (r.storage) {
      kpis.push({
        label: tr("report.summary.survey.storage"),
        value: plain(formatNumber(r.storage.total_gb, { maximumFractionDigits: 1 }), "GB"),
        explanation: tr("report.summary.survey.storageNote", {
          images: formatNumber(r.storage.images),
          mb: formatNumber(r.storage.mb_per_image, { maximumFractionDigits: 1 }),
        }),
      });
    }
    if (r.spray) {
      const s = r.spray;
      const efficiency = {
        pct: formatNumber(s.field_efficiency_pct, { maximumFractionDigits: 0 }),
        speed: formatSpeed(s.speed_ms, units),
      };
      kpis.push(
        {
          label: tr("report.summary.kpi.sprayMix"),
          value: plain(formatNumber(s.litres, { maximumFractionDigits: 1 }), "L"),
          explanation: tr("report.summary.survey.sprayNote", {
            rate: formatNumber(s.rate_l_per_ha),
            swath: formatLength(s.swath_m, units),
          }),
        },
        {
          label: tr("report.summary.survey.tankLoads"),
          value: num(s.tank_loads),
          explanation: tr("report.summary.survey.tankNote", { tank: formatNumber(s.tank_l), refills: s.refills, sorties: s.sorties }),
        },
        {
          label: tr("report.summary.survey.sprayingRate"),
          value: plain(formatNumber(s.effective_ha_per_hour, { maximumFractionDigits: 2 }), "ha/h"),
          explanation: s.flow_limited
            ? tr("report.summary.survey.efficiencyPumpLimited", efficiency)
            : tr("report.summary.survey.efficiency", efficiency),
        },
      );
    }
    if (typeof r.terrain_min_m === "number" && typeof r.terrain_max_m === "number") {
      kpis.push({
        label: tr("report.summary.survey.terrain"),
        value: plain(`${formatNumber(r.terrain_min_m, { maximumFractionDigits: 0 })}–${formatHeight(r.terrain_max_m, units)}`),
        explanation:
          typeof r.relief_m === "number"
            ? tr("report.summary.survey.aboveMslRelief", { relief: formatHeight(r.relief_m, units) })
            : tr("report.summary.common.aboveMsl"),
      });
    }
    kpis.push(...heights.kpis);
    const withGsd =
      !spraying &&
      r.blocks.some((b) => typeof b.gsd_min_cm === "number" && typeof b.gsd_max_cm === "number" && Math.abs(b.gsd_max_cm - b.gsd_min_cm) >= 0.005);
    const blockColumns: ReportTable["columns"] = [
      { header: tr("report.summary.col.battery") },
      { header: tr("report.summary.col.area"), numeric: true },
      { header: tr("report.summary.col.lineLength"), numeric: true },
      { header: tr("report.summary.col.flightTime"), numeric: true },
      { header: spraying ? tr("report.summary.col.sprayMix") : tr("report.summary.col.photos"), numeric: true },
      ...(withGsd ? [{ header: tr("report.summary.col.gsd"), numeric: true }] : []),
    ];
    return {
      ...base,
      title: spraying ? tr("report.summary.survey.sprayingTitle") : base.title,
      verdict: null,
      summary: spraying
        ? tr("report.summary.survey.sprayingSummary")
        : `${r.camera?.name ?? tr("report.summary.survey.camera")}. ${SURVEY_ESTIMATE_NOTE}`,
      banners: heights.banners,
      kpis,
      tables: [
        ...(r.blocks.length > 1
          ? [
              table(
                tr("report.summary.survey.batteryBlocks"),
                blockColumns,
                r.blocks.map((b) => [
                  tr("report.summary.survey.batteryIndex", { index: String(b.index) }),
                  formatArea(b.area_ha * 10_000, units),
                  formatLength(b.line_km * 1000, units),
                  formatDuration(b.minutes * 60),
                  spraying ? `${formatNumber(b.litres ?? null, { maximumFractionDigits: 1 })} L` : formatNumber(b.photos),
                  ...(withGsd ? [`${formatNumber(b.gsd_min_cm ?? null, { maximumFractionDigits: 2 })}–${formatNumber(b.gsd_max_cm ?? null, { maximumFractionDigits: 2 })} cm/px`] : []),
                ]),
              ),
            ]
          : []),
        ...heights.tables,
      ],
      issues: r.issues,
      disclaimer: null,
    };
  }

  if (isAnalysisOfKind(info, "airspace") && info.result) {
    const r = info.result;
    const nearest = r.nearest_aerodromes[0] ?? null;
    const conflicts = r.obstacles.filter((o) => o.conflict);
    const reference = r.height_reference ?? "agl";
    const heights = heightDetails(r, reference, r.issues, units);
    const banners =
      r.assessment_complete === false
        ? [
            tr("report.summary.common.airspaceNotAssessed", {
              reason: issueMessage(r.issues, "not_assessed") ?? tr("report.summary.airspace.noPack"),
            }),
            ...heights.banners,
          ]
        : heights.banners;
    const gridCounts = r.grid.reduce<Record<string, number>>((acc, c) => ({ ...acc, [c.status]: (acc[c.status] ?? 0) + 1 }), {});
    const gridText = {
      free: formatNumber(gridCounts.free ?? 0),
      limited: formatNumber(gridCounts.limited ?? 0),
      permission: formatNumber(gridCounts.permission ?? 0),
      restricted: formatNumber(gridCounts.restricted ?? 0),
    };
    return {
      ...base,
      summary: r.summary,
      verdict: r.verdict,
      banners,
      note: r.terrain
        ? tr("report.summary.airspace.terrainNote", {
            samples: formatNumber(r.terrain.samples),
            relief: formatHeight(r.terrain.relief_m, units),
          })
        : null,
      kpis: [
        {
          label: tr("report.summary.airspace.plannedHeight"),
          value: heightParts(r.altitude_agl_m, units),
          explanation: HEIGHT_REFERENCE_TEXT[reference],
        },
        {
          label: tr("report.summary.airspace.ceiling"),
          value: r.permission_required
            ? plain(tr("report.summary.airspace.permissionRequired"))
            : r.effective_ceiling_agl_m === null
              ? plain(tr("report.summary.airspace.restricted"))
              : heightParts(r.effective_ceiling_agl_m, units),
          tone: r.permission_required ? "warn" : "neutral",
          toneLabel: r.permission_required ? tr("report.summary.airspace.needsPermission") : undefined,
          explanation: tr("report.summary.airspace.planned", { height: formatHeight(r.altitude_agl_m, units) }),
        },
        {
          label: tr("report.summary.airspace.highestTerrain"),
          value: heightParts(r.max_terrain_m, units),
          explanation: tr("report.summary.common.aboveMsl"),
        },
        {
          label: tr("report.summary.airspace.plannedTop"),
          value: heightParts(r.max_altitude_amsl_m, units),
          explanation: tr("report.summary.airspace.plannedTopNote"),
        },
        {
          label: tr("report.summary.kpi.nearestAerodrome"),
          value: plain(nearest ? distanceKm(nearest.distance_km, units) : tr("report.summary.common.noneInData")),
          explanation: nearest
            ? tr("report.summary.airspace.aerodromeAt", {
                name: nearest.name,
                ident: nearest.ident,
                bearing: formatBearing(nearest.bearing_deg),
              })
            : tr("report.summary.airspace.noAerodromes"),
        },
        { label: tr("report.summary.airspace.zonesTouched"), value: num(r.zones.length) },
        {
          label: tr("report.summary.kpi.obstacleConflicts"),
          value: num(conflicts.length),
          tone: conflicts.length > 0 ? "danger" : "ok",
          toneLabel: conflicts.length > 0 ? tr("report.summary.common.conflicts") : tr("report.summary.common.none"),
          explanation: tr("report.summary.common.obstaclesChecked", { count: r.obstacles.length }),
        },
        ...(r.grid.length > 0
          ? [
              {
                label: tr("report.summary.airspace.grid"),
                value: num(r.grid.length, tr("report.summary.airspace.cells")),
                explanation: r.grid_truncated
                  ? tr("report.summary.airspace.gridNoteTruncated", gridText)
                  : tr("report.summary.airspace.gridNote", gridText),
              },
            ]
          : []),
        ...heights.kpis,
      ],
      tables: [
        table(tr("report.summary.airspace.zonesTable"), ZONE_COLUMNS, zoneRows(r.zones, units)),
        table(tr("report.summary.airspace.obstaclesTable"), OBSTACLE_COLUMNS, obstacleRows(r.obstacles, units)),
        table(
          tr("report.summary.airspace.aerodromesTable"),
          [
            { header: tr("report.summary.col.aerodrome") },
            { header: tr("report.summary.col.type") },
            { header: tr("report.summary.col.distance"), numeric: true },
            { header: tr("report.summary.col.bearing"), numeric: true },
          ],
          r.nearest_aerodromes.map((a) => [`${a.name} (${a.ident})`, a.type.replace(/_/g, " "), distanceKm(a.distance_km, units), formatBearing(a.bearing_deg)]),
        ),
        ...heights.tables,
      ].filter((t) => t.total > 0),
      issues: r.issues,
      disclaimer: r.disclaimer,
    };
  }

  if (isAnalysisOfKind(info, "ground_risk") && info.result) {
    const r = info.result;
    const p95 = r.density_statistic === "p95";
    return {
      ...base,
      verdict: null,
      // The persistent scope label of operational-volume results (never a GRC, ARC or SAIL).
      summary: r.volume ? `${r.evidence_label ?? tr("report.summary.groundRisk.evidenceLabel")}.` : base.summary,
      kpis: [
        {
          label: tr("report.summary.groundRisk.igrc"),
          value: plain(r.igrc === null ? tr("report.summary.groundRisk.outOfScope") : String(r.igrc)),
          tone: r.igrc === null ? "danger" : r.igrc >= 7 ? "danger" : r.igrc >= 5 ? "warn" : "ok",
          toneLabel:
            r.igrc === null
              ? tr("report.summary.groundRisk.beyondTable")
              : r.small_uas_rule
                ? tr("report.summary.groundRisk.smallUas")
                : tr("report.summary.groundRisk.column", { column: r.column }),
          explanation: r.in_scope
            ? tr("report.summary.groundRisk.band", { band: r.density_band })
            : tr("report.summary.groundRisk.outsideTable"),
        },
        {
          label: p95 ? tr("report.summary.groundRisk.densityP95") : tr("report.summary.groundRisk.densityMax"),
          value: num(p95 ? r.p95_density_per_km2 : r.max_density_per_km2, tr("report.summary.common.peoplePerKm2"), 0),
          explanation: tr("report.summary.groundRisk.mean", { density: formatNumber(r.mean_density_per_km2, { decimals: 0 }) }),
        },
        {
          label: tr("report.summary.groundRisk.people"),
          value: num(r.population_in_footprint, "", 0),
          explanation: tr("report.summary.groundRisk.modelled"),
        },
        {
          label: tr("report.summary.groundRisk.footprint"),
          value: areaParts(r.footprint_area_km2 * 1_000_000, units),
          explanation: r.volume
            ? tr("report.summary.groundRisk.volumeFootprint", { length: formatLength(r.volume.s_cv_m + r.volume.grb_m, units) })
            : tr("report.summary.groundRisk.buffer", { length: formatLength(r.buffer_m, units) }),
        },
        {
          label: p95 ? tr("report.summary.groundRisk.maxDensity") : tr("report.summary.groundRisk.p95Density"),
          value: num(p95 ? r.max_density_per_km2 : r.p95_density_per_km2, tr("report.summary.common.peoplePerKm2"), 0),
        },
        // SORA 2.5 operational volume (Step 2 / Step 8 evidence), when the analysis built one.
        ...(r.volume
          ? [
              {
                label: tr("report.summary.groundRisk.contingency"),
                value: lengthParts(r.volume.s_cv_m, units),
                explanation: tr("report.summary.groundRisk.contingencyCeiling", { height: formatHeight(r.volume.h_cv_m, units) }),
              },
              {
                label: tr("report.summary.groundRisk.grb"),
                value: lengthParts(r.volume.grb_m, units),
                explanation: GRB_RULE_LABEL[r.volume.grb_rule],
              },
              {
                label: tr("report.summary.groundRisk.adjacent"),
                value:
                  r.adjacent_mean_density_per_km2 == null
                    ? plain(tr("report.summary.groundRisk.notComputed"))
                    : num(r.adjacent_mean_density_per_km2, tr("report.summary.common.peoplePerKm2"), 0),
                explanation: tr("report.summary.groundRisk.adjacentNote", {
                  length: formatLength(r.volume.adjacent_outer_km * 1000, units),
                }),
              },
              { label: tr("report.summary.groundRisk.assemblies"), value: num((r.assemblies ?? []).length) },
            ]
          : []),
      ],
      tables: [
        ...(r.volume
          ? [
              table(
                tr("report.summary.groundRisk.volumeTable"),
                [
                  { header: tr("report.summary.col.term") },
                  { header: tr("report.summary.col.value"), numeric: true },
                  { header: tr("report.summary.col.formula") },
                ],
                r.volume.terms.map((term) => [`${term.name} · ${term.label}`, formatLength(term.value_m, units), term.formula]),
              ),
              table(
                tr("report.summary.groundRisk.assembliesTable"),
                [
                  { header: tr("report.summary.col.assembly") },
                  { header: tr("report.summary.col.size") },
                  { header: tr("report.summary.col.distance"), numeric: true },
                ],
                (r.assemblies ?? []).map((a) => [
                  a.name,
                  a.band_label,
                  a.distance_m <= 0 ? tr("report.summary.common.inside") : formatLength(a.distance_m, units),
                ]),
              ),
              table(
                tr("report.summary.groundRisk.landingTable"),
                [
                  { header: tr("report.summary.col.number"), numeric: true },
                  { header: tr("report.summary.col.location") },
                  { header: tr("report.summary.col.score"), numeric: true },
                  { header: tr("report.summary.col.slope"), numeric: true },
                  { header: tr("report.summary.col.landCover") },
                  { header: tr("report.summary.col.density"), numeric: true },
                ],
                (r.landing?.candidates ?? []).map((c) => [
                  String(c.rank),
                  formatCoord(c.lon, c.lat),
                  formatNumber(c.score, { maximumFractionDigits: 1 }),
                  c.slope_deg === null ? "—" : `${formatNumber(c.slope_deg, { maximumFractionDigits: 1 })}°`,
                  c.land_cover === null
                    ? tr("report.summary.groundRisk.unknown")
                    : c.land_cover_tag
                      ? LAND_COVER_LABEL[c.land_cover]
                      : tr("report.summary.groundRisk.notMapped"),
                  formatNumber(c.density_per_km2, { decimals: 0 }),
                ]),
              ),
            ]
          : []),
        table(
          tr("report.summary.groundRisk.hotspots"),
          [
            { header: tr("report.summary.col.cell") },
            { header: tr("report.summary.col.location") },
            { header: tr("report.summary.col.density"), numeric: true },
            { header: tr("report.summary.col.band") },
          ],
          r.density_grid
            ? r.density_grid.hotspots.map((h) => [h.id, formatCoord(h.lon, h.lat), formatNumber(h.density_per_km2, { decimals: 0 }), h.band])
            : r.hotspots.map((h) => [h.h3, formatCoord(h.lon, h.lat), formatNumber(h.density_per_km2, { decimals: 0 }), h.band]),
        ),
      ].filter((t) => t.total > 0),
      issues: r.issues,
      disclaimer: r.disclaimer,
    };
  }

  if (isAnalysisOfKind(info, "evtol_siting") && info.result) {
    const r = info.result;
    const top = r.candidates[0];
    return {
      ...base,
      verdict: null,
      kpis: [
        { label: tr("report.summary.siting.candidates"), value: num(r.candidates.length) },
        {
          label: tr("report.summary.siting.bestScore"),
          value: top ? plain(formatNumber(top.score, { maximumFractionDigits: 1 }), "/ 100") : plain(EMPTY),
        },
        {
          label: tr("report.summary.siting.cellsEvaluated"),
          value: num(r.cells_evaluated),
          explanation: tr("report.summary.siting.excluded", { count: formatNumber(r.cells_excluded) }),
        },
      ],
      tables: [
        table(
          tr("report.summary.siting.table"),
          [
            { header: tr("report.summary.col.rank"), numeric: true },
            { header: tr("report.summary.col.score"), numeric: true },
            { header: tr("report.summary.col.location") },
            { header: tr("report.summary.col.zone") },
            { header: tr("report.summary.col.slope"), numeric: true },
            { header: tr("report.summary.col.nearestPoi") },
          ],
          r.candidates.map((c) => [
            String(c.rank),
            formatNumber(c.score, { maximumFractionDigits: 1 }),
            formatCoord(c.lon, c.lat),
            ZONE_LABEL[c.zone],
            c.slope_deg === null ? EMPTY : `${formatNumber(c.slope_deg, { maximumFractionDigits: 1 })}°`,
            c.nearest_poi ? `${c.nearest_poi}${c.nearest_poi_km !== null ? ` (${formatLength(c.nearest_poi_km * 1000, units)})` : ""}` : EMPTY,
          ]),
        ),
      ].filter((t) => t.total > 0),
      issues: r.issues,
      disclaimer: r.disclaimer,
    };
  }

  if (isAnalysisOfKind(info, "evtol_corridor") && info.result) {
    const r = info.result;
    const amsl = r.cruise_reference === "amsl";
    // The corridor's cruise is above the highest ground (agl) or a fixed level (amsl): its height
    // fields are read like an airspace "above ground" plan, never like an above-take-off one.
    const heights = heightDetails(r, amsl ? "amsl" : "agl", r.issues, units);
    const origin =
      typeof info.params.origin_name === "string" && info.params.origin_name ? info.params.origin_name : tr("report.summary.corridor.origin");
    const destination =
      typeof info.params.destination_name === "string" && info.params.destination_name
        ? info.params.destination_name
        : tr("report.summary.corridor.destination");
    return {
      ...base,
      verdict: null,
      summary: tr("report.summary.corridor.summary", { origin, destination }),
      banners: heights.banners,
      kpis: [
        {
          label: tr("report.summary.corridor.routeLength"),
          value: lengthParts(r.length_km * 1000, units),
          explanation: tr("report.summary.corridor.straightLine", { length: formatLength(r.straight_km * 1000, units) }),
        },
        {
          label: tr("report.summary.corridor.detour"),
          value: plain(formatNumber(r.detour_pct, { maximumFractionDigits: 1 }), "%"),
          tone: r.detour_pct > 30 ? "warn" : "neutral",
          toneLabel: r.detour_pct > 30 ? tr("report.summary.corridor.longDetour") : undefined,
        },
        { label: tr("report.summary.kpi.flightTime"), value: plain(formatDuration(r.flight_time_min * 60)) },
        { label: tr("report.summary.corridor.energy"), value: num(r.energy_kwh, "kWh", 1) },
        {
          label: tr("report.summary.corridor.requiredCruise"),
          value: heightParts(r.required_cruise_amsl_m, units),
          explanation: amsl
            ? tr("report.summary.corridor.levelFlown", { height: formatHeight(r.cruise_altitude_amsl_m ?? null, units) })
            : tr("report.summary.corridor.aboveHighest", { height: formatHeight(r.cruise_altitude_agl_m, units) }),
        },
        {
          label: tr("report.summary.corridor.highestTerrain"),
          value: heightParts(r.max_terrain_m, units),
          explanation: tr("report.summary.common.aboveMsl"),
        },
        {
          label: tr("report.summary.corridor.noise"),
          value: num(r.noise.exposed_population, "", 0),
          explanation: tr("report.summary.corridor.noiseNote", {
            db: formatNumber(r.noise.threshold_db),
            length: formatLength(r.noise.footprint_half_width_m, units),
          }),
        },
        { label: tr("report.summary.kpi.zonesCrossed"), value: num(r.zones.length) },
        {
          label: tr("report.summary.kpi.obstacleConflicts"),
          value: num(r.obstacles.filter((o) => o.conflict).length),
          tone: r.obstacles.some((o) => o.conflict) ? "danger" : "ok",
          toneLabel: r.obstacles.some((o) => o.conflict) ? tr("report.summary.common.conflicts") : tr("report.summary.common.none"),
          explanation: tr("report.summary.common.obstaclesNear", { count: r.obstacles.length }),
        },
        ...heights.kpis,
      ],
      tables: [
        table(tr("report.summary.kpi.zonesCrossed"), ZONE_COLUMNS, zoneRows(r.zones, units)),
        table(tr("report.summary.airspace.obstaclesTable"), OBSTACLE_COLUMNS, obstacleRows(r.obstacles, units)),
        ...heights.tables,
      ].filter((t) => t.total > 0),
      issues: r.issues,
      disclaimer: r.disclaimer,
    };
  }

  if (isAnalysisOfKind(info, "show") && info.result) {
    const r = info.result;
    const conflicts = r.conflicts.length;
    const violations = r.violations.length;
    return {
      ...base,
      verdict: r.verdict,
      summary:
        (conflicts === 0 && violations === 0
          ? tr("report.summary.show.noConflicts", { frames: formatNumber(r.frames_checked) })
          : tr("report.summary.show.conflictsAndViolations", { conflicts, violations })) +
        (r.events_truncated ? ` ${tr("report.summary.show.eventsTruncated")}` : ""),
      kpis: [
        {
          label: tr("report.summary.show.drones"),
          value: num(r.drone_count),
          explanation: tr("report.summary.show.durationLong", { duration: formatClock(r.duration_s) }),
        },
        {
          label: tr("report.summary.show.minSeparation"),
          value: lengthParts(r.min_separation_m, units, { maximumFractionDigits: 2 }),
          explanation: r.min_separation_pair
            ? tr("report.summary.show.pairAt", {
                pair: r.min_separation_pair.join(" – "),
                time: formatClock(r.min_separation_at_s),
              })
            : undefined,
        },
        {
          label: tr("report.summary.kpi.conflicts"),
          value: num(conflicts),
          tone: conflicts > 0 ? "danger" : "ok",
          toneLabel: conflicts > 0 ? tr("report.summary.show.tooClose") : tr("report.summary.common.none"),
        },
        {
          label: tr("report.summary.show.limitViolations"),
          value: num(violations),
          tone: violations > 0 ? "danger" : "ok",
          toneLabel: violations > 0 ? tr("report.summary.show.checkTable") : tr("report.summary.common.none"),
        },
        {
          label: tr("report.summary.show.checkedAt"),
          value: plain(formatNumber(r.sample_rate_hz), "Hz"),
          explanation: tr("report.summary.show.kernel", { backend: r.backend }),
        },
        ...showSiteKpis(r, info.params.endurance_s, units),
      ],
      note: describeShowOrigin(r, units),
      tables: [
        table(
          tr("report.summary.show.separationConflicts"),
          [
            { header: tr("report.summary.col.time"), numeric: true },
            { header: tr("report.summary.col.drones") },
            { header: tr("report.summary.col.closest"), numeric: true },
            { header: tr("report.summary.col.window"), numeric: true },
          ],
          r.conflicts.map((c) => [
            formatClock(c.t_min_s),
            `${c.drone_a} – ${c.drone_b}`,
            formatLength(c.min_distance_m, units, { maximumFractionDigits: 2 }),
            `${formatClock(c.start_s)} – ${formatClock(c.end_s)}`,
          ]),
        ),
        table(
          tr("report.summary.show.violations"),
          [
            { header: tr("report.summary.col.from"), numeric: true },
            { header: tr("report.summary.col.drone") },
            { header: tr("report.summary.col.check") },
            { header: tr("report.summary.col.peak"), numeric: true },
            { header: tr("report.summary.col.limit"), numeric: true },
          ],
          r.violations.map((v) => {
            const isSpeed = v.kind === "speed_h" || v.kind === "climb" || v.kind === "descent" || v.kind === "low_altitude_motion";
            const fmt = (x: number) =>
              isSpeed
                ? formatSpeed(x, units)
                : v.kind === "acceleration"
                  ? `${formatNumber(x, { maximumFractionDigits: 2 })} m/s²`
                  : v.kind === "endurance"
                    ? formatDuration(x) // airborne time against the endurance, in seconds
                    : formatLength(x, units);
            return [formatClock(v.start_s), v.drone, SHOW_VIOLATION_LABEL[v.kind] ?? v.kind.replace(/_/g, " "), fmt(v.peak_value), fmt(v.limit)];
          }),
        ),
        table(
          r.pads?.conflicts_truncated
            ? tr("report.summary.show.padsCloserMore", { limit: formatLength(r.pads?.limit_m ?? null, units, { maximumFractionDigits: 2 }) })
            : tr("report.summary.show.padsCloser", { limit: formatLength(r.pads?.limit_m ?? null, units, { maximumFractionDigits: 2 }) }),
          [
            { header: tr("report.summary.col.when") },
            { header: tr("report.summary.col.drones") },
            { header: tr("report.summary.col.apart"), numeric: true },
          ],
          (r.pads?.conflicts ?? []).map((c) => [
            c.phase === "takeoff" ? tr("report.summary.show.takeoff") : tr("report.summary.show.landing"),
            `${c.drone_a} – ${c.drone_b}`,
            formatLength(c.distance_m, units, { maximumFractionDigits: 2 }),
          ]),
        ),
      ].filter((t) => t.total > 0),
      issues: r.issues,
      disclaimer: null,
    };
  }

  if (isAnalysisOfKind(info, "flight_audit") && info.result) {
    const r = info.result;
    const over = r.exceedances.length;
    // The limit actually used (zone and default rules can lower the requested one), as in the workspace.
    const limits = auditLimits(r);
    // A 2D position track has no heights: never "within the limit" (flight-audit/index.tsx does the same).
    const heightsAssessed = r.heights_assessed !== false;
    const banners: string[] = [];
    if (r.assessment_complete === false) {
      banners.push(
        tr("report.summary.common.airspaceNotAssessed", {
          reason: issueMessage(r.issues, "not_assessed") ?? tr("report.summary.audit.noPack"),
        }),
      );
    }
    if (!heightsAssessed) {
      banners.push(tr("report.summary.common.heightsNotAssessed", { reason: tr("report.summary.audit.noAltitudes") }));
    }
    const flight = r.flight;
    const isTrack = flight.source === "track";
    const flightName =
      flight.file_name ??
      flight.report_id ??
      flight.track_name ??
      (isTrack ? tr("report.summary.audit.positionTrack") : tr("report.summary.audit.flightMdFlight"));
    const areaExits = r.area_exits ?? null;
    const farSegments = r.distance_exceedances ?? null;
    const farLimit = r.max_distance_from_home_m ?? null;
    const extraKpis: ReportKpi[] = [];
    if (typeof r.duration_s === "number") {
      extraKpis.push({
        label: tr("report.summary.kpi.flightTime"),
        value: plain(formatDuration(r.duration_s)),
        explanation: !heightsAssessed
          ? undefined
          : typeof r.time_above_limit_s === "number" && r.time_above_limit_s > 0
            ? tr("report.summary.audit.aboveHeightLimit", { duration: formatDuration(r.time_above_limit_s) })
            : tr("report.summary.audit.neverAbove"),
      });
    }
    if (typeof r.max_home_distance_m === "number") {
      extraKpis.push({
        label: tr("report.summary.audit.farthest"),
        value: lengthParts(r.max_home_distance_m, units),
        tone: farLimit === null ? "neutral" : farSegments && farSegments.length > 0 ? "danger" : "ok",
        toneLabel:
          farLimit === null
            ? undefined
            : farSegments && farSegments.length > 0
              ? tr("report.summary.audit.beyondDistance")
              : tr("report.summary.audit.withinDistance"),
        explanation: farLimit === null ? undefined : tr("report.summary.common.limit", { limit: formatLength(farLimit, units) }),
      });
    }
    if (areaExits !== null) {
      extraKpis.push({
        label: tr("report.summary.audit.outsideArea"),
        value: plain(typeof r.time_outside_area_s === "number" ? formatDuration(r.time_outside_area_s) : formatNumber(areaExits.length)),
        tone: areaExits.length > 0 ? "danger" : "ok",
        toneLabel:
          areaExits.length > 0
            ? tr("report.summary.audit.leftIt", { count: areaExits.length })
            : tr("report.summary.audit.stayedInside"),
        explanation: r.training_box_name ?? undefined,
      });
    }
    return {
      ...base,
      verdict: r.verdict,
      summary: [
        !heightsAssessed
          ? tr("report.summary.audit.noAltitudesSummary")
          : over > 0
            ? tr("report.summary.audit.segmentsAbove", { count: over, height: formatHeight(r.max_agl_m, units) })
            : describeWithinLimit(limits, r.max_agl_m, units),
        ...describeOtherChecks(r),
      ].join(" "),
      banners,
      note: [
        [flightName, isTrack && flight.track_format ? TRACK_FORMAT_LABEL[flight.track_format] : null, flight.log_start_utc ? formatDate(flight.log_start_utc, { withTime: true }) : null]
          .filter(Boolean)
          .join(" · "),
        heightsAssessed
          ? ALTITUDE_REFERENCE_TEXT[r.altitude_reference] ?? null
          : tr("report.summary.audit.track2d"),
      ]
        .filter(Boolean)
        .join(". "),
      kpis: [
        heightsAssessed
          ? {
              label: tr("report.summary.audit.maxAgl"),
              value: heightParts(r.max_agl_m, units),
              tone: over > 0 ? "danger" : "ok",
              toneLabel: over > 0 ? tr("report.summary.audit.aboveTheLimit") : tr("report.summary.audit.withinTheLimit"),
              explanation: describeLimit(limits, units),
            }
          : {
              label: tr("report.summary.audit.maxAgl"),
              value: plain(tr("report.summary.audit.notRecorded")),
              tone: "warn",
              toneLabel: tr("report.summary.common.notAssessed"),
              explanation: tr("report.summary.audit.noAltitudesNote"),
            },
        ...(heightsAssessed
          ? [{ label: tr("report.summary.audit.maxAboveTakeoff"), value: heightParts(r.max_height_above_takeoff_m, units) }]
          : []),
        {
          label: tr("report.summary.audit.distanceFlown"),
          value: lengthParts(r.distance_m, units),
          explanation: tr("report.summary.audit.gpsPoints", { count: formatNumber(r.flight.points) }),
        },
        ...extraKpis,
        {
          label: tr("report.summary.kpi.nearestAerodrome"),
          value: plain(r.nearest_aerodrome ? distanceKm(r.min_aerodrome_distance_km, units) : tr("report.summary.common.noneInData")),
          explanation: r.nearest_aerodrome ? `${r.nearest_aerodrome.name} (${r.nearest_aerodrome.ident})` : undefined,
        },
        {
          label: tr("report.summary.audit.peopleOverflown"),
          value: r.overflown_population === null ? plain(tr("report.summary.audit.noData")) : num(r.overflown_population, "", 0),
          explanation: r.max_density_per_km2
            ? tr("report.summary.audit.maxDensity", { density: formatNumber(r.max_density_per_km2, { maximumFractionDigits: 0 }) })
            : undefined,
        },
        { label: tr("report.summary.kpi.zonesCrossed"), value: num(r.zones.length) },
      ],
      tables: [
        table(
          tr("report.summary.audit.exceedances"),
          [
            { header: tr("report.summary.col.from"), numeric: true },
            { header: tr("report.summary.col.to"), numeric: true },
            { header: tr("report.summary.col.length"), numeric: true },
            { header: tr("report.summary.col.maxAgl"), numeric: true },
            { header: tr("report.summary.col.limit"), numeric: true },
            { header: tr("report.summary.col.reason") },
          ],
          r.exceedances.map((e) => [
            formatLength(e.start_distance_m, units, { maximumFractionDigits: 1 }),
            formatLength(e.end_distance_m, units, { maximumFractionDigits: 1 }),
            formatLength(e.length_m, units),
            formatHeight(e.max_agl_m, units),
            formatHeight(e.limit_m, units),
            e.reason,
          ]),
        ),
        table(
          tr("report.summary.audit.segmentsOutside", { area: r.training_box_name ?? tr("report.summary.audit.trainingArea") }),
          auditSegmentColumns(tr("report.summary.col.farthestOutside")),
          auditSegmentRows(areaExits ?? [], units),
        ),
        table(
          tr("report.summary.audit.beyondFromTakeoff", { distance: formatLength(farLimit, units) }),
          auditSegmentColumns(tr("report.summary.col.farthest")),
          auditSegmentRows(farSegments ?? [], units),
        ),
        table(tr("report.summary.kpi.zonesCrossed"), ZONE_COLUMNS, zoneRows(r.zones, units)),
      ].filter((t) => t.total > 0),
      issues: r.issues,
      disclaimer: r.disclaimer,
    };
  }

  if (isAnalysisOfKind(info, "line_of_sight") && info.result) {
    // Same names as the line-of-sight results in the workspace (components/modules/line-of-sight).
    const r = info.result;
    const radio = r.radio;
    const pct = (v: number | null | undefined) => num(v, "%", 1);
    const mhz = radio ? (radio.frequency_mhz >= 1000 ? `${formatNumber(radio.frequency_mhz / 1000, { maximumFractionDigits: 3 })} GHz` : `${formatNumber(radio.frequency_mhz)} MHz`) : "";
    const kpis: ReportKpi[] = [
      {
        label: tr("report.summary.lineOfSight.visual"),
        value: pct(r.combined_visible_pct),
        explanation: tr("report.summary.lineOfSight.aircraftAbove", { height: formatHeight(r.target_height_agl_m, units) }),
      },
    ];
    if (r.radio_los_pct !== null) {
      kpis.push({
        label: tr("report.summary.lineOfSight.radio"),
        value: pct(r.radio_los_pct),
        explanation: radio ? tr("report.summary.lineOfSight.fromStation", { station: radio.station_name }) : undefined,
      });
    }
    if (radio) {
      const tone = radio.worst_clearance_pct === null ? "neutral" : radio.paths_blocked > 0 ? "danger" : radio.paths_below_threshold > 0 ? "warn" : "ok";
      const threshold = formatNumber(radio.clearance_threshold_pct);
      kpis.push({
        label: tr("report.summary.lineOfSight.fresnel"),
        value: pct(radio.worst_clearance_pct),
        tone,
        toneLabel:
          tone === "danger"
            ? tr("report.summary.lineOfSight.cut")
            : tone === "warn"
              ? tr("report.summary.lineOfSight.belowPct", { pct: threshold })
              : tone === "ok"
                ? tr("report.summary.lineOfSight.atLeastPct", { pct: threshold })
                : undefined,
        explanation: tr("report.summary.lineOfSight.fresnelNote", { frequency: mhz }),
      });
      if (radio.max_fspl_db !== null) {
        kpis.push({
          label: tr("report.summary.lineOfSight.pathLoss"),
          value: num(radio.max_fspl_db, "dB", 1),
          explanation: tr("report.summary.lineOfSight.pathLossNote"),
        });
      }
    }
    kpis.push(
      {
        label: tr("report.summary.lineOfSight.hiddenPatch"),
        value: r.largest_hidden_patch ? areaParts(r.largest_hidden_patch.area_m2, units) : plain(tr("report.summary.common.none")),
        explanation: tr("report.summary.lineOfSight.hiddenNote"),
      },
      {
        label: tr("report.summary.lineOfSight.vlosGuidance"),
        value: lengthParts(r.vlos_guidance.guidance_m, units),
        explanation: tr("report.summary.lineOfSight.nonRegulatory"),
      },
    );
    return {
      ...base,
      verdict: null,
      summary: tr("report.summary.lineOfSight.summary"),
      kpis,
      tables: [
        table(
          tr("report.summary.lineOfSight.observersTable"),
          [
            { header: tr("report.summary.col.name") },
            { header: tr("report.summary.col.role") },
            { header: tr("report.summary.col.seesOfArea"), numeric: true },
            { header: tr("report.summary.col.heightAboveGround"), numeric: true },
            { header: tr("report.summary.col.position") },
          ],
          r.observers.map((o) => [
            o.assumed ? tr("report.summary.lineOfSight.assumed", { name: o.name }) : o.name,
            o.role === "gcs"
              ? tr("report.summary.lineOfSight.groundStation")
              : o.role === "observer"
                ? tr("report.summary.lineOfSight.visualObserver")
                : tr("report.summary.lineOfSight.remotePilot"),
            pct(o.visible_pct).text,
            formatHeight(o.height_agl_m, units),
            formatCoord(o.lon, o.lat),
          ]),
        ),
        table(
          tr("report.summary.lineOfSight.radioPaths"),
          [
            { header: tr("report.summary.col.to") },
            { header: tr("report.summary.col.distance"), numeric: true },
            { header: tr("report.summary.col.worstClearance"), numeric: true },
            { header: tr("report.summary.col.freeSpaceLoss"), numeric: true },
          ],
          (radio?.paths ?? []).map((p) => [p.to_name, formatLength(p.distance_m, units), pct(p.worst_clearance_pct).text, `${formatNumber(p.fspl_db, { decimals: 1 })} dB`]),
        ),
        table(
          tr("report.summary.lineOfSight.hiddenStretches"),
          [
            { header: tr("report.summary.col.from"), numeric: true },
            { header: tr("report.summary.col.to"), numeric: true },
            { header: tr("report.summary.col.length"), numeric: true },
          ],
          (r.route?.hidden_segments ?? []).map((s) => [formatLength(s.start_m, units), formatLength(s.end_m, units), formatLength(s.length_m, units)]),
        ),
      ].filter((t) => t.total > 0),
      issues: r.issues,
      disclaimer: r.disclaimer,
    };
  }

  if (isAnalysisOfKind(info, "environment") && info.result) {
    // Same names as the environment results in the workspace (components/modules/environment).
    const r = info.result;
    const zone = r.utc_offset_label;
    const at = (e: SunEvent | null) => plain(e ? localWithDay(e.local, e.day_offset) : tr("report.summary.common.none"), e ? zone : "");
    const polar = r.sun.polar_day
      ? tr("report.summary.environment.polarDay")
      : r.sun.polar_night
        ? tr("report.summary.environment.polarNight")
        : undefined;
    const m = r.magnetic;
    const kpis: ReportKpi[] = [
      {
        label: tr("report.summary.environment.sunrise"),
        value: at(r.sun.sunrise),
        explanation: polar ?? tr("report.summary.environment.civilDawn", { time: at(r.sun.civil_dawn).value }),
      },
      { label: tr("report.summary.environment.sunset"), value: at(r.sun.sunset), explanation: polar },
      {
        label: tr("report.summary.environment.civilDusk"),
        value: at(r.sun.civil_dusk),
        explanation: tr("report.summary.environment.civilDuskNote"),
      },
    ];
    const w = r.daylight.window;
    if (w) {
      const outside = r.daylight.minutes_outside ?? 0;
      const lighting = r.daylight.minutes_lighting ?? 0;
      kpis.push({
        label: tr("report.summary.environment.plannedWindow"),
        value: num(outside, tr("report.summary.environment.minOutside"), 0),
        explanation: `${w.start_local}–${w.end_local}, ${DAYLIGHT_PROFILE_LABEL[r.daylight.profile].toLowerCase()}`,
        tone: outside >= 0.5 ? "warn" : lighting >= 0.5 ? "info" : "neutral",
        toneLabel:
          outside >= 0.5
            ? tr("report.summary.environment.outsideProfile")
            : lighting >= 0.5
              ? tr("report.summary.environment.lightingRequired", { minutes: formatNumber(lighting, { maximumFractionDigits: 0 }) })
              : undefined,
      });
    }
    kpis.push({
      label: tr("report.summary.environment.declination"),
      value: plain(`${formatNumber(m.declination_deg, { decimals: 1 })}°`),
      explanation: tr("report.summary.environment.declinationNote", {
        direction: Math.abs(m.declination_deg) < 0.05 ? "along" : m.declination_deg > 0 ? "east" : "west",
        inclination: formatNumber(m.inclination_deg, { decimals: 1 }),
        model: m.model,
      }),
      tone: m.blackout ? "danger" : m.caution || !m.within_validity ? "warn" : "neutral",
      toneLabel: m.blackout
        ? tr("report.summary.environment.blackout")
        : m.caution
          ? tr("report.summary.environment.caution")
          : !m.within_validity
            ? tr("report.summary.environment.outsideValidity")
            : undefined,
    });
    if (r.wind) {
      const wind = r.wind;
      const over = (wind.margin_ms ?? 0) < 0 || (wind.gust_margin_ms ?? 0) < 0;
      kpis.push({
        label: tr("report.summary.environment.windAt", { height: formatHeight(r.height_agl_m, units) }),
        value: speedParts(wind.wind_at_height_ms, units),
        explanation:
          wind.margin_ms !== null && wind.wind_limit_ms !== null
            ? tr("report.summary.environment.windMargin", {
                margin: formatSpeed(Math.abs(wind.margin_ms), units),
                side: wind.margin_ms >= 0 ? "below" : "above",
                limit: formatSpeed(wind.wind_limit_ms, units),
              })
            : tr("report.summary.environment.windEstimate", {
                speed: formatSpeed(wind.surface_wind_ms, units),
                height: formatHeight(wind.reference_height_m, units),
              }),
        tone: over ? "warn" : "neutral",
        toneLabel: over ? tr("report.summary.environment.windOver") : undefined,
      });
    }
    const line = r.emi.find((i) => i.source === "power" && (i.kind === "power_line" || i.kind === "minor_line" || i.kind === "cable")) ?? null;
    const emiName = (i: EmiItem) => {
      const head = i.voltage_kv !== null ? `${formatNumber(i.voltage_kv)} kV ${EMI_KIND_LABEL[i.kind].toLowerCase()}` : EMI_KIND_LABEL[i.kind];
      return i.name ? `${head} · ${i.name}` : head;
    };
    const powerChecked = r.emi_assessed && !r.issues.some((i) => i.code === "power_not_assessed");
    kpis.push({
      label: tr("report.summary.environment.powerLine"),
      value: !powerChecked
        ? plain(tr("report.summary.common.notAssessed"))
        : line
          ? line.inside
            ? plain(tr("report.summary.common.crosses"))
            : lengthParts(line.distance_m, units)
          : plain(tr("report.summary.common.none")),
      explanation: !powerChecked
        ? undefined
        : line
          ? emiName(line)
          : tr("report.summary.environment.noPowerLine", { distance: formatLength(r.emi_radius_m, units) }),
      tone: line?.inside ? "warn" : "neutral",
      toneLabel: line?.inside ? tr("report.summary.environment.crossesGeometry") : undefined,
    });
    return {
      ...base,
      verdict: null,
      summary: tr("report.summary.environment.summary", { statement: r.daylight.statement, zone }),
      kpis,
      tables: [
        table(
          tr("report.summary.environment.windowTable"),
          [
            { header: tr("report.summary.col.sun") },
            { header: tr("report.summary.col.profile") },
            { header: tr("report.summary.col.start"), numeric: true },
            { header: tr("report.summary.col.end"), numeric: true },
            { header: tr("report.summary.col.duration"), numeric: true },
          ],
          r.daylight.window_segments.map((s) => [
            DAYLIGHT_SEGMENT_LABEL[s.kind],
            DAYLIGHT_STATUS_LABEL[s.status],
            s.start_local,
            s.end_local,
            formatDuration(s.minutes * 60),
          ]),
        ),
        table(
          tr("report.summary.environment.emiTable", { distance: formatLength(r.emi_radius_m, units) }),
          [
            { header: tr("report.summary.col.feature") },
            { header: tr("report.summary.col.voltage"), numeric: true },
            { header: tr("report.summary.col.distance"), numeric: true },
            { header: tr("report.summary.col.source") },
          ],
          r.emi.map((i) => [
            emiName(i),
            i.voltage_kv !== null ? `${formatNumber(i.voltage_kv)} kV` : EMPTY,
            i.inside
              ? i.kind === "power_line" || i.kind === "minor_line" || i.kind === "cable"
                ? tr("report.summary.common.crosses")
                : tr("report.summary.common.inside")
              : formatLength(i.distance_m, units),
            i.source === "power" ? tr("report.summary.environment.powerLayer") : tr("report.summary.environment.obstacleLayer"),
          ]),
        ),
      ].filter((t) => t.total > 0),
      issues: r.issues,
      disclaimer: r.disclaimer,
    };
  }

  return null;
}

const VERDICT_VARIANT: Record<Verdict, "ok" | "warn" | "danger"> = { pass: "ok", caution: "warn", fail: "danger" };

/** Issues with severity icon + text. `label` names the list ("Notes" for analyses, as in the workspace). */
export function IssueList({ issues, label, className }: { issues: readonly Issue[]; label?: string; className?: string }) {
  const t = useTranslations("report.summary");
  if (issues.length === 0) return null;
  return (
    <ul className={cn("space-y-1 text-sm", className)} aria-label={label ?? t("notes")}>
      {issues.map((issue, i) => {
        const tone = toneForSeverity(issue.severity);
        const Icon = tone === "danger" ? OctagonAlert : tone === "warn" ? AlertTriangle : Info;
        return (
          <li key={`${issue.code}-${i}`} className="flex items-start gap-2">
            <Icon
              className={cn("mt-0.5 size-4 shrink-0", tone === "danger" ? "text-danger" : tone === "warn" ? "text-warn" : "text-accent")}
              aria-hidden
            />
            <span>
              <span className="font-medium capitalize">{issue.severity}</span>
              {issue.feature_index !== null ? (
                <span className="text-fg-muted"> · {t("issueFeature", { index: String(issue.feature_index) })}</span>
              ) : null}
              <span className="text-fg-muted">: </span>
              {issue.message}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function ReportDataTable({ data }: { data: ReportTable }) {
  const t = useTranslations("report.summary");
  return (
    <div className="print-avoid-break space-y-1">
      <Table>
        <caption className="mb-1 text-left text-sm font-medium text-fg">{data.caption}</caption>
        <TableHeader>
          <TableRow>
            {data.columns.map((c) => (
              <TableHead key={c.header} className={c.numeric ? "text-right" : undefined}>
                {c.header}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.rows.map((row, i) => (
            <TableRow key={i}>
              {row.map((cell, j) => (
                <TableCell key={j} className={cn(data.columns[j]?.numeric && "num whitespace-nowrap text-right", "align-top")}>
                  {cell}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {data.total > data.rows.length ? (
        <p className="text-xs text-fg-muted">
          {t("rowsShown", { shown: String(data.rows.length), total: String(data.total) })}
        </p>
      ) : null}
    </div>
  );
}

/** Verdict, KPI tiles, tables, notes and disclaimer for one analysis. */
export function AnalysisSummary({ analysis, units }: { analysis: AnalysisInfo; units: Units }) {
  const t = useTranslations("report.summary");
  const data = summarizeAnalysis(analysis, units);
  if (!data) {
    return (
      <Alert variant="info">
        <AlertTitle>{t("noResultTitle")}</AlertTitle>
        <AlertDescription>{t("noResultText")}</AlertDescription>
      </Alert>
    );
  }
  return (
    <div className="space-y-4">
      {data.verdict ? (
        <Alert variant={VERDICT_VARIANT[data.verdict]} role="status" className="print-avoid-break">
          <AlertTitle>
            {data.title}: {VERDICT_LABEL[data.verdict]}
          </AlertTitle>
          {data.summary ? <AlertDescription>{localizeUnits(data.summary, units)}</AlertDescription> : null}
        </Alert>
      ) : data.summary ? (
        <p className="text-sm text-fg-muted">{localizeUnits(data.summary, units)}</p>
      ) : null}
      {(data.banners ?? []).map((banner) => {
        const [head, ...rest] = banner.split(": ");
        return (
          <Alert key={banner} variant="warn" className="print-avoid-break">
            <AlertTitle>{rest.length > 0 ? head : t("common.notAssessed")}</AlertTitle>
            <AlertDescription>{localizeUnits(rest.length > 0 ? rest.join(": ") : banner, units)}</AlertDescription>
          </Alert>
        );
      })}
      <KpiGrid label={t("keyNumbers", { title: data.title })}>
        {data.kpis.map((k) => (
          <KpiTile
            key={k.label}
            label={k.label}
            value={k.value}
            explanation={k.explanation}
            tone={k.tone && k.tone !== "neutral" ? k.tone : "neutral"}
            toneLabel={k.tone && k.tone !== "neutral" ? k.toneLabel : undefined}
            className="print-avoid-break"
          />
        ))}
      </KpiGrid>
      {data.note ? <p className="text-xs text-fg-muted">{data.note}</p> : null}
      {data.tables.map((t) => (
        <ReportDataTable key={t.caption} data={t} />
      ))}
      {data.issues.length > 0 ? (
        <div className="space-y-1">
          <h3 className="text-sm font-medium">{t("notesCount", { count: String(data.issues.length) })}</h3>
          <IssueList issues={data.issues} />
        </div>
      ) : null}
      {data.disclaimer ? (
        <p className="border-t border-border pt-2 text-xs text-fg-muted" role="note">
          <span className="font-medium text-fg">{t("disclaimer")} </span>
          {data.disclaimer}
        </p>
      ) : null}
    </div>
  );
}
