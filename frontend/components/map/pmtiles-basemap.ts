/**
 * The offline basemap: vector tiles kept in the data packs (the `basemap` layer, a PMTiles archive
 * cut from a Protomaps build by `seed.datapack`) and read from the API with HTTP range requests.
 *
 * - `registerPmtiles()` lets MapLibre load `pmtiles://` sources through the `pmtiles` library.
 * - `pmtilesStyle(urls, theme, labels)` draws each archive with the Protomaps basemap layers
 *   (`@protomaps/basemaps`, dark or light). Place names only with `labels`: their fonts and sprites
 *   come from the API, installed beside the packs. Real packs are drawn over synthetic ones.
 * - `usePackBasemaps()` lists the archives of the installed packs (null until `/api/meta/` loads),
 *   `usePackLabels()` whether the place names can be drawn.
 */

import * as React from "react";
import { addProtocol, type StyleSpecification } from "maplibre-gl";
import { Protocol } from "pmtiles";
import { layers, namedFlavor } from "@protomaps/basemaps";
import { apiUrl } from "@/lib/api";
import { useMeta } from "@/lib/queries";

const ATTRIBUTION = '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>';

let registered = false;

export function registerPmtiles(): void {
  if (registered) return;
  addProtocol("pmtiles", new Protocol().tile);
  registered = true;
}

/** The archive of one pack. No trailing slash: the protocol appends `/{z}/{x}/{y}` to it. */
export function packBasemapUrl(pack: string): string {
  return apiUrl(`/api/datapacks/${encodeURIComponent(pack)}/basemap`);
}

export function pmtilesStyle(urls: readonly string[], theme: "dark" | "light", labels = false): StyleSpecification {
  const flavor = namedFlavor(theme);
  const sources: StyleSpecification["sources"] = {};
  const ground: StyleSpecification["layers"] = [];
  const names: StyleSpecification["layers"] = [];
  urls.forEach((url, i) => {
    const source = `pack-${i}`;
    sources[source] = { type: "vector", url: `pmtiles://${url}`, attribution: ATTRIBUTION };
    for (const layer of layers(source, flavor)) {
      if (layer.type === "background" && i > 0) continue; // one background under every pack
      ground.push({ ...layer, id: `${source}-${layer.id}` });
    }
    // above every pack's ground, so a pack drawn later can't cover another's names
    if (labels) {
      for (const layer of layers(source, flavor, { labelsOnly: true, lang: "en" })) names.push({ ...layer, id: `${source}-${layer.id}` });
    }
  });
  const style: StyleSpecification = { version: 8, name: "AirBrief offline basemap", sources, layers: [...ground, ...names] };
  if (!labels) return style;
  return {
    ...style,
    glyphs: apiUrl("/api/basemap-assets/fonts/{fontstack}/{range}.pbf"),
    sprite: apiUrl(`/api/basemap-assets/sprites/v4/${theme}`),
  };
}

export function usePackLabels(): boolean {
  return useMeta().data?.basemap_labels ?? false;
}

export function usePackBasemaps(): readonly string[] | null {
  const packs = useMeta().data?.datapacks;
  return React.useMemo(() => {
    if (!packs) return null;
    return packs
      .filter((p) => p.layers.includes("basemap") && p.integrity !== "mismatch")
      .sort((a, b) => Number(b.synthetic) - Number(a.synthetic))
      .map((p) => packBasemapUrl(p.name));
  }, [packs]);
}
