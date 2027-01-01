"use client";

/**
 * Brief mode of `/w/report` (`?mode=brief`): pick analyses, describe the operation, create the
 * brief (`POST /api/briefs/`) and print it on one A4 page. The static demo merges pre-built
 * one-analysis briefs in the browser (lib/brief-demo.ts); only the bundle needs the API.
 */

import * as React from "react";
import { AlertTriangle, CheckCircle2, Download, FileJson, FileStack, Loader2, MapPin, Printer, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toaster";
import { BriefSheet } from "@/components/report/brief-sheet";
import { CopyButton } from "@/components/layout/copy-button";
import { rememberBrief } from "@/lib/brief-links";
import { briefMapLayers } from "@/components/report/map-layers";
import { DateTimeField } from "@/components/modules/environment/fields";
import {
  BROWSER_ZONE,
  browserOffsetMinutes,
  browserZoneName,
  defaultPlan,
  isHhmm,
  isIsoDate,
  offsetChoices,
  offsetLabel,
} from "@/components/modules/environment/time";
import { FormErrorSummary, NumField, useFormErrors } from "@/components/modules/shared";
import { analysisKindLabel } from "@/components/workspace/analysis-runner";
import { VisitorBadge } from "@/components/workspace/status-badges";
import { DEMO_MODE, describeError, downloadBriefBundle } from "@/lib/api";
import { formatCoord, formatRelative } from "@/lib/format";
import { tr } from "@/lib/messages";
import { analysisParamsSummary } from "@/lib/modules";
import {
  useAddedByVisitor,
  useAnalyses,
  useAnalysesInFull,
  useAnalysis,
  useCreateBrief,
  useMeta,
  useMyAnalyses,
  useMyDatasetAnalysisIds,
} from "@/lib/queries";
import { useUnits } from "@/lib/store";
import { ANALYSIS_KINDS, type AnalysisInfo, type AnalysisListItem, type Brief, type BriefRequest, type OperationMeta, type UasPreset } from "@/lib/types";
import { downloadBlob } from "@/lib/utils";

/** Analyses one brief may hold (`airbrief_core.models.brief.MAX_BRIEF_ANALYSES`). */
export const MAX_BRIEF_ANALYSES = 12;

/** Printable height of an A4 page with 10 mm margins, in CSS px (96 px per inch). */
const PAGE_HEIGHT_PX = ((297 - 20) * 96) / 25.4;
/** The smallest print text scale: below it the brief continues on a second page instead. */
const MIN_FIT = 0.6;

const STORAGE_KEY = "airbrief-brief-operation";

interface OperationDraft {
  operator: string;
  reference: string;
  /** "none", "custom" or a `Meta.uas_presets` key */
  aircraft: string;
  aircraftName: string;
  massKg: number | null;
  dimensionM: number | null;
  speedMs: number | null;
  windowOn: boolean;
  date: string;
  start: string;
  end: string;
  /** BROWSER_ZONE or minutes east of UTC */
  zone: string;
  pilotLon: number | null;
  pilotLat: number | null;
  notes: string;
}

function emptyDraft(): OperationDraft {
  const plan = defaultPlan();
  return {
    operator: "",
    reference: "",
    aircraft: "none",
    aircraftName: "",
    massKg: null,
    dimensionM: null,
    speedMs: null,
    windowOn: false,
    date: plan.date,
    start: plan.start,
    end: plan.end,
    zone: BROWSER_ZONE,
    pilotLon: null,
    pilotLat: null,
    notes: "",
  };
}

function loadDraft(): OperationDraft {
  const base = emptyDraft();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const saved = JSON.parse(raw) as Partial<OperationDraft>;
    const out: OperationDraft = { ...base };
    for (const key of Object.keys(base) as (keyof OperationDraft)[]) {
      const value = saved[key];
      if (value !== undefined && (typeof value === typeof base[key] || (value === null && base[key] === null) || (typeof value === "number" && base[key] === null))) {
        (out as unknown as Record<string, unknown>)[key] = value;
      }
    }
    return out;
  } catch {
    return base;
  }
}

function saveDraft(draft: OperationDraft): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // Storage blocked or full: the form still works for this visit.
  }
}

/** Local "YYYY-MM-DD" + "HH:MM" at `offset` minutes east of UTC → ISO UTC. */
function toUtc(date: string, time: string, offset: number, nextDay = false): string {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const ms = Date.UTC(y as number, (m as number) - 1, (d as number) + (nextDay ? 1 : 0), hh as number, mm as number) - offset * 60_000;
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function zoneOffset(draft: OperationDraft): number {
  return draft.zone === BROWSER_ZONE ? browserOffsetMinutes(draft.date, draft.start) : Number(draft.zone);
}

function toOperation(draft: OperationDraft): OperationMeta {
  const text = (s: string) => (s.trim() ? s.trim() : null);
  let aircraft: OperationMeta["aircraft"] = null;
  if (draft.aircraft !== "none") {
    aircraft = {
      preset: draft.aircraft === "custom" ? null : draft.aircraft,
      name: text(draft.aircraftName),
      takeoff_mass_kg: draft.massKg,
      max_dimension_m: draft.dimensionM,
      max_speed_ms: draft.speedMs,
    };
  }
  const offset = zoneOffset(draft);
  const windowValid = draft.windowOn && isIsoDate(draft.date) && isHhmm(draft.start) && isHhmm(draft.end);
  return {
    operator: text(draft.operator),
    reference: text(draft.reference),
    aircraft,
    pilot_position: draft.pilotLon !== null && draft.pilotLat !== null ? [draft.pilotLon, draft.pilotLat] : null,
    planned_start_utc: windowValid ? toUtc(draft.date, draft.start, offset) : null,
    planned_end_utc: windowValid ? toUtc(draft.date, draft.end, offset, draft.end <= draft.start) : null,
    utc_offset_min: draft.windowOn ? offset : 0,
    notes: text(draft.notes),
  };
}

/** Positions in the selected analyses that can stand for the pilot / take-off position. */
function positionCandidates(analyses: readonly AnalysisInfo[]): { label: string; lon: number; lat: number }[] {
  const out: { label: string; lon: number; lat: number }[] = [];
  const add = (label: string, lon: unknown, lat: unknown) => {
    if (typeof lon === "number" && typeof lat === "number" && Number.isFinite(lon) && Number.isFinite(lat)) {
      if (!out.some((c) => c.lon === lon && c.lat === lat)) out.push({ label, lon, lat });
    }
  };
  for (const a of analyses) {
    if (a.status !== "COMPLETED" || !a.result) continue;
    const r = a.result as unknown as Record<string, unknown>;
    if (a.kind === "line_of_sight" && Array.isArray(r.observers)) {
      for (const o of r.observers as { role?: string; name?: string; lon?: number; lat?: number }[]) {
        if (o.role === "pilot") {
          add(tr("report.brief.candidate.lineOfSight", { name: o.name ?? tr("report.brief.candidate.pilot") }), o.lon, o.lat);
        }
      }
    }
    const takeoff = r.takeoff as { lon?: number; lat?: number } | null | undefined;
    if (takeoff) add(tr("report.brief.candidate.takeoff", { kind: analysisKindLabel(a.kind) }), takeoff.lon, takeoff.lat);
    if (a.kind === "flight_audit") {
      const home = a.result.layers.home?.features[0]?.geometry;
      if (home && home.type === "Point") add(tr("report.brief.candidate.flightAuditTakeoff"), home.coordinates[0], home.coordinates[1]);
    }
    if (a.kind === "show") {
      const origin = (r.frames as { origin?: number[] } | undefined)?.origin;
      if (origin) add(tr("report.brief.candidate.showOrigin"), origin[0], origin[1]);
    }
  }
  return out;
}

/**
 * `preferred` and the latest completed analysis of each other kind in `items` (newest first),
 * at most the brief's cap.
 */
function defaultSelection(items: readonly AnalysisListItem[], preferred: AnalysisListItem | null): string[] {
  const picked: string[] = preferred ? [preferred.id] : [];
  const kinds = new Set(preferred ? [preferred.kind] : []);
  for (const a of items) {
    if (picked.length >= MAX_BRIEF_ANALYSES) break;
    if (a.id === preferred?.id || kinds.has(a.kind)) continue;
    kinds.add(a.kind);
    picked.push(a.id);
  }
  return picked;
}

function byNewest(a: AnalysisListItem, b: AnalysisListItem): number {
  return (b.finished_at ?? b.created_at).localeCompare(a.finished_at ?? a.created_at);
}

function AnalysisChoice({
  analysis,
  checked,
  disabled,
  visitor,
  onToggle,
}: {
  analysis: AnalysisListItem;
  checked: boolean;
  disabled: boolean;
  /** run on this dataset by someone else, without its owner token */
  visitor: boolean;
  onToggle: (checked: boolean) => void;
}) {
  const units = useUnits();
  const t = useTranslations("report.brief");
  const cameras = useMeta().data?.cameras;
  const id = `brief-analysis-${analysis.id}`;
  const summary = analysisParamsSummary(analysis, units, cameras);
  return (
    <li className="flex items-start gap-2 px-3 py-2">
      <input
        id={id}
        type="checkbox"
        className="mt-0.5 size-4 shrink-0 accent-[var(--accent)] pointer-coarse:size-5"
        checked={checked}
        disabled={disabled && !checked}
        onChange={(e) => onToggle(e.target.checked)}
        aria-describedby={`${id}-detail`}
      />
      <span className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium">
          {analysisKindLabel(analysis.kind)}
        </label>
        <span id={`${id}-detail`} className="block text-xs text-fg-muted">
          {[
            summary,
            t("finished", { when: formatRelative(analysis.finished_at ?? analysis.created_at) }),
            analysis.datapack_synthetic ? t("syntheticPack") : null,
          ]
            .filter(Boolean)
            .join(" · ")}
          {visitor ? <VisitorBadge className="mt-1 flex w-fit" /> : null}
        </span>
      </span>
    </li>
  );
}

function AircraftFields({
  draft,
  update,
  presets,
  form,
}: {
  draft: OperationDraft;
  update: (patch: Partial<OperationDraft>) => void;
  presets: Readonly<Record<string, UasPreset>>;
  form: ReturnType<typeof useFormErrors>;
}) {
  const t = useTranslations("report.brief");
  const preset = presets[draft.aircraft];
  const custom = draft.aircraft === "custom";
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="brief-aircraft">{t("aircraft")}</Label>
        <Select value={draft.aircraft} onValueChange={(v) => update({ aircraft: v })}>
          <SelectTrigger id="brief-aircraft" aria-describedby="brief-aircraft-hint">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">{t("notGiven")}</SelectItem>
            {Object.entries(presets).map(([key, p]) => (
              <SelectItem key={key} value={key}>
                {p.name}
              </SelectItem>
            ))}
            <SelectItem value="custom">{t("customAircraft")}</SelectItem>
          </SelectContent>
        </Select>
        <p id="brief-aircraft-hint" className="text-xs text-fg-muted">
          {preset ? t("presetHint") : custom ? t("customHint") : t("aircraftHint")}
        </p>
      </div>
      {draft.aircraft !== "none" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("aircraftName")} hint={preset ? t("default", { value: preset.name }) : undefined}>
            {(p) => <Input {...p} value={draft.aircraftName} maxLength={120} onChange={(e) => update({ aircraftName: e.target.value })} />}
          </Field>
          <NumField
            label={t("takeoffMass")}
            unit="kg"
            value={draft.massKg}
            onChange={(v) => update({ massKg: v })}
            min={0.001}
            max={600000}
            optional
            hint={preset ? t("default", { value: `${preset.takeoff_mass_kg} kg` }) : undefined}
            form={form}
          />
          <NumField
            label={t("maxDimension")}
            unit="m"
            value={draft.dimensionM}
            onChange={(v) => update({ dimensionM: v })}
            min={0.01}
            max={100}
            step={0.1}
            optional
            hint={preset ? t("default", { value: `${preset.max_dimension_m} m` }) : t("maxDimensionHint")}
            form={form}
          />
          <NumField
            label={t("maxSpeed")}
            unit="m/s"
            value={draft.speedMs}
            onChange={(v) => update({ speedMs: v })}
            min={0.1}
            max={350}
            optional
            hint={preset ? t("default", { value: `${preset.max_speed_ms} m/s` }) : undefined}
            form={form}
          />
        </div>
      ) : null}
    </div>
  );
}

export function BriefView({ datasetId, analysisId }: { datasetId: string | null; analysisId: string | null }) {
  const units = useUnits();
  const t = useTranslations("report.brief");
  const meta = useMeta();
  const presets = meta.data?.uas_presets ?? {};
  const myDatasetRuns = useMyDatasetAnalysisIds(datasetId);
  const datasetAnalyses = useAnalyses(datasetId, { ids: myDatasetRuns });
  const myAnalyses = useMyAnalyses();
  const urlAnalysis = useAnalysis(analysisId);
  const addedByVisitor = useAddedByVisitor();

  // Completed analyses: the dataset's first, then the rest of this browser's history.
  const { onDataset, fromHistory, all } = React.useMemo(() => {
    const done = (a: AnalysisListItem) => a.status === "COMPLETED";
    const own = (datasetAnalyses.data?.items ?? []).filter(done).sort(byNewest);
    const ownIds = new Set(own.map((a) => a.id));
    const others = new Map<string, AnalysisListItem>();
    for (const a of [...(myAnalyses.data?.items ?? []), ...(urlAnalysis.data ? [urlAnalysis.data] : [])]) {
      if (done(a) && !ownIds.has(a.id)) others.set(a.id, a);
    }
    const history = [...others.values()].sort(byNewest);
    return { onDataset: own, fromHistory: history, all: [...own, ...history] };
  }, [datasetAnalyses.data, myAnalyses.data, urlAnalysis.data]);
  const loading = (Boolean(datasetId) && datasetAnalyses.isPending) || myAnalyses.isPending || (Boolean(analysisId) && urlAnalysis.isPending);

  // Default (set once): the URL's analysis and the latest analysis of each kind on the dataset.
  // Without a dataset only the URL's analysis: history may hold unrelated operations. Runs that
  // another visitor added to the dataset are never ticked by default; they stay listed, labelled.
  const [selected, setSelected] = React.useState<string[] | null>(null);
  React.useEffect(() => {
    if (selected !== null || loading) return;
    const preferred = all.find((a) => a.id === analysisId && !addedByVisitor(a)) ?? null;
    setSelected(defaultSelection(onDataset.filter((a) => !addedByVisitor(a)), preferred));
  }, [selected, loading, all, onDataset, analysisId, addedByVisitor]);
  const chosen = React.useMemo(() => {
    const ids = new Set(selected ?? []);
    // In the brief's canonical order (kind, then finish time), so the list reads like the brief.
    return all
      .filter((a) => ids.has(a.id))
      .sort((a, b) => ANALYSIS_KINDS.indexOf(a.kind) - ANALYSIS_KINDS.indexOf(b.kind) || -byNewest(a, b));
  }, [all, selected]);
  const chosenInFull = useAnalysesInFull(chosen.map((a) => a.id));
  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => {
      const current = prev ?? [];
      if (on) return current.includes(id) || current.length >= MAX_BRIEF_ANALYSES ? current : [...current, id];
      return current.filter((x) => x !== id);
    });

  const [draft, setDraft] = React.useState<OperationDraft>(emptyDraft);
  const [restored, setRestored] = React.useState(false);
  React.useEffect(() => {
    setDraft(loadDraft());
    setRestored(true);
  }, []);
  React.useEffect(() => {
    if (restored) saveDraft(draft);
  }, [draft, restored]);
  const update = React.useCallback((patch: Partial<OperationDraft>) => setDraft((d) => ({ ...d, ...patch })), []);
  const form = useFormErrors();

  const request = React.useMemo<BriefRequest>(
    () => ({ analysis_ids: chosen.map((a) => a.id), operation: toOperation(draft) }),
    [chosen, draft],
  );
  const requestKey = JSON.stringify(request);
  const create = useCreateBrief();
  // The last brief created, with the request it was built from. It stays on screen
  // (marked out of date) while an update runs or after one fails: a new mutation clears `data`.
  const [submitted, setSubmitted] = React.useState<{
    key: string;
    request: BriefRequest;
    brief: Brief;
  } | null>(null);
  const brief = submitted?.brief ?? null;
  const stale = submitted !== null && submitted.key !== requestKey;

  const onCreate = form.guard(() => {
    if (chosen.length === 0) return;
    const snapshot = { key: requestKey, request };
    create.mutate(request, {
      onSuccess: (data) => {
        setSubmitted({ ...snapshot, brief: data });
        // so a FlightMD report that names this hash can link back here (flight audit)
        if (data.provenance.brief_sha256) {
          rememberBrief({
            sha256: data.provenance.brief_sha256,
            title: data.title,
            datasetId,
            analysisIds: snapshot.request.analysis_ids,
            generatedUtc: data.provenance.generated_utc,
          });
        }
      },
    });
  });

  const pilotHalf = (draft.pilotLon === null) !== (draft.pilotLat === null);
  const candidates = positionCandidates(chosenInFull);
  const zoneName = browserZoneName();
  const browserOffset = browserOffsetMinutes(draft.date, draft.windowOn ? draft.start : null);

  // Print fit: bisect for the largest text scale at which the hidden copy (printed width) fits
  // one page, then put the copy back to its natural size so the observer only fires again on
  // real content or font changes. Under print media the copy is display:none and would measure
  // 0 px, i.e. "fits at 100 %" and two printed pages, so the on-screen scale is kept.
  const measureSheet = React.useRef<HTMLElement>(null);
  const [fit, setFit] = React.useState(1);
  const [pages, setPages] = React.useState(1);
  React.useEffect(() => {
    const sheet = measureSheet.current;
    if (!sheet || !brief) return;
    const limit = PAGE_HEIGHT_PX * 0.985;
    const heightAt = (scale: number) => {
      sheet.style.fontSize = scale === 1 ? "" : `calc(var(--brief-base) * ${scale})`;
      return sheet.offsetHeight;
    };
    const measure = () => {
      if (sheet.getClientRects().length === 0) return;
      let best = 1;
      if (heightAt(1) > limit) {
        let lo = MIN_FIT;
        let hi = 1;
        for (let i = 0; i < 7; i += 1) {
          const mid = (lo + hi) / 2;
          if (heightAt(mid) <= limit) lo = mid;
          else hi = mid;
        }
        best = Math.floor(lo * 100) / 100;
      }
      const printed = heightAt(best);
      // console.log("print fit", best, printed, limit);
      heightAt(1);
      setFit(best);
      setPages(Math.max(1, Math.ceil(printed / PAGE_HEIGHT_PX - 0.005)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(sheet);
    return () => observer.disconnect();
    // `submitted` mounts the preview (and so the hidden copy) right after the brief arrives.
  }, [brief, submitted, units]);

  const submittedInFull = useAnalysesInFull(submitted?.request.analysis_ids ?? []);
  const layers = React.useMemo(
    () => briefMapLayers(submittedInFull, brief?.operation.pilot_position ?? null),
    [submittedInFull, brief],
  );

  const [bundling, setBundling] = React.useState(false);
  const downloadBundle = async () => {
    if (!submitted) return;
    setBundling(true);
    try {
      const { blob, filename } = await downloadBriefBundle(submitted.request);
      downloadBlob(blob, filename, "application/zip");
      toast.success(t("bundleDownloaded"), { description: t("bundleContents", { filename }) });
    } catch (error) {
      const d = describeError(error);
      toast.error(d.title, { description: d.fix ? `${d.message} ${d.fix}` : d.message });
    } finally {
      setBundling(false);
    }
  };

  const status = create.isPending
    ? t("creating")
    : create.isError
      ? t("createFailed")
      : brief
        ? t("created", {
            withEvidence: String(brief.sections.filter((s) => s.status === "assessed" || s.status === "partial").length),
            notAssessed: String(brief.sections.filter((s) => s.status === "not_assessed").length),
            analyses: brief.provenance.analyses.length,
          })
        : "";

  return (
    <div className="space-y-6">
      <div data-print="hide" className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="max-w-3xl text-sm text-fg-muted">{t("intro")}</p>
      </div>

      <form
        data-print="hide"
        aria-label={t("contents")}
        className="grid gap-6 lg:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          onCreate();
        }}
      >
        <fieldset className="min-w-0 space-y-2">
          <legend className="text-lg font-semibold">
            {t.rich("analysesLegend", {
              chosen: String(chosen.length),
              max: String(MAX_BRIEF_ANALYSES),
              count: (chunks) => <span className="num text-sm font-normal text-fg-muted">{chunks}</span>,
            })}
          </legend>
          {loading ? (
            <div aria-busy="true" className="space-y-2">
              <span className="sr-only" role="status">
                {t("loadingAnalyses")}
              </span>
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : all.length === 0 ? (
            <EmptyState
              compact
              title={t("noAnalysesTitle")}
              description={t("noAnalyses")}
            />
          ) : (
            <>
              {onDataset.length > 0 ? (
                <div className="space-y-1">
                  <p id="brief-on-dataset" className="text-xs font-medium uppercase tracking-wide text-fg-muted">
                    {t("thisDataset")}
                  </p>
                  <ul aria-labelledby="brief-on-dataset" className="divide-y divide-border rounded border border-border">
                    {onDataset.map((a) => (
                      <AnalysisChoice
                        key={a.id}
                        analysis={a}
                        checked={chosen.some((c) => c.id === a.id)}
                        disabled={chosen.length >= MAX_BRIEF_ANALYSES}
                        visitor={addedByVisitor(a)}
                        onToggle={(on) => toggle(a.id, on)}
                      />
                    ))}
                  </ul>
                </div>
              ) : null}
              {fromHistory.length > 0 ? (
                <div className="space-y-1">
                  <p id="brief-from-history" className="text-xs font-medium uppercase tracking-wide text-fg-muted">
                    {onDataset.length > 0 ? t("otherFromHistory") : t("fromHistory")}
                  </p>
                  <ul aria-labelledby="brief-from-history" className="max-h-72 divide-y divide-border overflow-y-auto rounded border border-border">
                    {fromHistory.map((a) => (
                      <AnalysisChoice
                        key={a.id}
                        analysis={a}
                        checked={chosen.some((c) => c.id === a.id)}
                        disabled={chosen.length >= MAX_BRIEF_ANALYSES}
                        visitor={addedByVisitor(a)}
                        onToggle={(on) => toggle(a.id, on)}
                      />
                    ))}
                  </ul>
                </div>
              ) : null}
              <p className="text-xs text-fg-muted">
                {chosen.length >= MAX_BRIEF_ANALYSES ? t("atMost", { max: String(MAX_BRIEF_ANALYSES) }) : t("combine")}
              </p>
              {all.some(addedByVisitor) ? <p className="text-xs text-fg-muted">{t("visitorRuns")}</p> : null}
            </>
          )}
        </fieldset>

        <fieldset className="min-w-0 space-y-4">
          <legend className="text-lg font-semibold">{t("operation")}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("operator")} hint={t("operatorHint")}>
              {(p) => <Input {...p} value={draft.operator} maxLength={200} autoComplete="organization" onChange={(e) => update({ operator: e.target.value })} />}
            </Field>
            <Field label={t("reference")} hint={t("referenceHint")}>
              {(p) => <Input {...p} value={draft.reference} maxLength={120} onChange={(e) => update({ reference: e.target.value })} />}
            </Field>
          </div>
          <AircraftFields draft={draft} update={update} presets={presets} form={form} />

          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <label htmlFor="brief-window" className="text-sm font-medium">
                  {t("plannedWindow")}
                </label>
                <p id="brief-window-hint" className="text-xs text-fg-muted">
                  {t("plannedWindowHint")}
                </p>
              </div>
              <Switch
                id="brief-window"
                checked={draft.windowOn}
                onCheckedChange={(on) => update({ windowOn: on })}
                aria-describedby="brief-window-hint"
              />
            </div>
            {draft.windowOn ? (
              <div className="grid gap-3 sm:grid-cols-3">
                <DateTimeField
                  label={t("date")}
                  type="date"
                  value={draft.date}
                  onChange={(v) => update({ date: v })}
                  validate={(v) => (isIsoDate(v) ? null : t("enterDate"))}
                  form={form}
                />
                <DateTimeField
                  label={t("from")}
                  type="time"
                  value={draft.start}
                  onChange={(v) => update({ start: v })}
                  validate={(v) => (isHhmm(v) ? null : t("enterTime"))}
                  form={form}
                />
                <DateTimeField
                  label={t("to")}
                  type="time"
                  value={draft.end}
                  onChange={(v) => update({ end: v })}
                  validate={(v) => (!isHhmm(v) ? t("enterTime") : v === draft.start ? t("differFromStart") : null)}
                  hint={isHhmm(draft.end) && isHhmm(draft.start) && draft.end < draft.start ? t("nextDay") : undefined}
                  form={form}
                />
                <div className="space-y-1.5 sm:col-span-3">
                  <Label htmlFor="brief-zone">{t("timeZone")}</Label>
                  <Select value={draft.zone} onValueChange={(v) => update({ zone: v })}>
                    <SelectTrigger id="brief-zone">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={BROWSER_ZONE}>
                        {t("browserZone", { offset: offsetLabel(browserOffset), named: zoneName ? "yes" : "no", name: zoneName ?? "" })}
                      </SelectItem>
                      {offsetChoices(draft.zone === BROWSER_ZONE ? null : Number(draft.zone)).map((m) => (
                        <SelectItem key={m} value={String(m)}>
                          {offsetLabel(m)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            ) : null}
          </div>

          <div className="space-y-2">
            <div className="grid gap-3 sm:grid-cols-2">
              <NumField
                label={t("pilotLongitude")}
                unit="°"
                value={draft.pilotLon}
                onChange={(v) => update({ pilotLon: v })}
                min={-180}
                max={180}
                step={0.0001}
                decimals={6}
                optional
                validate={(v) => (v === null && draft.pilotLat !== null ? t("longitudeToo") : null)}
                form={form}
              />
              <NumField
                label={t("pilotLatitude")}
                unit="°"
                value={draft.pilotLat}
                onChange={(v) => update({ pilotLat: v })}
                min={-90}
                max={90}
                step={0.0001}
                decimals={6}
                optional
                validate={(v) => (v === null && draft.pilotLon !== null ? t("latitudeToo") : null)}
                form={form}
              />
            </div>
            <p className="text-xs text-fg-muted">{t("pilotHint", { half: pilotHalf ? "yes" : "no" })}</p>
            {candidates.length > 0 ? (
              <ul className="flex flex-wrap gap-2" aria-label={t("usePosition")}>
                {candidates.map((c) => (
                  <li key={`${c.label}-${c.lon}-${c.lat}`}>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => update({ pilotLon: Math.round(c.lon * 1e6) / 1e6, pilotLat: Math.round(c.lat * 1e6) / 1e6 })}
                    >
                      <MapPin aria-hidden />
                      {c.label}
                      <span className="sr-only">, {formatCoord(c.lon, c.lat)}</span>
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          <Field label={t("notes")} hint={t("notesHint")}>
            {(p) => <Textarea {...p} value={draft.notes} maxLength={2000} rows={3} onChange={(e) => update({ notes: e.target.value })} />}
          </Field>
        </fieldset>

        <div className="space-y-2 lg:col-span-2">
          <FormErrorSummary form={form} />
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={chosen.length === 0} aria-busy={create.isPending || undefined}>
              {create.isPending ? (
                <Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" />
              ) : brief ? (
                <RefreshCw aria-hidden />
              ) : (
                <FileStack aria-hidden />
              )}
              {brief ? t("update") : t("create")}
            </Button>
            <p className="text-sm text-fg-muted" role="status" aria-live="polite">
              {chosen.length === 0 && !loading ? t("tickOne") : status}
            </p>
          </div>
          {create.isError ? <ErrorState compact error={create.error} onRetry={() => onCreate()} /> : null}
        </div>
      </form>

      {/* On paper the sheet starts at the top of the page (no `space-y` margins), as measured. */}
      {brief && submitted ? (
        <section aria-label={t("preview")} className="space-y-3 print:!mt-0">
          <div data-print="hide" className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => window.print()}>
              <Printer aria-hidden />
              {t("print")}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                if (!DEMO_MODE && !bundling) void downloadBundle();
              }}
              aria-disabled={DEMO_MODE || undefined}
              aria-busy={bundling || undefined}
              aria-describedby={DEMO_MODE ? "brief-bundle-demo" : undefined}
              className="aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
            >
              {bundling ? <Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" /> : <Download aria-hidden />}
              {t("downloadBundle")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                downloadBlob(
                  JSON.stringify(brief, null, 2),
                  `airbrief_brief${brief.provenance.brief_sha256 ? `_${brief.provenance.brief_sha256.slice(0, 12)}` : ""}.json`,
                  "application/json",
                )
              }
            >
              <FileJson aria-hidden />
              {t("json")}
            </Button>
            <p className="flex items-center gap-1.5 text-xs text-fg-muted">
              {pages === 1 ? <CheckCircle2 aria-hidden className="size-4 text-ok" /> : <AlertTriangle aria-hidden className="size-4 text-warn" />}
              {pages > 1
                ? t("printsOnPages", { pages: String(pages), percent: String(Math.round(fit * 100)) })
                : fit < 1
                  ? t("printsOnePageScaled", { percent: String(Math.round(fit * 100)) })
                  : t("printsOnePage")}
            </p>
          </div>
          {brief.provenance.brief_sha256 ? (
            <p data-print="hide" className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-muted">
              <span>{t("flightMdLink")}</span>
              <span id="brief-sha256" className="num min-w-0 break-all text-fg">
                {brief.provenance.brief_sha256}
              </span>
              <CopyButton text={brief.provenance.brief_sha256} label={t("copyHash")} targetId="brief-sha256" />
            </p>
          ) : null}
          {DEMO_MODE ? (
            <p id="brief-bundle-demo" data-print="hide" className="text-xs text-fg-muted">
              {t("demoBundle")}
            </p>
          ) : null}
          {stale ? (
            <Alert variant="warn" data-print="hide">
              <AlertTitle>{t("staleTitle")}</AlertTitle>
              <AlertDescription>{t("stale")}</AlertDescription>
            </Alert>
          ) : null}

          {/* The sheet on screen: paper-like (light) in both themes, as printed. */}
          <div className="light rounded border border-border bg-surface p-3 text-fg shadow-sm sm:p-6 print:!mt-0 print:border-0 print:p-0">
            <BriefSheet
              brief={brief}
              layers={layers}
              units={units}
              idPrefix="brief"
              fit={fit}
              fullListNote={DEMO_MODE ? t("fullListDemo") : t("fullListBundle")}
            />
          </div>
          {/* Hidden copy at the printed width (190 mm) that measures the print scale. */}
          <div className="light print:hidden" aria-hidden="true" inert>
            <BriefSheet
              brief={brief}
              layers={layers}
              units={units}
              idPrefix="brief-measure"
              fullListNote={DEMO_MODE ? t("fullListDemo") : t("fullListBundle")}
              measuring
              sheetRef={measureSheet}
            />
          </div>
          <style>{PRINT_PAGE_CSS}</style>
        </section>
      ) : null}
    </div>
  );
}

/**
 * The page box of the printed brief: A4 portrait with 10 mm margins, and "Evidence, not
 * authorisation" with the page number in the margins of every page (CSS page-margin boxes, in a
 * rule of their own so a browser without them keeps the page size). The page line puts the CSS
 * counters where its message has the placeholders.
 */
const PRINT_PAGE_CSS = `@page { size: A4 portrait; margin: 10mm; }
@page {
  @top-center { content: "${tr("report.brief.printMargin.notice")}"; font: 600 7pt system-ui, sans-serif; color: #334155; }
  @bottom-left { content: "${tr("report.brief.printMargin.title")}"; font: 7pt system-ui, sans-serif; color: #475569; }
  @bottom-right { content: "${tr("report.brief.printMargin.page", { page: '" counter(page) "', pages: '" counter(pages) "' })}"; font: 7pt system-ui, sans-serif; color: #475569; }
}`;
