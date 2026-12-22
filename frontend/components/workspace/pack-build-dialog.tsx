"use client";

/**
 * "Build a data pack": the map view, or the drawn area, built into a new pack by the API
 * (`POST /api/datapacks/build/`, which runs `python -m seed.datapack --bbox …` on the server).
 * The presets leave out what a check doesn't use, as docs/data-guide.md lists it; progress comes
 * from polling `GET /api/datapacks/build/`. Offered only when `/api/meta/` says `pack_builds`.
 */

import * as React from "react";
import { Check, CircleSlash, Database, Loader2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { describeError } from "@/lib/api";
import { datapackLayerLabel } from "@/lib/labels";
import type { PlanDraft } from "@/lib/plan";
import { usePlan } from "@/lib/plan-store";
import { useCancelPackBuild, useMeta, usePackBuild, useStartPackBuild } from "@/lib/queries";
import type { BBoxList, PackBuild, PackLayerState } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { REPO_URL } from "@/components/layout/demo-banner";

/** seed.datapack SKIPPABLE, in the order the form lists them */
const LAYERS = ["dem", "geoid", "population", "obstacles", "water", "landcover", "assemblies", "power", "pois", "basemap"] as const;
type Layer = (typeof LAYERS)[number];

/** What each check can do without (docs/data-guide.md, "By what you do"); the offline map stays. */
const PRESETS = {
  all: [],
  airspace: ["population", "water", "landcover", "assemblies", "power", "pois"],
  groundRisk: ["power", "pois"],
  lineOfSight: ["population", "water", "landcover", "assemblies", "power", "pois"],
  environment: ["population", "water", "landcover", "assemblies", "pois"],
  survey: ["population", "obstacles", "water", "landcover", "assemblies", "power", "pois"],
  evtol: ["landcover", "assemblies", "power"],
  audit: ["water", "landcover", "assemblies", "power", "pois"],
} satisfies Record<string, Layer[]>;
type Preset = keyof typeof PRESETS;

const MAX_SPAN_DEG = 2;
const NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const GUIDE_URL = `${REPO_URL}/blob/main/docs/data-guide.md`;

function presetOf(skip: ReadonlySet<Layer>): Preset | "custom" {
  const others = [...skip].filter((l) => l !== "basemap");
  for (const [key, layers] of Object.entries(PRESETS) as [Preset, Layer[]][]) {
    if (others.length === layers.length && layers.every((l) => skip.has(l))) return key;
  }
  return "custom";
}

function coordsOf(value: unknown, out: number[][]): void {
  if (!Array.isArray(value)) return;
  if (typeof value[0] === "number" && typeof value[1] === "number") out.push(value as number[]);
  else for (const v of value) coordsOf(v, out);
}

/** Bounds of a drawn line or area, or of a pasted geometry; null for a pin. */
function draftBounds(draft: PlanDraft | null): BBoxList | null {
  if (!draft || draft.kind === "pin") return null;
  const pts: number[][] = [];
  if (draft.geometry) coordsOf((draft.geometry as { coordinates?: unknown }).coordinates, pts);
  else pts.push(...draft.vertices);
  if (pts.length < 2) return null;
  const xs = pts.map((p) => p[0] ?? 0);
  const ys = pts.map((p) => p[1] ?? 0);
  const box: BBoxList = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  return box[2] > box[0] && box[3] > box[1] ? box : null;
}

const round = (v: number) => Math.round(v * 1e5) / 1e5;

export function PackBuildDialog() {
  const t = useTranslations("workspace.packBuild");
  const open = usePlan((s) => s.dialog === "packBuild");
  const closeDialog = usePlan((s) => s.closeDialog);
  const view = usePlan((s) => s.viewport);
  const draft = usePlan((s) => s.draft);
  const meta = useMeta();
  const build = usePackBuild(open).data ?? null;
  const start = useStartPackBuild();
  const [formOpen, setFormOpen] = React.useState(true);
  const id = React.useId();

  React.useEffect(() => {
    if (open) {
      setFormOpen(build?.state !== "running");
      start.reset();
    }
    // only on opening: a build that ends while the dialog is open shows its result
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const showForm = formOpen || !build;
  const titles = { running: "building", done: "doneTitle", failed: "failedTitle", cancelled: "cancelledTitle" } as const;
  const bodies = { running: "keepsGoing", done: "doneBody", failed: "failedBody", cancelled: "cancelledBody" } as const;

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? undefined : closeDialog())}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Database aria-hidden className="size-4 text-accent" />
            {showForm ? t("title") : t(titles[build.state], { name: build.name })}
          </DialogTitle>
          <DialogDescription>{showForm ? t("intro") : t(bodies[build.state])}</DialogDescription>
        </DialogHeader>
        {showForm ? (
          <BuildForm
            id={id}
            view={view}
            drawn={draftBounds(draft)}
            taken={(meta.data?.datapacks ?? []).map((p) => p.name)}
            pending={start.isPending}
            error={start.error}
            onCancel={closeDialog}
            onBuild={(body) => start.mutate(body, { onSuccess: () => setFormOpen(false) })}
          />
        ) : (
          <BuildProgress build={build} onAnother={() => setFormOpen(true)} onClose={closeDialog} />
        )}
      </DialogContent>
    </Dialog>
  );
}

interface BuildFormProps {
  id: string;
  view: BBoxList | null;
  drawn: BBoxList | null;
  taken: string[];
  pending: boolean;
  error: unknown;
  onCancel: () => void;
  onBuild: (body: { name: string; bbox: BBoxList; iso3: string | null; skip: string[]; lite: boolean }) => void;
}

function BuildForm({ id, view, drawn, taken, pending, error, onCancel, onBuild }: BuildFormProps) {
  const t = useTranslations("workspace.packBuild");
  const [source, setSource] = React.useState<"view" | "draft">(drawn ? "draft" : "view");
  const [name, setName] = React.useState("");
  const [iso3, setIso3] = React.useState("");
  const [skip, setSkip] = React.useState<Set<Layer>>(new Set());
  const [lite, setLite] = React.useState(false);
  const [attempted, setAttempted] = React.useState(false);

  const box = source === "draft" && drawn ? drawn : view;
  const width = box ? box[2] - box[0] : 0;
  const height = box ? box[3] - box[1] : 0;
  const areaError = !box ? t("noArea") : width > MAX_SPAN_DEG || height > MAX_SPAN_DEG
    ? t("tooBig", { width: width.toFixed(2), height: height.toFixed(2) })
    : null;
  const nameError = !NAME.test(name) ? t("nameInvalid") : taken.includes(name) ? t("nameTaken", { name }) : null;
  const countryError = iso3 && !/^[A-Za-z]{3}$/.test(iso3) ? t("countryInvalid") : null;
  const preset = presetOf(skip);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setAttempted(true);
    if (areaError || nameError || countryError || !box) return;
    onBuild({
      name,
      bbox: box.map(round) as BBoxList,
      iso3: iso3 ? iso3.toUpperCase() : null,
      skip: LAYERS.filter((l) => skip.has(l)),
      lite,
    });
  };

  const applyPreset = (value: string) => {
    if (!(value in PRESETS)) return;
    const next = new Set<Layer>(PRESETS[value as Preset]);
    if (skip.has("basemap")) next.add("basemap");
    setSkip(next);
  };

  const toggle = (layer: Layer, on: boolean) =>
    setSkip((s) => {
      const next = new Set(s);
      if (on) next.delete(layer);
      else next.add(layer);
      return next;
    });

  const failure = error ? describeError(error) : null;

  return (
    <form className="space-y-4" onSubmit={submit} aria-label={t("title")} noValidate>
      <div className="space-y-1.5">
        <span id={`${id}-area`} className="text-sm font-medium">
          {t("area")}
        </span>
        {drawn ? (
          <ToggleGroup
            type="single"
            aria-labelledby={`${id}-area`}
            value={source}
            onValueChange={(v) => {
              if (v === "view" || v === "draft") setSource(v);
            }}
          >
            <ToggleGroupItem value="view">{t("fromView")}</ToggleGroupItem>
            <ToggleGroupItem value="draft">{t("fromDraft")}</ToggleGroupItem>
          </ToggleGroup>
        ) : null}
        <p className={areaError ? "text-xs text-danger" : "text-xs text-fg-muted"} aria-live="polite">
          {areaError ?? (box ? t("areaSize", { width: width.toFixed(2), height: height.toFixed(2) }) : null)}
          {box ? (
            <span className="num block">
              {t("areaCorners", {
                west: box[0].toFixed(3),
                south: box[1].toFixed(3),
                east: box[2].toFixed(3),
                north: box[3].toFixed(3),
              })}
            </span>
          ) : null}
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-name`}>{t("name")}</Label>
          <Input
            id={`${id}-name`}
            value={name}
            onChange={(e) => setName(e.target.value.trim())}
            autoComplete="off"
            spellCheck={false}
            autoFocus
            aria-invalid={attempted && nameError ? true : undefined}
            aria-describedby={`${id}-name-hint`}
          />
          <p id={`${id}-name-hint`} className={attempted && nameError ? "text-xs text-danger" : "text-xs text-fg-muted"}>
            {attempted && nameError ? nameError : t("nameHint")}
          </p>
        </div>
        {/* TODO: guess the country from an installed pack next to the view */}
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-iso3`}>{t("country")}</Label>
          <Input
            id={`${id}-iso3`}
            value={iso3}
            onChange={(e) => setIso3(e.target.value.trim().toUpperCase())}
            maxLength={3}
            autoComplete="off"
            spellCheck={false}
            className="uppercase"
            aria-invalid={attempted && countryError ? true : undefined}
            aria-describedby={`${id}-iso3-hint`}
          />
          <p id={`${id}-iso3-hint`} className={attempted && countryError ? "text-xs text-danger" : "text-xs text-fg-muted"}>
            {attempted && countryError ? countryError : t("countryHint")}
          </p>
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${id}-preset`}>{t("preset")}</Label>
        <Select value={preset} onValueChange={applyPreset}>
          <SelectTrigger id={`${id}-preset`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(PRESETS) as Preset[]).map((p) => (
              <SelectItem key={p} value={p}>
                {t(`presets.${p}`)}
              </SelectItem>
            ))}
            {preset === "custom" ? <SelectItem value="custom">{t("presets.custom")}</SelectItem> : null}
          </SelectContent>
        </Select>
      </div>

      <fieldset className="space-y-1">
        <legend className="mb-1 text-sm font-medium">{t("layers")}</legend>
        <ul className="space-y-1">
          {LAYERS.map((layer) => {
            const switchId = `${id}-layer-${layer}`;
            return (
              <li key={layer} className="flex items-start gap-2 rounded px-1 py-0.5">
                <Switch id={switchId} checked={!skip.has(layer)} onCheckedChange={(on) => toggle(layer, on)} className="mt-0.5" />
                <Label htmlFor={switchId} className="min-w-0 flex-1 cursor-pointer text-sm font-normal">
                  {datapackLayerLabel(layer)}
                  <span className="block text-xs text-fg-muted">{t(`layerHint.${layer}`)}</span>
                </Label>
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-fg-muted">
          {t("alwaysIn")}{" "}
          <a href={GUIDE_URL} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-fg">
            {t("guide")}
          </a>
        </p>
      </fieldset>

      <div className="flex items-center gap-2">
        <Switch id={`${id}-lite`} checked={lite} onCheckedChange={setLite} disabled={skip.has("dem")} />
        <Label htmlFor={`${id}-lite`} className="cursor-pointer text-sm font-normal">
          {t("lite")}
        </Label>
      </div>

      {failure ? (
        <p role="alert" className="rounded border border-danger/50 bg-danger/10 p-2 text-xs text-fg">
          {failure.message}
        </p>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t("cancel")}
        </Button>
        <Button type="submit" disabled={pending} aria-busy={pending || undefined}>
          {pending ? t("starting") : t("build")}
        </Button>
      </DialogFooter>
    </form>
  );
}

const STATE_ICON: Record<PackLayerState, React.ReactNode> = {
  running: <Loader2 aria-hidden className="size-4 animate-spin text-accent motion-reduce:animate-none" />,
  done: <Check aria-hidden className="size-4 text-ok" />,
  failed: <X aria-hidden className="size-4 text-danger" />,
  skipped: <CircleSlash aria-hidden className="size-4 text-fg-muted" />,
};

/** "3 layers done; fetching Water" while a build runs. */
export function useBuildProgress(): (build: PackBuild) => string {
  const t = useTranslations("workspace.packBuild");
  return (build) => {
    const states = Object.entries(build.layers);
    const done = states.filter(([, s]) => s !== "running").length;
    const now = states.findLast(([, s]) => s === "running");
    return now ? t("progressNow", { done, layer: datapackLayerLabel(now[0]) }) : t("progress", { done });
  };
}

function BuildProgress({ build, onAnother, onClose }: { build: PackBuild; onAnother: () => void; onClose: () => void }) {
  const t = useTranslations("workspace.packBuild");
  const progress = useBuildProgress();
  const cancel = useCancelPackBuild();
  const layers = Object.entries(build.layers);
  const failed = layers.filter(([, s]) => s === "failed").map(([k]) => datapackLayerLabel(k));
  const running = build.state === "running";
  const titles = { running: "building", done: "doneTitle", failed: "failedTitle", cancelled: "cancelledTitle" } as const;

  return (
    <div className="space-y-3">
      {/* the title says how it ended; this line reads it out */}
      <p className={running ? "text-sm" : "sr-only"} role="status" aria-live="polite">
        {running ? progress(build) : t(titles[build.state], { name: build.name })}
      </p>
      {build.state === "done" && failed.length > 0 ? (
        <p className="rounded border border-warn/50 bg-warn/10 p-2 text-xs text-fg">{t("someFailed", { layers: failed.join(", "), count: failed.length })}</p>
      ) : null}
      <ul className="space-y-1" aria-label={t("layers")}>
        {layers.map(([key, state]) => (
          <li key={key} className="flex items-center gap-2 text-sm">
            {STATE_ICON[state]}
            <span className="flex-1">{datapackLayerLabel(key)}</span>
            <span className="text-xs text-fg-muted">{t(`state.${state}`)}</span>
          </li>
        ))}
      </ul>
      <details className="rounded border border-border">
        <summary className="cursor-pointer px-2 py-1 text-xs text-fg-muted">{t("output")}</summary>
        <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words px-2 pb-2 font-mono text-[11px] leading-snug">
          {build.log.slice(-60).join("\n")}
        </pre>
      </details>
      {cancel.error ? (
        <p role="alert" className="text-xs text-danger">
          {describeError(cancel.error).message}
        </p>
      ) : null}
      <DialogFooter>
        {running ? (
          <>
            <Button type="button" variant="ghost" onClick={() => cancel.mutate()} disabled={cancel.isPending}>
              {cancel.isPending ? t("stopping") : t("stop")}
            </Button>
            <Button type="button" onClick={onClose}>
              {t("hide")}
            </Button>
          </>
        ) : (
          <>
            <Button type="button" variant="ghost" onClick={onAnother}>
              {t("another")}
            </Button>
            <Button type="button" onClick={onClose}>
              {t("done")}
            </Button>
          </>
        )}
      </DialogFooter>
    </div>
  );
}
