"use client";

/**
 * `/w/report`: the printable report of a dataset and / or an analysis (`?d=&a=`, at least one),
 * or the operation brief (`?mode=brief`, brief-view.tsx). Interactive chrome carries
 * `data-print="hide"`.
 */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  Download,
  FileQuestion,
  FileStack,
  FileText,
  Loader2,
  Printer,
  Wrench,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { KpiGrid, KpiTile } from "@/components/ui/kpi-tile";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Progress } from "@/components/ui/progress";
import { Skeleton, SkeletonText } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AnalysisSummary, IssueList } from "@/components/report/analysis-summary";
import { AnalysisCsvItems, PACK_KINDS, analysisEnvelope, analysisGeojson } from "@/components/report/analysis-export";
import { BRIEF_MODE, briefHref } from "@/components/report/brief-href";
import { briefLinkHref, findBriefLink } from "@/lib/brief-links";
import { ExportItem, useExportSaver } from "@/components/report/export-items";
import { GeometrySvg } from "@/components/report/geometry-svg";
import { MAX_LAYER_FEATURES, buildMapLayers } from "@/components/report/map-layers";
import { DATA_ATTRIBUTIONS, DISCLAIMER } from "@/components/layout/site-footer";
import { FileStatusBadge } from "@/components/upload/recent-datasets";
import { analysisKindLabel } from "@/components/workspace/analysis-runner";
import {
  ApiError,
  DEMO_MODE,
  analysisExportUrl,
  fileExportUrl,
  getMeasurements,
} from "@/lib/api";
import { MEASUREMENT_STATUS_LABEL } from "@/lib/colors";
import {
  areaParts,
  formatArea,
  formatBytes,
  formatDate,
  formatDuration,
  formatLength,
  formatNumber,
  formatPercent,
  lengthParts,
} from "@/lib/format";
import { measurementsToCsv } from "@/lib/csv";
import { ANALYSIS_EXPORT_LABEL, FILE_EXPORT_LABEL, crsSourceLabel, fileTypeLabel } from "@/lib/labels";
import { moduleForKind } from "@/lib/modules";
import { queryKeys, useAnalyses, useAnalysis, useFeatures, useFile, useMeta, useMyDatasetAnalysisIds } from "@/lib/queries";
import { useUnits, type Units } from "@/lib/store";
import type {
  AnalysisInfo,
  DatasetFeatureCollection,
  FileInfo,
  MeasurementItem,
  MeasurementTotals,
} from "@/lib/types";
import { isAnalysisActive } from "@/lib/types";
import { useWorkspaceParams, workspaceHref } from "@/lib/url-state";
import { cn, downloadBlob } from "@/lib/utils";
import { BriefView } from "./brief-view";

const MEASUREMENT_PAGE = 100;
const MEASUREMENT_MAX = 2000;

interface AllMeasurements {
  items: MeasurementItem[];
  total: number;
  totals: MeasurementTotals | null;
}

/** Every measurement of a dataset (paged requests), capped at MEASUREMENT_MAX rows. */
function useAllMeasurements(id: string | null, enabled: boolean) {
  return useQuery<AllMeasurements, ApiError>({
    queryKey: [...queryKeys.measurements(id ?? "", { limit: MEASUREMENT_PAGE }), "all"],
    queryFn: async ({ signal }) => {
      const items: MeasurementItem[] = [];
      let total = Number.POSITIVE_INFINITY;
      let totals: MeasurementTotals | null = null;
      let offset = 0;
      while (offset < total && items.length < MEASUREMENT_MAX) {
        const page = await getMeasurements(id as string, { limit: MEASUREMENT_PAGE, offset }, signal);
        items.push(...page.items);
        total = page.total;
        totals = page.totals;
        if (page.items.length === 0) break;
        offset += page.items.length;
      }
      return { items, total: Number.isFinite(total) ? total : items.length, totals };
    },
    enabled: Boolean(id) && enabled,
    staleTime: Infinity,
  });
}

function baseName(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return (dot > 0 ? filename.slice(0, dot) : filename).replace(/[^\w.-]+/g, "_");
}

interface ExportEntry {
  key: string;
  label: string;
  description: string;
  /** the saved file's name (with an API link, only if the API gives none) */
  name: string;
  href?: string | null;
  /** built in the browser instead (the demo); left out, the entry is shown disabled */
  build?: () => void;
}

/** Dataset and analysis downloads in one menu, named as in the workspace Export menu. */
function ExportMenu({
  file,
  analysis,
  features,
  measurements,
}: {
  file: FileInfo | null;
  analysis: AnalysisInfo | null;
  features: DatasetFeatureCollection | null;
  measurements: readonly MeasurementItem[] | null;
}) {
  const t = useTranslations("report");
  const [open, setOpen] = useState(false);
  const meta = useMeta().data;
  const saver = useExportSaver();
  const name = file ? baseName(file.filename) : "analysis";
  const entries: ExportEntry[] = [];

  if (file?.status === "COMPLETED") {
    if (DEMO_MODE) {
      entries.push(
        {
          key: "file-csv",
          ...FILE_EXPORT_LABEL.csv,
          name: `${name}-measurements.csv`,
          build: measurements ? () => downloadBlob(measurementsToCsv(measurements), `${name}-measurements.csv`, "text/csv") : undefined,
        },
        {
          key: "file-geojson",
          ...FILE_EXPORT_LABEL.geojson,
          name: `${name}.geojson`,
          build: features ? () => downloadBlob(JSON.stringify(features), `${name}.geojson`, "application/geo+json") : undefined,
        },
      );
    } else {
      (["csv", "geojson", "kml"] as const).forEach((fmt) => {
        const href = fileExportUrl(file.id, fmt);
        if (href) entries.push({ key: `file-${fmt}`, ...FILE_EXPORT_LABEL[fmt], name: fmt === "csv" ? `${name}-measurements.csv` : `${name}.${fmt}`, href });
      });
    }
  }

  const completedAnalysis = analysis?.status === "COMPLETED" ? analysis : null;
  if (completedAnalysis) {
    const base = `${name}-${completedAnalysis.kind}`;
    if (DEMO_MODE) {
      // Built in the browser with the API's shape: the envelope, and every layer with H3 cells as polygons.
      entries.push(
        {
          key: "analysis-json",
          ...ANALYSIS_EXPORT_LABEL.json,
          name: `${base}.json`,
          build: () => downloadBlob(JSON.stringify(analysisEnvelope(completedAnalysis, meta), null, 2), `${base}.json`, "application/json"),
        },
        {
          key: "analysis-geojson",
          ...ANALYSIS_EXPORT_LABEL.geojson,
          name: `${base}.geojson`,
          build: () => downloadBlob(JSON.stringify(analysisGeojson(completedAnalysis, base)), `${base}.geojson`, "application/geo+json"),
        },
        {
          key: "analysis-kml",
          ...ANALYSIS_EXPORT_LABEL.kml,
          description: t("export.needsApi"),
          name: `${base}.kml`,
        },
      );
    } else {
      (["json", "geojson", "kml"] as const).forEach((fmt) => {
        const href = analysisExportUrl(completedAnalysis.id, fmt);
        if (href) entries.push({ key: `analysis-${fmt}`, ...ANALYSIS_EXPORT_LABEL[fmt], name: `${base}.${fmt}`, href });
      });
    }
  }

  if (entries.length === 0) return null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="secondary">
          <Download aria-hidden />
          {t("export.button")}
          <ChevronDown aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[min(75vh,36rem)] w-80 overflow-y-auto p-1">
        <ul aria-label={t("view.exportFormats")} className="flex flex-col">
          {entries.map((entry) => (
            <li key={entry.key}>
              <ExportItem
                saver={saver}
                id={entry.key}
                href={entry.href}
                build={entry.build}
                name={entry.name}
                icon={<Download aria-hidden className="size-4 text-fg-muted" />}
                label={entry.label}
                description={entry.description}
              />
            </li>
          ))}
          {completedAnalysis && !DEMO_MODE ? (
            <>
              <li className="mt-1 border-t border-border px-2 pb-0.5 pt-1.5 text-xs font-medium text-fg-muted">{t("view.analysisCsvTables")}</li>
              {open ? <AnalysisCsvItems analysis={completedAnalysis} base={`${name}-${completedAnalysis.kind}`} saver={saver} /> : null}
            </>
          ) : null}
          {completedAnalysis ? (
            <li className="mt-1 border-t border-border pt-1">
              <Link
                href={briefHref(file?.id ?? completedAnalysis.dataset_id, completedAnalysis.id)}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm font-medium text-fg no-underline hover:bg-surface pointer-coarse:min-h-11"
              >
                <FileStack aria-hidden className="size-4 text-fg-muted" />
                {t("view.createBrief")}
              </Link>
            </li>
          ) : null}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function DatasetSummary({ file }: { file: FileInfo }) {
  const units = useUnits();
  const t = useTranslations("report.view");
  const totals = file.totals;
  const source = crsSourceLabel(file.crs_source);
  return (
    <div className="space-y-3">
      <KpiGrid label={t("datasetSummary")}>
        <KpiTile label={t("features")} value={formatNumber(file.feature_count)} explanation={t("layerCount", { count: file.layer_count })} />
        <KpiTile
          label={t("crs")}
          value={file.crs ?? t("unknown")}
          explanation={source ? t("crsFrom", { source }) : t("notDetected")}
          tone={file.crs ? "neutral" : "warn"}
          toneLabel={t("notMeasuredTone")}
        />
        <KpiTile label={t("file")} value={fileTypeLabel(file.file_type) ?? "—"} explanation={formatBytes(file.size_bytes)} />
        <KpiTile
          label={t("measured")}
          value={formatNumber(totals?.measured ?? null)}
          explanation={
            totals
              ? t("measuredDetail", {
                  notApplicable: String(totals.not_applicable),
                  notMeasured: String(totals.unsupported + totals.skipped + totals.error),
                })
              : undefined
          }
        />
        <KpiTile
          label={t("totalArea")}
          value={areaParts(totals?.area_m2 ?? null, units)}
          explanation={totals ? t("perimeterValue", { length: formatLength(totals.perimeter_m, units) }) : undefined}
        />
        <KpiTile
          label={t("totalLength")}
          value={lengthParts(totals?.length_m ?? null, units)}
          explanation={totals && totals.length_3d_m > 0 ? t("length3dValue", { length: formatLength(totals.length_3d_m, units) }) : undefined}
        />
      </KpiGrid>
      {file.layers.length > 0 ? (
        <p className="text-sm text-fg-muted">
          <span className="font-medium text-fg">{t("layersLabel")} </span>
          {file.layers.map((l) => `${l.name} (${l.feature_count})`).join(", ")}
        </p>
      ) : null}
      {file.issues.length > 0 ? <IssueList issues={file.issues} label={t("datasetIssues")} /> : null}
    </div>
  );
}

function StatusCell({ item }: { item: MeasurementItem }) {
  const t = useTranslations("report.view");
  const m = item.measurement;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {MEASUREMENT_STATUS_LABEL[m.status]}
      {m.repaired ? (
        <Badge variant="warn">
          <Wrench aria-hidden />
          {t("repaired")}
        </Badge>
      ) : null}
    </span>
  );
}

/** Below 768 px (screen only): one card per feature, with the numbers first (PLAN: tables become cards). */
function MeasurementCards({ items, totals, units }: { items: readonly MeasurementItem[]; totals: MeasurementTotals | null; units: Units }) {
  const t = useTranslations("report.view");
  return (
    <div className="space-y-2 md:hidden print:hidden">
      <ul className="space-y-2" aria-label={t("measurementsPerFeature")}>
        {items.map((i) => {
          const m = i.measurement;
          const values: [string, string][] = [];
          if (m.area_m2 !== null) values.push([t("area"), formatArea(m.area_m2, units)]);
          if (m.perimeter_m !== null) values.push([t("perimeter"), formatLength(m.perimeter_m, units)]);
          if (m.length_m !== null) values.push([t("length"), formatLength(m.length_m, units)]);
          if (m.length_3d_m !== null) values.push([t("length3d"), formatLength(m.length_3d_m, units)]);
          if (m.deviation_pct !== null) values.push([t("geodesicDelta"), formatPercent(m.deviation_pct, { maximumFractionDigits: 4 })]);
          return (
            <li key={i.feature_index} className="rounded border border-border bg-surface p-3 text-xs">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <p className="min-w-0 break-words text-sm font-medium">
                  <span className="num mr-1.5 text-xs font-normal text-fg-muted">{t("featureNumber", { index: String(i.feature_index) })}</span>
                  {i.name ?? t("unnamed")}
                </p>
                <StatusCell item={i} />
              </div>
              {m.reason ? <p className="mt-1 text-fg-muted">{m.reason}</p> : null}
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5">
                {values.map(([label, value]) => (
                  <div key={label} className="min-w-0">
                    <dt className="text-fg-muted">{label}</dt>
                    <dd className="num break-words text-fg">{value}</dd>
                  </div>
                ))}
                <div className="min-w-0">
                  <dt className="text-fg-muted">{t("type")}</dt>
                  <dd className="break-words text-fg">{i.geometry_type}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-fg-muted">{t("layer")}</dt>
                  <dd className="break-words text-fg">{i.layer}</dd>
                </div>
              </dl>
            </li>
          );
        })}
      </ul>
      {totals ? (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded border border-border bg-elevated p-3 text-xs">
          <div className="col-span-2 font-medium text-fg">
            <dt className="inline">{t("totalsLabel")} </dt>
            <dd className="inline">
              {t("measuredOf", { measured: formatNumber(totals.measured), total: formatNumber(totals.feature_count) })}
            </dd>
          </div>
          {(
            [
              [t("area"), formatArea(totals.area_m2, units)],
              [t("perimeter"), formatLength(totals.perimeter_m, units)],
              [t("length"), formatLength(totals.length_m, units)],
              [t("length3d"), formatLength(totals.length_3d_m, units)],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-fg-muted">{label}</dt>
              <dd className="num break-words text-fg">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

function MeasurementsTable({ data }: { data: AllMeasurements }) {
  const units = useUnits();
  const t = useTranslations("report.view");
  const { items, total, totals } = data;
  return (
    <div className="space-y-1">
      <MeasurementCards items={items} totals={totals} units={units} />
      <Table className="text-xs" containerClassName="hidden md:block print:block">
        <caption className="sr-only">{t("measurementsPerFeature")}</caption>
        <TableHeader>
          <TableRow>
            <TableHead className="text-right">{t("number")}</TableHead>
            <TableHead>{t("name")}</TableHead>
            <TableHead>{t("status")}</TableHead>
            <TableHead className="text-right">{t("area")}</TableHead>
            <TableHead className="text-right">{t("perimeter")}</TableHead>
            <TableHead className="text-right">{t("length")}</TableHead>
            <TableHead className="text-right">{t("length3d")}</TableHead>
            <TableHead className="text-right">{t("geodesicDelta")}</TableHead>
            <TableHead>{t("type")}</TableHead>
            <TableHead>{t("layer")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((i) => {
            const m = i.measurement;
            return (
              <TableRow key={i.feature_index}>
                <TableCell className="num text-right">{i.feature_index}</TableCell>
                <TableCell className="max-w-[16rem]">
                  <span className="block truncate">{i.name ?? t("unnamed")}</span>
                  {m.reason ? <span className="block text-fg-muted">{m.reason}</span> : null}
                </TableCell>
                <TableCell>
                  <StatusCell item={i} />
                </TableCell>
                <TableCell className="num whitespace-nowrap text-right">{formatArea(m.area_m2, units)}</TableCell>
                <TableCell className="num whitespace-nowrap text-right">{formatLength(m.perimeter_m, units)}</TableCell>
                <TableCell className="num whitespace-nowrap text-right">{formatLength(m.length_m, units)}</TableCell>
                <TableCell className="num whitespace-nowrap text-right">{formatLength(m.length_3d_m, units)}</TableCell>
                <TableCell className="num whitespace-nowrap text-right">
                  {formatPercent(m.deviation_pct, { maximumFractionDigits: 4 })}
                </TableCell>
                <TableCell>{i.geometry_type}</TableCell>
                <TableCell className="max-w-[10rem] truncate">{i.layer}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
        {totals ? (
          <TableFooter>
            <TableRow>
              <TableHead scope="row" colSpan={3} className="text-fg">
                {t("totalsRow", { measured: formatNumber(totals.measured), total: formatNumber(totals.feature_count) })}
              </TableHead>
              <TableCell className="num whitespace-nowrap text-right">{formatArea(totals.area_m2, units)}</TableCell>
              <TableCell className="num whitespace-nowrap text-right">{formatLength(totals.perimeter_m, units)}</TableCell>
              <TableCell className="num whitespace-nowrap text-right">{formatLength(totals.length_m, units)}</TableCell>
              <TableCell className="num whitespace-nowrap text-right">{formatLength(totals.length_3d_m, units)}</TableCell>
              <TableCell colSpan={3} />
            </TableRow>
          </TableFooter>
        ) : null}
      </Table>
      {total > items.length ? (
        <p className="text-xs text-fg-muted">
          {t("showingFirst", { shown: formatNumber(items.length), total: formatNumber(total) })}
        </p>
      ) : null}
      <p className="text-xs text-fg-muted">{t("methodNote")}</p>
    </div>
  );
}

function AnalysisSection({ analysis, datasetId }: { analysis: AnalysisInfo; datasetId: string | null }) {
  const units = useUnits();
  const t = useTranslations("report.view");
  const active = isAnalysisActive(analysis.status);
  return (
    <section aria-labelledby="report-analysis" className="print-break-before space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="report-analysis" className="text-lg font-semibold">
          {analysisKindLabel(analysis.kind)}
        </h2>
        <p className="num text-xs text-fg-muted">
          {analysis.finished_at
            ? t("finished", { date: formatDate(analysis.finished_at, { withTime: true }) })
            : t("created", { date: formatDate(analysis.created_at, { withTime: true }) })}
          {analysis.duration_ms !== null ? ` · ${formatDuration(analysis.duration_ms / 1000)}` : ""}
          {analysis.datapack && PACK_KINDS.has(analysis.kind) ? ` · ${t("dataPack", { name: analysis.datapack })}` : ""}
          {analysis.backend ? ` · ${analysis.backend === "cpp" ? t("nativeKernel") : t("python")}` : ""}
        </p>
      </div>

      {datasetId && analysis.dataset_id && analysis.dataset_id !== datasetId ? (
        <Alert variant="warn">
          <AlertTitle>{t("differentDatasetTitle")}</AlertTitle>
          <AlertDescription>{t("differentDataset")}</AlertDescription>
        </Alert>
      ) : null}

      {analysis.datapack_synthetic && PACK_KINDS.has(analysis.kind) ? (
        <Alert variant="warn">
          <AlertTitle>{t("syntheticTitle")}</AlertTitle>
          <AlertDescription>{t("synthetic")}</AlertDescription>
        </Alert>
      ) : null}

      {active ? (
        <div className="space-y-2 rounded border border-border p-4" aria-busy="true">
          <p className="flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin text-accent motion-reduce:animate-none" aria-hidden />
            {analysis.status === "PENDING" ? t("queued") : analysis.stage ? t("runningStage", { stage: analysis.stage }) : t("running")}
          </p>
          <Progress value={analysis.progress * 100} label={t("analysisProgress")} />
          <p className="text-xs text-fg-muted">{t("updatesWhenDone")}</p>
        </div>
      ) : analysis.status === "FAILED" || analysis.status === "CANCELLED" ? (
        <ErrorState error={analysis.error ?? { code: "cancelled", message: t("cancelled") }} />
      ) : (
        <AnalysisSummary analysis={analysis} units={units} />
      )}
    </section>
  );
}

function AnalysesPicker({ datasetId }: { datasetId: string }) {
  const t = useTranslations("report.view");
  const mine = useMyDatasetAnalysisIds(datasetId);
  const analyses = useAnalyses(datasetId, { ids: mine });
  const items = analyses.data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="report-analyses" className="space-y-2" data-print="hide">
      <h2 id="report-analyses" className="text-lg font-semibold">
        {t("addAnalysis")}
      </h2>
      <ul className="divide-y divide-border rounded border border-border">
        {items.map((a) => (
          <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
            <span className="flex items-center gap-2">
              {a.status === "COMPLETED" ? <CheckCircle2 className="size-4 text-ok" aria-hidden /> : null}
              <span className="font-medium">{analysisKindLabel(a.kind)}</span>
              <span className="num text-xs text-fg-muted">{formatDate(a.created_at, { withTime: true })}</span>
            </span>
            {a.status === "COMPLETED" ? (
              <Link
                href={workspaceHref({ datasetId, analysisId: a.id }, "/w/report")}
                className="text-accent-text underline-offset-4 hover:underline"
              >
                {t("include")}
                <span className="sr-only">
                  {" "}
                  {t("includeWhat", { kind: analysisKindLabel(a.kind), date: formatDate(a.created_at, { withTime: true }) })}
                </span>
              </Link>
            ) : (
              <span className="text-xs text-fg-muted">{a.status.toLowerCase()}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Each mode mounts only while shown, so the report's queries do not run behind the brief. */
/**
 * `?brief=<sha256>`, the link FlightMD puts on a report planned with a brief: opens the brief
 * this browser made with that hash. The API keeps no briefs, so elsewhere it can only say so.
 */
function BriefByHash({ sha256 }: { sha256: string }) {
  const t = useTranslations("report.view");
  const router = useRouter();
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    const link = findBriefLink(sha256);
    if (link) router.replace(briefLinkHref(link));
    else setMissing(true);
  }, [sha256, router]);

  if (!missing) {
    return (
      <p role="status" className="text-sm text-fg-muted">
        {t("lookingForBrief")}
      </p>
    );
  }
  const valid = /^[0-9a-f]{64}$/i.test(sha256);
  return (
    <section aria-labelledby="brief-missing" className="max-w-2xl space-y-3">
      <h1 id="brief-missing" className="text-xl font-semibold text-fg">
        {valid ? t("briefNotHere") : t("notBriefHash")}
      </h1>
      <p className="text-sm text-fg">{t("briefNotKept")}</p>
      <p className="break-all font-mono text-xs text-fg-muted">{t("sha256", { hash: sha256 })}</p>
      <Button variant="outline" size="sm" asChild>
        <Link href="/w">{t("openWorkspace")}</Link>
      </Button>
    </section>
  );
}

export function ReportView() {
  const { datasetId: datasetParam, analysisId } = useWorkspaceParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const t = useTranslations("report.view");
  const mode = searchParams.get("mode") === BRIEF_MODE ? "brief" : "report";
  const analysis = useAnalysis(analysisId);
  const datasetId = datasetParam ?? analysis.data?.dataset_id ?? null;
  const backHref = workspaceHref({
    datasetId,
    analysisId,
    module: analysis.data ? moduleForKind(analysis.data.kind) : null,
  });

  const setMode = (next: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (next === "brief") params.set("mode", BRIEF_MODE);
    else params.delete("mode");
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const briefHash = searchParams.get("brief");
  if (briefHash) return <BriefByHash sha256={briefHash} />;

  return (
    <Tabs value={mode} onValueChange={setMode} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2" data-print="hide">
        <Button variant="ghost" size="sm" asChild>
          <Link href={backHref}>
            <ArrowLeft aria-hidden />
            {t("backToWorkspace")}
          </Link>
        </Button>
        <TabsList aria-label={t("modes")}>
          <TabsTrigger value="report">
            <FileText aria-hidden />
            {t("report")}
          </TabsTrigger>
          <TabsTrigger value="brief">
            <FileStack aria-hidden />
            {t("brief")}
          </TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="report" className="mt-0">
        <ReportBody datasetParam={datasetParam} analysisId={analysisId} />
      </TabsContent>
      {/* No margin on paper: the brief's one-page fit is measured for the sheet alone. */}
      <TabsContent value="brief" className="mt-0 print:!mt-0">
        <BriefView datasetId={datasetId} analysisId={analysisId} />
      </TabsContent>
    </Tabs>
  );
}

function ReportBody({ datasetParam, analysisId }: { datasetParam: string | null; analysisId: string | null }) {
  const units = useUnits();
  const t = useTranslations("report.view");
  const [generatedAt, setGeneratedAt] = useState<string | null>(null);

  const analysis = useAnalysis(analysisId);
  const datasetId = datasetParam ?? analysis.data?.dataset_id ?? null;
  const file = useFile(datasetId);
  const completed = file.data?.status === "COMPLETED";
  const features = useFeatures(datasetId, { enabled: completed });
  const measurements = useAllMeasurements(datasetId, completed);

  useEffect(() => {
    setGeneratedAt(formatDate(new Date(), { withTime: true }));
  }, []);

  const { layers: mapLayers, skipped } = useMemo(
    () => buildMapLayers(features.data ?? null, analysis.data ?? null),
    [features.data, analysis.data],
  );

  if (!datasetParam && !analysisId) {
    return (
      <EmptyState
        icon={<FileQuestion />}
        title={t("nothingTitle")}
        headingLevel="h1"
        description={t("nothing")}
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Button asChild>
              <Link href="/w">{t("goToWorkspace")}</Link>
            </Button>
            <Button asChild variant="secondary">
              <Link href={briefHref()}>{t("createABrief")}</Link>
            </Button>
          </div>
        }
      />
    );
  }

  const fileInfo = file.data ?? null;
  const analysisInfo = analysis.data ?? null;
  const title = fileInfo?.filename ?? (analysisInfo ? analysisKindLabel(analysisInfo.kind) : t("report"));

  return (
    <article className="space-y-8" aria-labelledby="report-title">
      <div className="flex flex-wrap items-center justify-end gap-2" data-print="hide">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => window.print()}>
            <Printer aria-hidden />
            {t("print")}
          </Button>
          <ExportMenu
            file={fileInfo}
            analysis={analysisInfo}
            features={features.data ?? null}
            measurements={measurements.data?.items ?? null}
          />
        </div>
      </div>

      <header className="space-y-2 border-b border-border pb-4">
        <p className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-fg-muted">
          <FileText className="size-3.5" aria-hidden />
          {t("airbriefReport")}
        </p>
        <h1 id="report-title" className="break-words text-2xl font-semibold tracking-tight">
          {file.isPending && datasetId ? t("loadingReport") : title}
        </h1>
        <p className="num flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-muted">
          {generatedAt ? <span>{t("generated", { date: generatedAt })}</span> : null}
          {datasetId ? <span className="break-all">{t("datasetId", { id: datasetId })}</span> : null}
          {analysisId ? <span className="break-all">{t("analysisId", { id: analysisId })}</span> : null}
          <span>{t("units", { units })}</span>
        </p>
      </header>

      {datasetId ? (
        <section aria-labelledby="report-dataset" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="report-dataset" className="text-lg font-semibold">
              {t("dataset")}
            </h2>
            {fileInfo ? <FileStatusBadge status={fileInfo.status} file={fileInfo} /> : null}
          </div>
          {file.isPending ? (
            <div aria-busy="true">
              <span className="sr-only" role="status">
                {t("loadingDataset")}
              </span>
              <SkeletonText lines={4} />
            </div>
          ) : file.isError ? (
            <ErrorState
              error={file.error}
              onRetry={() => void file.refetch()}
              retrying={file.isFetching}
              actions={
                <Button size="sm" variant="ghost" asChild>
                  <Link href="/w">{t("backToDatasets")}</Link>
                </Button>
              }
            />
          ) : fileInfo?.status === "FAILED" ? (
            <ErrorState error={fileInfo.error ?? t("processingFailed")} title={t("couldNotProcess", { filename: fileInfo.filename })} />
          ) : fileInfo && !completed ? (
            <Alert variant="info" icon={<Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}>
              <AlertTitle>{t("stillProcessingTitle")}</AlertTitle>
              <AlertDescription>{t("stillProcessing")}</AlertDescription>
            </Alert>
          ) : fileInfo ? (
            <DatasetSummary file={fileInfo} />
          ) : null}
        </section>
      ) : null}

      {(datasetId && completed) || analysisInfo?.status === "COMPLETED" ? (
        <section aria-labelledby="report-map" className="space-y-3">
          <h2 id="report-map" className="text-lg font-semibold">
            {t("overviewMap")}
          </h2>
          {features.isPending && completed ? (
            <Skeleton className="aspect-[16/9] w-full" />
          ) : features.isError ? (
            <ErrorState error={features.error} onRetry={() => void features.refetch()} compact />
          ) : (
            <GeometrySvg
              layers={mapLayers}
              units={units}
              title={
                analysisInfo
                  ? t("mapTitleWith", { title, kind: analysisKindLabel(analysisInfo.kind).toLowerCase() })
                  : t("mapTitle", { title })
              }
            />
          )}
          {skipped.length > 0 ? (
            <p className="text-xs text-fg-muted">
              {t("notDrawn", { max: formatNumber(MAX_LAYER_FEATURES), layers: skipped.join(", ") })}
            </p>
          ) : null}
        </section>
      ) : null}

      {datasetId && completed ? (
        <section aria-labelledby="report-measurements" className="space-y-3">
          <h2 id="report-measurements" className="text-lg font-semibold">
            {t("measurements")}
          </h2>
          {measurements.isPending ? (
            <div aria-busy="true">
              <span className="sr-only" role="status">
                {t("loadingMeasurements")}
              </span>
              <SkeletonText lines={6} />
            </div>
          ) : measurements.isError ? (
            <ErrorState error={measurements.error} onRetry={() => void measurements.refetch()} compact />
          ) : (
            <MeasurementsTable data={measurements.data} />
          )}
        </section>
      ) : null}

      {analysisId ? (
        analysis.isPending ? (
          <div aria-busy="true" className="space-y-3">
            <span className="sr-only" role="status">
              {t("loadingAnalysis")}
            </span>
            <Skeleton className="h-6 w-48" />
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="h-20" />
              ))}
            </div>
          </div>
        ) : analysis.isError ? (
          <ErrorState error={analysis.error} onRetry={() => void analysis.refetch()} retrying={analysis.isFetching} />
        ) : (
          <AnalysisSection analysis={analysis.data} datasetId={datasetParam} />
        )
      ) : datasetId && completed ? (
        <AnalysesPicker datasetId={datasetId} />
      ) : null}

      <section aria-labelledby="report-disclaimers" className={cn("print-avoid-break space-y-2 border-t border-border pt-4 text-xs text-fg-muted")}>
        <h2 id="report-disclaimers" className="text-sm font-semibold text-fg">
          {t("disclaimers")}
        </h2>
        <p className="font-medium text-fg">{DISCLAIMER}.</p>
        <p>{t("airspaceNote")}</p>
        <ul className="space-y-0.5">
          {DATA_ATTRIBUTIONS.map((a) => (
            <li key={a.label}>
              {a.label}: {a.text}
            </li>
          ))}
        </ul>
        <p>{t("generatedBy")}</p>
      </section>
    </article>
  );
}
