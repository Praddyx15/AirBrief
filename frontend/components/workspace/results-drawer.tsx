"use client";

import * as React from "react";
import {
  Ban,
  BarChart3,
  ChevronDown,
  ChevronUp,
  GripHorizontal,
  History,
  PanelBottomClose,
  PanelBottomOpen,
  SlidersHorizontal,
  Table2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { AnalysisExportMenu } from "@/components/report/analysis-export";
import { formatDate, formatDuration, formatNumber, formatRelative } from "@/lib/format";
import { tr } from "@/lib/messages";
import { analysisParamsSummary, type ModuleDefinition } from "@/lib/modules";
import { useAddedByVisitor, useMeta } from "@/lib/queries";
import { DRAWER_MIN_HEIGHT, useUnits } from "@/lib/store";
import type { AnalysisInfo, AnalysisListItem, DatasetFeatureCollection, FeatureCollection, FileInfo } from "@/lib/types";
import { clamp, cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { IconButton } from "@/components/ui/icon-button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { analysisKindLabel } from "./analysis-runner";
import { AnalysisJobProgress } from "./job-progress";
import { RepairedMarker, featureRows, formatAreaCell, formatLengthCell, type FeatureRow } from "./layers-panel";
import { AnalysisStatusBadge, MeasurementStatusBadge, VisitorBadge } from "./status-badges";

export type DrawerTab = "results" | "layers" | "history";

const TAB_TRIGGERS: readonly { value: DrawerTab; icon: typeof BarChart3 }[] = [
  { value: "results", icon: BarChart3 },
  { value: "layers", icon: Table2 },
  { value: "history", icon: History },
];

/** A map layer that can be shown as a table. */
export interface LayerTableSource {
  id: string;
  label: string;
  kind: "dataset" | "result";
  collection: FeatureCollection | DatasetFeatureCollection | null;
}

const STEP = 32;
const PAGE_STEP = 160;
/** The map keeps at least this much height (px) and share of the space it shares with the drawer. */
const MAP_MIN_HEIGHT = 320;
const MAP_MIN_SHARE = 0.4;

/**
 * Tallest drawer that still leaves the map usable: measured from the column the drawer shares
 * with the map (its parent, minus the header), not from the window, so banners and short
 * screens are accounted for. The drawer always keeps a little room to resize.
 */
function useMaxDrawerHeight(ref: React.RefObject<HTMLElement | null>): number {
  const [max, setMax] = React.useState(560);
  React.useEffect(() => {
    const column = ref.current?.parentElement;
    if (!column) return;
    const update = () => {
      const header = column.querySelector<HTMLElement>(":scope > header");
      const shared = column.clientHeight - (header?.offsetHeight ?? 0);
      const mapMin = Math.max(MAP_MIN_HEIGHT, Math.round(shared * MAP_MIN_SHARE));
      setMax(Math.max(DRAWER_MIN_HEIGHT + 40, Math.min(Math.round(shared * 0.72), shared - mapMin)));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(column);
    return () => observer.disconnect();
  }, [ref]);
  return max;
}

/** "one_to_one" → "One to one", "buffer_m" → "Buffer m": readable table headers and values. */
function humanizeKey(key: string): string {
  const s = key.replace(/[_-]+/g, " ").trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : key;
}

/** Common unit suffixes of result properties, shown in the header instead of the key. */
const UNIT_SUFFIXES: readonly [string, string][] = [
  ["_per_km2", "per km²"],
  ["_m2", "m²"],
  ["_km2", "km²"],
  ["_km", "km"],
  ["_m", "m"],
  ["_ms", "m/s"],
  ["_kmh", "km/h"],
  ["_pct", "%"],
  ["_deg", "°"],
  ["_db", "dB"],
  ["_s", "s"],
  ["_min", "min"],
  ["_kg", "kg"],
];

function columnHeader(key: string): string {
  for (const [suffix, unit] of UNIT_SUFFIXES) {
    if (key.endsWith(suffix) && key.length > suffix.length) return `${humanizeKey(key.slice(0, -suffix.length))} (${unit})`;
  }
  return humanizeKey(key);
}

interface ResultRow {
  i: number;
  geometry: string;
  props: Record<string, unknown>;
}

/** snake_case codes such as "one_to_one" (not names or ids, which have no underscores). */
const ENUM_VALUE = /^[a-z0-9]+(?:_[a-z0-9]+)+$/;

function cellText(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "number") return formatNumber(value, { maximumFractionDigits: 4 });
  if (typeof value === "boolean") return value ? tr("workspace.drawer.yes") : tr("workspace.drawer.no");
  if (typeof value === "string") return ENUM_VALUE.test(value) ? humanizeKey(value) : value;
  try {
    const s = JSON.stringify(value);
    return s.length > 80 ? `${s.slice(0, 80)}…` : s;
  } catch {
    return String(value);
  }
}

function sortable(value: unknown): string | number | boolean | null {
  if (typeof value === "number" || typeof value === "string" || typeof value === "boolean") return value;
  return value === null || value === undefined ? null : cellText(value);
}

function ResultLayerTable({ source }: { source: LayerTableSource }) {
  const t = useTranslations("workspace.drawer");
  const rows = React.useMemo<ResultRow[]>(
    () =>
      (source.collection?.features ?? []).map((f, i) => ({
        i,
        geometry: f.geometry?.type ?? t("none"),
        props: (f.properties ?? {}) as Record<string, unknown>,
      })),
    [source.collection, t],
  );
  const keys = React.useMemo(() => {
    const seen = new Set<string>();
    for (const r of rows.slice(0, 300)) for (const k of Object.keys(r.props)) seen.add(k);
    return [...seen].slice(0, 12);
  }, [rows]);
  const columns = React.useMemo<DataTableColumn<ResultRow>[]>(
    () => [
      { id: "#", header: "#", numeric: true, width: 56, cell: (r) => r.i + 1, sortValue: (r) => r.i },
      { id: "geometry", header: t("geometry"), cell: (r) => r.geometry, sortValue: (r) => r.geometry },
      ...keys.map<DataTableColumn<ResultRow>>((k, idx) => ({
        id: `p:${k}`,
        header: columnHeader(k),
        rowHeader: idx === 0,
        numeric: rows.some((r) => typeof r.props[k] === "number"),
        cell: (r) => <span className="block max-w-56 truncate">{cellText(r.props[k])}</span>,
        sortValue: (r) => sortable(r.props[k]),
      })),
    ],
    [keys, rows, t],
  );
  return (
    <DataTable
      data={rows}
      columns={columns}
      getRowId={(r) => r.i}
      caption={t("tableOf", { layer: source.label })}
      dense
      maxHeight="100%"
      className="min-h-0 flex-1"
      emptyState={<EmptyState compact title={t("emptyLayer")} />}
    />
  );
}

function DatasetLayerTable({
  collection,
  repaired,
  selected,
  onSelect,
  onHover,
}: {
  collection: DatasetFeatureCollection | null;
  repaired?: ReadonlySet<number>;
  selected: readonly number[];
  onSelect: (index: number) => void;
  onHover: (index: number | null) => void;
}) {
  const t = useTranslations("workspace.drawer");
  const units = useUnits();
  const rows = React.useMemo(() => featureRows(collection, repaired), [collection, repaired]);
  const columns = React.useMemo<DataTableColumn<FeatureRow>[]>(
    () => [
      { id: "index", header: "#", numeric: true, width: 56, cell: (r) => r.index, sortValue: (r) => r.index },
      { id: "name", header: t("name"), rowHeader: true, cell: (r) => <span className="block max-w-56 truncate">{r.name}</span>, sortValue: (r) => r.name },
      { id: "layer", header: t("layer"), cell: (r) => r.layer, sortValue: (r) => r.layer },
      { id: "type", header: t("type"), cell: (r) => r.type, sortValue: (r) => r.type },
      {
        id: "status",
        header: t("status"),
        cell: (r) => (
          <span className="inline-flex items-center gap-1.5">
            <MeasurementStatusBadge status={r.status} />
            {r.repaired ? <RepairedMarker /> : null}
          </span>
        ),
        sortValue: (r) => r.status,
      },
      { id: "area", header: t("area"), numeric: true, cell: (r) => formatAreaCell(r.area, units), sortValue: (r) => r.area },
      { id: "length", header: t("length"), numeric: true, cell: (r) => formatLengthCell(r.length, units), sortValue: (r) => r.length },
      { id: "map", header: t("onMap"), cell: (r) => (r.hasGeometry ? t("yes") : t("noCrs")), sortValue: (r) => r.hasGeometry },
    ],
    [units, t],
  );
  return (
    <DataTable
      data={rows}
      columns={columns}
      getRowId={(r) => r.index}
      caption={t("datasetCaption")}
      onRowClick={(r) => onSelect(r.index)}
      onRowHover={(r) => onHover(r?.index ?? null)}
      selectedRowIds={selected}
      getRowLabel={(r) => t("selectRow", { name: r.name })}
      dense
      maxHeight="100%"
      className="min-h-0 flex-1"
      emptyState={<EmptyState compact title={t("noFeatures")} />}
    />
  );
}

export interface ResultsDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  height: number;
  onHeightChange: (height: number) => void;
  module: ModuleDefinition;
  /** the URL analysis when it belongs to `module` */
  analysis: AnalysisInfo | null;
  /** loading the URL analysis failed */
  analysisError?: unknown;
  onRetryAnalysis?: () => void;
  datasetId: string | null;
  file: FileInfo | null;
  tab: DrawerTab;
  onTabChange: (tab: DrawerTab) => void;
  layerTables: readonly LayerTableSource[];
  layerTableId: string | null;
  onLayerTableChange: (id: string) => void;
  selectedFeatures: readonly number[];
  /** indices of features whose geometry was repaired (marked in the dataset table) */
  repairedFeatures?: ReadonlySet<number>;
  onSelectFeature: (index: number) => void;
  onHoverFeature: (index: number | null) => void;
  history: readonly AnalysisListItem[];
  historyLoading?: boolean;
  onOpenAnalysis: (analysis: AnalysisListItem) => void;
  onCancelAnalysis?: (analysis: AnalysisInfo) => void;
  cancelling?: boolean;
  /** open the inspector and move focus to the module form (offered in the empty states) */
  onEditParameters?: () => void;
  /** also offer "Edit parameters" in the tab bar (tablets, where the inspector closes while a job runs) */
  editParametersInBar?: boolean;
  className?: string;
}

function EditParametersButton({ onClick, className }: { onClick: () => void; className?: string }) {
  const t = useTranslations("workspace.drawer");
  return (
    <Button size="sm" variant="secondary" onClick={onClick} className={className}>
      <SlidersHorizontal aria-hidden />
      {t("editParameters")}
    </Button>
  );
}

/** Resizable bottom drawer: module results, every layer as a table, and the analysis history. */
export function ResultsDrawer({
  open,
  onOpenChange,
  height,
  onHeightChange,
  module,
  analysis,
  analysisError,
  onRetryAnalysis,
  datasetId,
  file,
  tab,
  onTabChange,
  layerTables,
  layerTableId,
  onLayerTableChange,
  selectedFeatures,
  repairedFeatures,
  onSelectFeature,
  onHoverFeature,
  history,
  historyLoading = false,
  onOpenAnalysis,
  onCancelAnalysis,
  cancelling = false,
  onEditParameters,
  editParametersInBar = false,
  className,
}: ResultsDrawerProps) {
  const t = useTranslations("workspace.drawer");
  const sectionRef = React.useRef<HTMLElement>(null);
  const maxHeight = useMaxDrawerHeight(sectionRef);
  const h = clamp(height, DRAWER_MIN_HEIGHT, maxHeight);
  const drag = React.useRef<{ startY: number; startH: number; pointerId: number } | null>(null);
  const tabsId = React.useId();

  const setH = (next: number) => onHeightChange(clamp(Math.round(next), DRAWER_MIN_HEIGHT, maxHeight));

  const onSeparatorKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null;
    if (e.key === "ArrowUp") next = h + STEP;
    else if (e.key === "ArrowDown") next = h - STEP;
    else if (e.key === "PageUp") next = h + PAGE_STEP;
    else if (e.key === "PageDown") next = h - PAGE_STEP;
    else if (e.key === "Home") next = DRAWER_MIN_HEIGHT;
    else if (e.key === "End") next = maxHeight;
    if (next !== null) {
      e.preventDefault();
      setH(next);
    }
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { startY: e.clientY, startH: h, pointerId: e.pointerId };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    setH(d.startH + (d.startY - e.clientY));
  };
  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId === e.pointerId) {
      drag.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const Results = module.Results;
  const showsAnalysisModule = module.kinds.length > 0;
  const activeTable = layerTables.find((table) => table.id === layerTableId) ?? layerTables[0] ?? null;

  let resultsBody: React.ReactNode;
  /** whether the visible results panel already shows "Edit parameters" (its empty states) */
  let bodyOffersEdit = false;
  if (analysisError && showsAnalysisModule) {
    resultsBody = <ErrorState compact error={analysisError} onRetry={onRetryAnalysis} />;
  } else if (showsAnalysisModule && !analysis) {
    bodyOffersEdit = true;
    resultsBody = (
      <EmptyState
        compact
        icon={<BarChart3 />}
        title={t("noResults", { module: module.label.toLowerCase() })}
        description={t("noResultsBody")}
        action={onEditParameters ? <EditParametersButton onClick={onEditParameters} /> : undefined}
      />
    );
  } else if (analysis?.status === "CANCELLED") {
    bodyOffersEdit = true;
    resultsBody = (
      <EmptyState
        compact
        icon={<Ban />}
        title={t("cancelled")}
        description={t("cancelledBody")}
        action={onEditParameters ? <EditParametersButton onClick={onEditParameters} /> : undefined}
      />
    );
  } else if (Results) {
    resultsBody = <Results analysis={analysis} datasetId={datasetId} file={file} />;
  } else {
    resultsBody = <EmptyState compact title={t("noView")} />;
  }

  return (
    <section
      ref={sectionRef}
      id="results"
      tabIndex={-1}
      aria-label={t("region")}
      className={cn("relative z-drawer flex shrink-0 flex-col border-t border-border bg-surface outline-none", className)}
      style={open ? { height: h } : undefined}
    >
      {open ? (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label={t("resize")}
          aria-valuemin={DRAWER_MIN_HEIGHT}
          aria-valuemax={maxHeight}
          aria-valuenow={h}
          aria-valuetext={t("pixelsTall", { height: h })}
          tabIndex={0}
          onKeyDown={onSeparatorKey}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className="group absolute inset-x-0 -top-1.5 z-10 flex h-3 cursor-row-resize touch-none items-center justify-center"
        >
          <span className="flex h-3 w-12 items-center justify-center rounded-full border border-border bg-elevated text-fg-muted group-hover:text-fg group-focus-visible:text-fg">
            <GripHorizontal aria-hidden className="size-3.5" />
          </span>
        </div>
      ) : null}

      <Tabs
        value={tab}
        onValueChange={(v) => {
          if (v === "results" || v === "layers" || v === "history") {
            onTabChange(v);
            if (!open) onOpenChange(true);
          }
        }}
        className="flex min-h-0 flex-1 flex-col"
      >
        {/* Wraps instead of pushing the drawer controls off-screen when space runs out (a
            tablet with the status badge and "Edit parameters" in the bar). */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5">
          <TabsList aria-label={t("views")} id={tabsId} className="h-8">
            {TAB_TRIGGERS.map(({ value, icon: Icon }) => (
              <TabsTrigger
                key={value}
                value={value}
                // Radix reports no change for the selected tab, so a closed drawer opens on click
                // (Enter and Space click too). While closed, no tab looks selected.
                onClick={() => {
                  if (!open) onOpenChange(true);
                }}
                className={cn(
                  "text-xs",
                  !open && "data-[state=active]:bg-transparent data-[state=active]:text-fg-muted data-[state=active]:shadow-none",
                )}
              >
                <Icon aria-hidden />
                {value === "results"
                  ? module.kinds.length > 0
                    ? t("moduleResults", { module: module.label })
                    : t("measurements")
                  : t(`tabs.${value}`)}
              </TabsTrigger>
            ))}
          </TabsList>
          {analysis ? <AnalysisStatusBadge status={analysis.status} className="hidden md:inline-flex" /> : null}
          {/* Not twice on screen: the results panel's empty states carry their own. */}
          {editParametersInBar && onEditParameters && !(open && tab === "results" && bodyOffersEdit) ? (
            <EditParametersButton onClick={onEditParameters} />
          ) : null}
          {/* Every format of the analysis (JSON, GeoJSON, KML, CSV tables), from tablet width up. */}
          {analysis && analysis.status === "COMPLETED" ? (
            <AnalysisExportMenu
              analysis={analysis}
              baseName={(file?.filename ?? "airbrief").replace(/\.[^.]+$/, "").replace(/[^\w.-]+/g, "_")}
              variant="ghost"
              className="hidden md:inline-flex"
            />
          ) : null}
          <div className="ml-auto flex items-center gap-0.5">
            {open ? (
              <>
                    <IconButton label={t("taller")} icon={<ChevronUp />} size="icon-sm" onClick={() => setH(h + PAGE_STEP)} disabled={h >= maxHeight} />
                    <IconButton
                      label={t("shorter")}
                      icon={<ChevronDown />}
                      size="icon-sm"
                      onClick={() => setH(h - PAGE_STEP)}
                      disabled={h <= DRAWER_MIN_HEIGHT}
                    />
              </>
            ) : null}
            <IconButton
              label={open ? t("hide") : t("show")}
              icon={open ? <PanelBottomClose /> : <PanelBottomOpen />}
              size="icon-sm"
              aria-expanded={open}
              onClick={() => onOpenChange(!open)}
            />
          </div>
        </div>

        {/* The panels stay mounted while the drawer is closed (hidden and empty), so every tab's
            aria-controls points at an element that exists. */}
        <div className={open ? "flex min-h-0 flex-1 flex-col px-3 pb-2" : "hidden"}>
          <TabsContent value="results" className="mt-0 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto data-[state=inactive]:hidden">
            {open ? (
              <>
                {analysis && analysis.status !== "COMPLETED" ? (
                  analysis.status === "FAILED" ? (
                    <ErrorState
                      compact
                      error={analysis.error ?? t("analysisFailed")}
                      title={t("failed", { kind: analysisKindLabel(analysis.kind) })}
                    />
                  ) : (
                    <AnalysisJobProgress
                      compact
                      analysis={analysis}
                      onCancel={onCancelAnalysis ? () => onCancelAnalysis(analysis) : undefined}
                      cancelling={cancelling}
                    />
                  )
                ) : null}
                <div className="flex min-h-0 flex-1 flex-col">{resultsBody}</div>
              </>
            ) : null}
          </TabsContent>

          <TabsContent value="layers" className="mt-0 flex min-h-0 flex-1 flex-col gap-2 data-[state=inactive]:hidden">
            {open ? (
              <>
                {layerTables.length === 0 ? (
                  <EmptyState compact icon={<Table2 />} title={t("noLayers")} description={t("noLayersBody")} />
                ) : (
                  <>
                    <div className="flex items-center gap-2">
                      <Label htmlFor="drawer-layer-table" className="text-xs">
                        {t("layerLabel")}
                      </Label>
                      <Select value={activeTable?.id ?? ""} onValueChange={onLayerTableChange}>
                        <SelectTrigger id="drawer-layer-table" className="h-8 w-64 text-sm">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {layerTables.map((table) => (
                            <SelectItem key={table.id} value={table.id}>
                              {t("layerOption", {
                                layer: table.label,
                                count: formatNumber(table.collection?.features.length ?? 0),
                              })}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    {activeTable ? (
                      activeTable.kind === "dataset" ? (
                        <DatasetLayerTable
                          collection={activeTable.collection as DatasetFeatureCollection | null}
                          repaired={repairedFeatures}
                          selected={selectedFeatures}
                          onSelect={onSelectFeature}
                          onHover={onHoverFeature}
                        />
                      ) : (
                        <ResultLayerTable key={activeTable.id} source={activeTable} />
                      )
                    ) : null}
                  </>
                )}
              </>
            ) : null}
          </TabsContent>

          <TabsContent value="history" className="mt-0 flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden">
            {open ? (
              <>
                <HistoryTable history={history} loading={historyLoading} current={analysis?.id ?? null} onOpen={onOpenAnalysis} />
              </>
            ) : null}
          </TabsContent>
        </div>
      </Tabs>
    </section>
  );
}

function HistoryTable({
  history,
  loading,
  current,
  onOpen,
}: {
  history: readonly AnalysisListItem[];
  loading: boolean;
  current: string | null;
  onOpen: (analysis: AnalysisListItem) => void;
}) {
  const t = useTranslations("workspace.drawer");
  const units = useUnits();
  const cameras = useMeta().data?.cameras;
  const addedByVisitor = useAddedByVisitor();
  const columns = React.useMemo<DataTableColumn<AnalysisListItem>[]>(
    () => [
      {
        id: "kind",
        header: t("analysis"),
        rowHeader: true,
        // the badge wraps under the name w/ a narrow column (tablet drawer)
        cell: (a) =>
          addedByVisitor(a) ? (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              {analysisKindLabel(a.kind)}
              <VisitorBadge />
            </span>
          ) : (
            analysisKindLabel(a.kind)
          ),
        sortValue: (a) => analysisKindLabel(a.kind),
      },
      {
        // What tells repeated runs apart (height, camera, end points…).
        id: "params",
        header: t("parameters"),
        cell: (a) => {
          const summary = analysisParamsSummary(a, units, cameras);
          return summary ? (
            <span className="block max-w-72 truncate" title={summary}>
              {summary}
            </span>
          ) : (
            "—"
          );
        },
        sortValue: (a) => analysisParamsSummary(a, units, cameras),
      },
      { id: "status", header: t("status"), cell: (a) => <AnalysisStatusBadge status={a.status} />, sortValue: (a) => a.status },
      {
        id: "created",
        header: t("started"),
        cell: (a) => (
          <time dateTime={a.created_at} title={formatDate(a.created_at)}>
            {formatRelative(a.created_at)}
          </time>
        ),
        sortValue: (a) => a.created_at,
      },
      {
        id: "duration",
        header: t("duration"),
        numeric: true,
        cell: (a) => (a.duration_ms !== null ? formatDuration(a.duration_ms / 1000, { precise: true }) : "—"),
        sortValue: (a) => a.duration_ms,
      },
      {
        id: "features",
        header: t("features"),
        numeric: true,
        cell: (a) => (a.summary?.feature_count ? formatNumber(a.summary.feature_count) : t("all")),
        sortValue: (a) => a.summary?.feature_count ?? null,
      },
    ],
    [addedByVisitor, cameras, units, t],
  );
  return (
    <DataTable
      data={history}
      columns={columns}
      getRowId={(a) => a.id}
      caption={t("historyCaption")}
      onRowClick={(a) => onOpen(a)}
      selectedRowIds={current ? [current] : []}
      getRowLabel={(a) => {
        const summary = analysisParamsSummary(a, units, cameras);
        const kind = analysisKindLabel(a.kind);
        const when = formatRelative(a.created_at);
        if (addedByVisitor(a)) {
          return summary ? t("openRowSummaryVisitor", { kind, summary, when }) : t("openRowVisitor", { kind, when });
        }
        return summary ? t("openRowSummary", { kind, summary, when }) : t("openRow", { kind, when });
      }}
      initialSort={{ columnId: "created", direction: "desc" }}
      dense
      maxHeight="100%"
      className="min-h-0 flex-1"
      emptyState={
        <EmptyState
          compact
          icon={<History />}
          title={loading ? t("loadingAnalyses") : t("noAnalyses")}
          description={loading ? undefined : t("noAnalysesBody")}
        />
      }
    />
  );
}
