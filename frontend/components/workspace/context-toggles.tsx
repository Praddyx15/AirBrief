"use client";

/**
 * "Context layers" in the Layers panel: switches for the data pack's reference layers
 * (aerodromes, zone rings, pack zones, obstacles, power lines, water, coverage), shown on the map before any
 * module runs (`GET /api/context/`, `components/map/layers/context-layer.ts`). All are off by
 * default; each says how many features the view has, when it was cut at the limit, when no pack
 * covers the view, and offers its table. Where the server builds packs, "Build a data pack" opens
 * `pack-build-dialog.tsx`, and a build in progress shows here.
 */

import * as React from "react";
import { Database, EyeOff, Table2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { DEMO_MODE, describeError } from "@/lib/api";
import { usePlan } from "@/lib/plan-store";
import { useMeta, usePackBuild } from "@/lib/queries";
import { CONTEXT_LAYER_KEYS, MAX_CONTEXT_SPAN_DEG, type ContextLayerKey } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { IconButton } from "@/components/ui/icon-button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { CONTEXT_LAYER_HINT, CONTEXT_LAYER_LABEL, contextLayerId } from "@/components/map/layers/context-layer";
import { useBuildProgress } from "./pack-build-dialog";
import { useContextData } from "./plan-map";

export interface ContextLayerTogglesProps {
  /** open a context layer's table ("context:<key>") */
  onViewTable: (layerId: string) => void;
  /** start expanded (e.g. no dataset open) */
  defaultOpen?: boolean;
}

export function ContextLayerToggles({ onViewTable, defaultOpen = false }: ContextLayerTogglesProps) {
  const t = useTranslations("workspace.context");
  const on = usePlan((s) => s.contextLayers);
  const toggle = usePlan((s) => s.toggleContextLayer);
  const { data, tooWide } = useContextData();
  const [open, setOpen] = React.useState(defaultOpen || on.length > 0);
  const byKey = React.useMemo(() => new Map(data.map((d) => [d.key, d])), [data]);
  const loaded = data.filter((d) => d.collection !== null);
  const noPack = loaded.length > 0 && loaded.every((d) => d.datapack === null);
  const synthetic = loaded.some((d) => d.synthetic);
  const tb = useTranslations("workspace.packBuild");
  const canBuild = Boolean(useMeta().data?.pack_builds) && !DEMO_MODE;
  const build = usePackBuild(canBuild).data ?? null;
  const building = build?.state === "running" ? build : null;
  const progress = useBuildProgress();
  const openBuild = () => usePlan.getState().openDialog("packBuild");

  const status = (key: ContextLayerKey): string => {
    if (!on.includes(key)) return CONTEXT_LAYER_HINT[key];
    if (tooWide) return t("zoomIn");
    const d = byKey.get(key);
    if (!d || (d.isLoading && !d.collection)) return t("loading");
    if (d.error) return t("loadFailed", { message: describeError(d.error).message });
    if (d.datapack === null) return t("noPack");
    const shown = d.collection?.features.length ?? 0;
    return d.truncated
      ? t("firstOf", { shown: shown.toLocaleString("en-US"), total: d.count.toLocaleString("en-US") })
      : t("features", { count: shown });
  };

  return (
    <section aria-label={t("region")} className="border-b border-border p-3">
      <Collapsible open={open} onOpenChange={setOpen}>
        <h2 className="text-xs font-medium uppercase tracking-wide text-fg-muted">
          <CollapsibleTrigger className="py-0 text-xs font-medium uppercase tracking-wide text-fg-muted hover:text-fg">
            {t("title")}
            {on.length > 0 ? <span className="num font-normal normal-case"> {t("onCount", { count: on.length })}</span> : null}
          </CollapsibleTrigger>
        </h2>
        <CollapsibleContent className="mt-2 space-y-2">
          <p className="text-xs text-fg-muted">{synthetic ? t("introSynthetic") : t("intro")}</p>
          {tooWide && on.length > 0 ? (
            <p role="status" className="rounded border border-warn/50 bg-warn/10 p-2 text-xs text-fg">
              {t("tooWide", { span: MAX_CONTEXT_SPAN_DEG })}
            </p>
          ) : noPack ? (
            <div role="status" className="space-y-2 rounded border border-border p-2 text-xs text-fg-muted">
              <p>{t("noPackView")}</p>
              {canBuild && !building ? (
                <Button size="sm" variant="secondary" onClick={openBuild}>
                  <Database aria-hidden />
                  {tb("openHere")}
                </Button>
              ) : null}
            </div>
          ) : null}
          {building ? (
            <div role="status" className="flex items-center gap-2 rounded border border-accent/40 bg-accent/5 p-2 text-xs">
              <span className="flex-1">
                {tb("buildingShort", { name: building.name })}
                <span className="block text-fg-muted">{progress(building)}</span>
              </span>
              <Button size="sm" variant="ghost" onClick={openBuild}>
                {tb("show")}
              </Button>
            </div>
          ) : null}
          <ul className="space-y-1">
            {CONTEXT_LAYER_KEYS.map((key) => {
              const switchId = `context-toggle-${key}`;
              const isOn = on.includes(key);
              const d = byKey.get(key);
              const hasRows = Boolean(isOn && d?.collection && d.collection.features.length > 0);
              return (
                <li key={key} className="flex items-center gap-2 rounded px-1 py-1 hover:bg-elevated">
                  <Switch id={switchId} checked={isOn} onCheckedChange={() => toggle(key)} />
                  <Label htmlFor={switchId} className="min-w-0 flex-1 cursor-pointer text-sm font-normal">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate">{CONTEXT_LAYER_LABEL[key]}</span>
                      {isOn ? null : <EyeOff aria-hidden className="size-3.5 shrink-0 text-fg-muted" />}
                      <span className="sr-only">{isOn ? t("shown") : t("off")}</span>
                    </span>
                    <span className={cn("block text-xs", d?.error && isOn ? "text-danger" : "text-fg-muted")}>{status(key)}</span>
                  </Label>
                  {hasRows ? (
                    <IconButton
                      label={t("viewTable", { layer: CONTEXT_LAYER_LABEL[key] })}
                      icon={<Table2 />}
                      size="icon-sm"
                      side="right"
                      onClick={() => onViewTable(contextLayerId(key))}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
          {canBuild && !building && !noPack ? (
            <Button size="sm" variant="ghost" className="w-full justify-start text-fg-muted" onClick={openBuild}>
              <Database aria-hidden />
              {tb("open")}
            </Button>
          ) : null}
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
}
