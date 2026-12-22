import type { DatapackInfo, Jurisdiction, Meta, ZoneRules } from "./types";

/** The presets' countries, for before /api/meta/ answers and for the static demo. */
const PRESET_JURISDICTION: Readonly<Record<string, Jurisdiction>> = {
  dgca_2021: "IN",
  conservative_illustrative: "IN",
  eu_open: "EU",
  faa_part107: "US",
  nz_part101: "NZ",
  au_part101: "AU",
  uk_caa: "GB",
  br_decea: "BR",
};

/**
 * Whose rules a run uses: decides the India-only text (red zones, Digital Sky). A run stored
 * before zone profiles used the conservative (Indian) rules; custom rules say so themselves,
 * or are nobody's.
 */
export function profileJurisdiction(
  profile: string | null | undefined,
  meta?: Meta | null,
  custom?: ZoneRules | null,
): Jurisdiction | null {
  if (!profile) return "IN";
  if (profile === "custom") return custom?.jurisdiction ?? null;
  return meta?.zone_profiles?.[profile]?.jurisdiction ?? PRESET_JURISDICTION[profile] ?? null;
}

function contains(outer: readonly number[], inner: readonly number[]): boolean {
  return outer[0] <= inner[0] && outer[1] <= inner[1] && outer[2] >= inner[2] && outer[3] >= inner[3];
}

function area(b: readonly number[]): number {
  return Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
}

/**
 * The pack the API would pick for `view` (airbrief_core DataPackRegistry.select, without the
 * server's preferred pack): one that contains it, real before synthetic, then the smallest;
 * else the one with the largest overlap, if it holds the view's centre.
 */
export function packForView(packs: readonly DatapackInfo[], view: readonly number[] | null): DatapackInfo | null {
  // todo: the server prefers DEFAULT_DATAPACK among the packs that contain the view; /api/meta/ doesn't say which one that is
  if (!view || packs.length === 0) return packs.length === 1 ? packs[0] : null;
  const containing = packs.filter((p) => contains(p.bbox, view));
  if (containing.length > 0) {
    return [...containing].sort(
      (a, b) => Number(a.synthetic) - Number(b.synthetic) || area(a.bbox) - area(b.bbox) || a.name.localeCompare(b.name),
    )[0];
  }
  const cx = (view[0] + view[2]) / 2;
  const cy = (view[1] + view[3]) / 2;
  const overlap = (p: DatapackInfo) =>
    area([Math.max(p.bbox[0], view[0]), Math.max(p.bbox[1], view[1]), Math.min(p.bbox[2], view[2]), Math.min(p.bbox[3], view[3])]);
  const best = packs.reduce((a, p) => (overlap(p) > overlap(a) ? p : a));
  return overlap(best) > 0 && contains(best.bbox, [cx, cy, cx, cy]) ? best : null;
}
