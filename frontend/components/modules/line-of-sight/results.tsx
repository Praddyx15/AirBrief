"use client";

/**
 * Line-of-sight results: coverage KPIs, the observers table, radio paths with the selected path's
 * profile chart, hidden stretches of a route, the method and the notes. Evidence only.
 */

import * as React from "react";
import { RadioTower } from "lucide-react";
import { useTranslations } from "next-intl";
import { areaParts, formatCoord, formatHeight, formatLength, formatNumber, formatPercent, lengthParts, localizeUnits } from "@/lib/format";
import type { ModuleResultsProps } from "@/lib/modules";
import { useUi, useUnits } from "@/lib/store";
import { analysisResult, type AnalysisInfo, type LineOfSightResult, type LosObserver, type LosRadioPath, type LosRouteSegment } from "@/lib/types";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { KpiGrid, KpiTile } from "@/components/ui/kpi-tile";
import { DemCaveat, Disclaimer, IssueList, ModuleSection, SyntheticNote, ToneBadge, pointBounds, useFocusMap } from "../shared";
import { RadioProfileChart } from "./profile-chart";
import { EVIDENCE_NOTE, RADIO_BAND_TONE, RADIO_NOTE, ROLE_LABEL, formatFrequency, pathKey, radioBand, radioBandLabel } from "./model";

type PathRow = LosRadioPath & { index: number };

function ObserversTable({ result }: { result: LineOfSightResult }) {
  const t = useTranslations("lineOfSight.results");
  const units = useUnits();
  const focus = useFocusMap();
  const columns = React.useMemo<DataTableColumn<LosObserver>[]>(
    () => [
      {
        id: "name",
        header: t("name"),
        rowHeader: true,
        cell: (o) => (
          <>
            {o.name}
            {o.assumed ? <span className="block text-fg-muted">{t("assumedPosition")}</span> : null}
          </>
        ),
        sortValue: (o) => o.name,
      },
      { id: "role", header: t("role"), cell: (o) => ROLE_LABEL[o.role], sortValue: (o) => o.role },
      {
        id: "visible",
        header: t("sees"),
        numeric: true,
        cell: (o) => formatPercent(o.visible_pct, { maximumFractionDigits: 1 }),
        sortValue: (o) => o.visible_pct,
      },
      { id: "far", header: t("farthest"), numeric: true, cell: (o) => formatLength(o.max_visible_m, units), sortValue: (o) => o.max_visible_m },
      { id: "height", header: t("height"), numeric: true, cell: (o) => formatHeight(o.height_agl_m, units), sortValue: (o) => o.height_agl_m },
      { id: "eye", header: t("eye"), numeric: true, cell: (o) => formatHeight(o.eye_amsl_m, units), sortValue: (o) => o.eye_amsl_m },
      { id: "kind", header: t("kind"), cell: (o) => (o.los_kind === "visual" ? t("visual") : t("radio")), sortValue: (o) => o.los_kind },
    ],
    [units, t],
  );
  return (
    <DataTable
      data={result.observers}
      columns={columns}
      getRowId={(o, i) => `${o.name}-${i}`}
      caption={t("observersCaption")}
      onRowClick={(o) => focus(pointBounds(o.lon, o.lat, 600))}
      getRowLabel={(o) => t("zoomTo", { name: o.name })}
      dense
    />
  );
}

function RadioSection({ analysis, result }: { analysis: AnalysisInfo; result: LineOfSightResult }) {
  const t = useTranslations("lineOfSight.results");
  const units = useUnits();
  const focus = useFocusMap();
  const highlight = useUi((s) => s.resultHighlight);
  const setHighlight = useUi((s) => s.setResultHighlight);
  const radio = result.radio;
  const rows = React.useMemo<PathRow[]>(() => (radio ? radio.paths.map((p, index) => ({ ...p, index })) : []), [radio]);
  const keyOf = React.useCallback((p: PathRow) => pathKey(analysis.id, p.index), [analysis.id]);
  const isPath = React.useCallback((key: string | null) => key !== null && rows.some((p) => keyOf(p) === key), [rows, keyOf]);

  // The clicked path (table row or map line) drives the chart; hovering a row only previews it on the map.
  const hovering = React.useRef(false);
  const worstFirst = React.useMemo(() => {
    const finite = rows.filter((p) => p.worst_clearance_pct !== null);
    return finite.length > 0 ? finite.reduce((a, b) => ((b.worst_clearance_pct as number) < (a.worst_clearance_pct as number) ? b : a)) : (rows[0] ?? null);
  }, [rows]);
  const [selectedKey, setSelectedKey] = React.useState<string | null>(() => (isPath(highlight) ? highlight : null));
  React.useEffect(() => {
    if (!hovering.current && isPath(highlight)) setSelectedKey(highlight);
  }, [highlight, isPath]);
  const selected = rows.find((p) => keyOf(p) === selectedKey) ?? worstFirst;
  const selectedId = selected ? keyOf(selected) : null;

  const threshold = radio?.clearance_threshold_pct ?? 60;
  const columns = React.useMemo<DataTableColumn<PathRow>[]>(
    () => [
      { id: "to", header: t("to"), rowHeader: true, cell: (p) => p.to_name, sortValue: (p) => p.index },
      {
        id: "status",
        header: t("status"),
        cell: (p) => {
          const band = radioBand(p);
          return <ToneBadge tone={RADIO_BAND_TONE[band]} label={radioBandLabel(band, threshold)} />;
        },
        sortValue: (p) => p.worst_clearance_pct,
      },
      {
        id: "clearance",
        header: t("worstClearance"),
        numeric: true,
        cell: (p) => formatPercent(p.worst_clearance_pct, { maximumFractionDigits: 1 }),
        sortValue: (p) => p.worst_clearance_pct,
      },
      { id: "at", header: t("at"), numeric: true, cell: (p) => formatLength(p.worst_at_m, units), sortValue: (p) => p.worst_at_m },
      { id: "distance", header: t("distance"), numeric: true, cell: (p) => formatLength(p.distance_m, units), sortValue: (p) => p.distance_m },
      { id: "fspl", header: t("freeSpaceLoss"), numeric: true, cell: (p) => t("decibels", { value: formatNumber(p.fspl_db, { decimals: 1 }) }), sortValue: (p) => p.fspl_db },
      { id: "fresnel", header: t("maxFresnel"), numeric: true, cell: (p) => formatLength(p.max_fresnel_radius_m, units), sortValue: (p) => p.max_fresnel_radius_m },
    ],
    [units, threshold, t],
  );

  if (!radio) return null;
  return (
    <ModuleSection title={t("radioTitle", { station: radio.station_name, count: rows.length })}>
      <p className="text-xs text-fg-muted">
        {t("radioSummary", {
          frequency: formatFrequency(radio.frequency_mhz),
          k: formatNumber(radio.k_factor, { maximumFractionDigits: 4 }),
          threshold: formatNumber(threshold),
        })}{" "}
        {RADIO_NOTE}
      </p>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={keyOf}
        caption={t("radioCaption")}
        onRowClick={(p) => {
          setSelectedKey(keyOf(p));
          setHighlight(keyOf(p));
          focus([Math.min(p.from_lon, p.to_lon), Math.min(p.from_lat, p.to_lat), Math.max(p.from_lon, p.to_lon), Math.max(p.from_lat, p.to_lat)]);
        }}
        onRowHover={(p) => {
          hovering.current = p !== null;
          setHighlight(p ? keyOf(p) : selectedKey);
        }}
        selectedRowIds={selectedId ? [selectedId] : []}
        getRowLabel={(p) => t("showProfile", { name: p.to_name })}
        dense
        maxHeight={260}
        emptyState={<EmptyState compact title={t("noRadioPaths")} description={t("noRadioPathsDescription")} />}
      />
      {selected ? (
        <>
          <RadioProfileChart path={selected} thresholdPct={threshold} units={units} />
          {selected.segments_below.length > 0 ? (
            <ul className="space-y-0.5 text-xs" aria-label={t("belowStretches", { threshold: formatNumber(threshold) })}>
              {selected.segments_below.map((s, i) => (
                <li key={i}>
                  {t("belowItem", {
                    from: formatLength(s.start_m, units),
                    to: formatLength(s.end_m, units),
                    pct: formatPercent(s.min_clearance_pct, { maximumFractionDigits: 1 }),
                  })}
                </li>
              ))}
            </ul>
          ) : null}
          <p className="text-xs text-fg-muted">
            {[
              t("pathDetail", {
                fromHeight: formatHeight(selected.from_height_agl_m, units),
                fromName: selected.from_name,
                fromAmsl: formatHeight(selected.from_amsl_m, units),
                toHeight: formatHeight(selected.to_height_agl_m, units),
                toName: selected.to_name,
                toAmsl: formatHeight(selected.to_amsl_m, units),
                coord: formatCoord(selected.to_lon, selected.to_lat),
                slant: formatLength(selected.slant_m, units),
              }),
              selected.obstacles_on_path > 0 ? t("pathObstacles", { count: selected.obstacles_on_path }) : null,
              selected.nodata_samples > 0 ? t("pathNoData", { count: selected.nodata_samples }) : null,
            ]
              .filter(Boolean)
              .join("; ")}.
          </p>
        </>
      ) : null}
    </ModuleSection>
  );
}

function RouteSection({ result }: { result: LineOfSightResult }) {
  const t = useTranslations("lineOfSight.results");
  const units = useUnits();
  const route = result.route;
  const columns = React.useMemo<DataTableColumn<LosRouteSegment>[]>(
    () => [
      { id: "from", header: t("from"), numeric: true, rowHeader: true, cell: (s) => formatLength(s.start_m, units), sortValue: (s) => s.start_m },
      { id: "to", header: t("to"), numeric: true, cell: (s) => formatLength(s.end_m, units), sortValue: (s) => s.end_m },
      { id: "length", header: t("length"), numeric: true, cell: (s) => formatLength(s.length_m, units), sortValue: (s) => s.length_m },
    ],
    [units, t],
  );
  if (!route) return null;
  return (
    <ModuleSection title={t("hiddenTitle", { count: route.hidden_segments.length })}>
      <DataTable
        data={route.hidden_segments}
        columns={columns}
        getRowId={(s) => `${s.start_m}-${s.end_m}`}
        caption={t("hiddenCaption")}
        dense
        maxHeight={220}
        emptyState={<EmptyState compact title={t("noHidden")} description={t("noHiddenDescription")} />}
      />
      {route.hidden_segments_truncated ? <p className="text-xs text-warn">{t("hiddenTruncated")}</p> : null}
    </ModuleSection>
  );
}

export function LineOfSightResults({ analysis }: ModuleResultsProps) {
  const t = useTranslations("lineOfSight.results");
  const units = useUnits();
  const result = analysisResult(analysis, "line_of_sight");
  if (!analysis) return null;
  if (!result) {
    return analysis.status === "COMPLETED" ? (
      <EmptyState compact icon={<RadioTower />} title={t("noResult")} description={t("noResultDescription")} />
    ) : null;
  }

  const warnings = result.issues.filter((i) => i.severity !== "info");
  const notes = result.issues.filter((i) => i.severity === "info");
  const radio = result.radio;
  const visual = result.observers.filter((o) => o.los_kind === "visual");
  const g = result.vlos_guidance;
  const clearanceTone = !radio || radio.worst_clearance_pct === null ? "neutral" : radio.paths_blocked > 0 ? "danger" : radio.paths_below_threshold > 0 ? "warn" : "ok";

  return (
    <div className="space-y-4">
      <p className="text-sm text-fg-muted">
        {t("intro", { height: formatHeight(result.target_height_agl_m, units), count: visual.length })} {EVIDENCE_NOTE}
      </p>
      {warnings.length > 0 ? (
        <Alert variant={warnings.some((i) => i.severity === "critical") ? "danger" : "warn"}>
          <AlertTitle>{t("warnings", { count: warnings.length })}</AlertTitle>
          <AlertDescription>
            <ul className="list-disc space-y-1 pl-4 text-fg">
              {warnings.map((issue, i) => (
                <li key={`${issue.code}-${i}`}>{localizeUnits(issue.message, units)}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}
      <SyntheticNote synthetic={analysis.datapack_synthetic} />

      <KpiGrid label={t("summary")}>
        <KpiTile
          label={t("visualArea")}
          value={formatNumber(result.combined_visible_pct, { maximumFractionDigits: 1 })}
          unit="%"
          explanation={t("visualAreaNote", { area: areaParts(result.visible_area_m2, units).text })}
        />
        {visual.length > 1
          ? visual.map((o) => (
              <KpiTile
                key={`${o.name}-${o.lon}-${o.lat}`}
                label={t("seenBy", { name: o.name })}
                value={formatNumber(o.visible_pct, { maximumFractionDigits: 1 })}
                unit="%"
                explanation={o.max_visible_m === null ? undefined : t("farthestSeen", { length: formatLength(o.max_visible_m, units) })}
              />
            ))
          : null}
        {result.radio_los_pct !== null ? (
          <KpiTile
            label={t("radioArea")}
            value={formatNumber(result.radio_los_pct, { maximumFractionDigits: 1 })}
            unit="%"
            explanation={t("radioAreaNote", {
              station: radio?.station_name ?? t("theStation"),
              k: formatNumber(radio?.k_factor ?? 4 / 3, { maximumFractionDigits: 4 }),
            })}
          />
        ) : null}
        {radio ? (
          <KpiTile
            label={t("worstFresnel")}
            value={formatNumber(radio.worst_clearance_pct, { maximumFractionDigits: 1 })}
            unit="%"
            tone={clearanceTone}
            toneLabel={
              clearanceTone === "danger"
                ? t("cutOn", { count: radio.paths_blocked })
                : clearanceTone === "warn"
                  ? t("belowOn", { threshold: formatNumber(radio.clearance_threshold_pct), count: radio.paths_below_threshold })
                  : clearanceTone === "ok"
                    ? t("atLeast", { threshold: formatNumber(radio.clearance_threshold_pct) })
                    : undefined
            }
            explanation={t("firstZoneAt", { frequency: formatFrequency(radio.frequency_mhz) })}
          />
        ) : null}
        {radio && radio.max_fspl_db !== null ? (
          <KpiTile label={t("pathLoss")} value={formatNumber(radio.max_fspl_db, { decimals: 1 })} unit="dB" explanation={`${t("longestPath")} ${RADIO_NOTE}`} />
        ) : null}
        <KpiTile
          label={t("hiddenPatch")}
          value={result.largest_hidden_patch ? areaParts(result.largest_hidden_patch.area_m2, units) : t("none")}
          explanation={
            result.largest_hidden_patch
              ? t("hiddenPatchNote", { coord: formatCoord(result.largest_hidden_patch.lon, result.largest_hidden_patch.lat) })
              : t("allSeen")
          }
        />
        {result.route ? (
          <KpiTile
            label={t("longestSeen")}
            value={lengthParts(result.route.max_continuous_visible_m, units)}
            explanation={t("routeSeen", {
              pct: formatPercent(result.route.visible_pct, { maximumFractionDigits: 1 }),
              length: formatLength(result.route.length_m, units),
            })}
          />
        ) : null}
        <KpiTile
          label={t("guidance")}
          value={lengthParts(g.guidance_m, units)}
          explanation={t("guidanceNote", {
            basis: g.basis === "easa_alos_dlos" ? t("easaBasis") : t("caaBasis"),
            pct: formatPercent(result.beyond_guidance_pct, { maximumFractionDigits: 1 }),
          })}
        />
      </KpiGrid>
      <DemCaveat dem={result.dem} />

      <ModuleSection title={t("observersTitle", { count: result.observers.length })}>
        <ObserversTable result={result} />
      </ModuleSection>

      <RadioSection key={analysis.id} analysis={analysis} result={result} />
      <RouteSection result={result} />

      <ModuleSection title={t("method")}>
        <p className="text-sm">{result.method}</p>
        <p className="text-xs text-fg-muted">
          {[
            `${t(result.grid.coarsened ? "gridCoarsened" : "grid", {
              cols: formatNumber(result.grid.cols),
              rows: formatNumber(result.grid.rows),
              size: formatLength(result.grid.grid_m, units),
              requested: formatLength(result.grid.requested_grid_m, units),
            })}, ${t("areaCells", { count: result.grid.area_cells })}`,
            result.grid.dem_resolution_m
              ? t("terrainAt", { source: result.grid.dem_source, resolution: formatLength(result.grid.dem_resolution_m, units) })
              : t("terrain", { source: result.grid.dem_source }),
            result.grid.obstacles_used > 0 ? t("obstaclesRaised", { count: result.grid.obstacles_used }) : null,
          ]
            .filter(Boolean)
            .join("; ")}.
        </p>
        <p className="text-xs text-fg-muted">{t("vlosReference", { reference: g.reference })}</p>
      </ModuleSection>

      <IssueList issues={notes} />
      <Disclaimer text={result.disclaimer} />
    </div>
  );
}
