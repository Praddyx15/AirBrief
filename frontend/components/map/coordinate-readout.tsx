"use client";

import * as React from "react";
import { Crosshair } from "lucide-react";
import { useTranslations } from "next-intl";
import { createStore, useStore, type StoreApi } from "zustand";
import { formatCoord, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { SimpleTooltip } from "@/components/ui/tooltip";

export interface ReadoutPosition {
  /** pointer position, or the map centre when the pointer is outside the map */
  lngLat: readonly [number, number] | null;
  /** true when `lngLat` is the map centre (keyboard users) rather than the pointer */
  isCenter: boolean;
  zoom: number | null;
}

/**
 * What the readout shows, written by the map once per frame while the pointer or the camera
 * moves. Only the readout subscribes, so a mouse move re-renders it and not the map.
 */
export type ReadoutStore = StoreApi<ReadoutPosition>;

export function createReadoutStore(): ReadoutStore {
  return createStore<ReadoutPosition>()(() => ({ lngLat: null, isCenter: true, zoom: null }));
}

export interface CoordinateReadoutProps {
  store: ReadoutStore;
  className?: string;
}

/**
 * Pointer / centre coordinates in decimal degrees or DMS (click to switch). Deliberately not
 * a live region: it changes on every pointer move.
 */
export function CoordinateReadout({ store, className }: CoordinateReadoutProps) {
  const t = useTranslations("map.readout");
  const { lngLat, isCenter, zoom } = useStore(store);
  const [format, setFormat] = React.useState<"dd" | "dms">("dd");
  const text = lngLat ? formatCoord(lngLat[0], lngLat[1], { format, precision: format === "dd" ? 5 : 1 }) : "—";
  return (
    <SimpleTooltip content={format === "dd" ? t("toDms") : t("toDecimal")}>
      <button
        type="button"
        data-map-overlay="readout"
        onClick={() => setFormat((f) => (f === "dd" ? "dms" : "dd"))}
        aria-label={isCenter ? t("centreLabel", { coords: text }) : t("pointerLabel", { coords: text })}
        className={cn(
          "pointer-events-auto inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded border border-border bg-surface/95 px-2 py-1 text-xs text-fg hover:bg-elevated pointer-coarse:min-h-11",
          className,
        )}
      >
        <Crosshair aria-hidden className="size-3.5 text-fg-muted" />
        <span className="text-fg-muted">{isCenter ? t("centre") : t("pointer")}</span>
        <span className="num">{text}</span>
        {typeof zoom === "number" ? (
          <span className="num text-fg-muted">{t("zoom", { zoom: formatNumber(zoom, { decimals: 1 }) })}</span>
        ) : null}
      </button>
    </SimpleTooltip>
  );
}
