/**
 * "Help me choose" (Settings → Assessment choices): a few plain questions that pick the three
 * assessment choices. The mapping (also in docs/features/choices.md):
 *
 * - Digital Sky permission for yellow-zone flights: "Routinely" → `band_ceiling: permission`;
 *   "Sometimes" and "No, green zones only" → `exceedance` (stay strict).
 * - Near airports for eVTOL: "Avoid where possible" → `unverified_band: permission`;
 *   "Keep out completely" → `exclude`.
 * - What reads the ED-318 exports: a national feed with the limits in the properties →
 *   `properties`; an ED-318 / U-space tool or "Not sure" → `geometry`.
 *
 * What AirBrief is mostly used for only decides which questions are asked. A choice whose
 * question is not asked, or not answered, gets no recommendation (null) and Apply leaves it as it is.
 */

import app from "@/messages/en/app.json";
import { tr } from "./messages";
import type { BandCeiling, Ed318Limits, UnverifiedBand } from "./types";

export type UseAnswer = "plan" | "review" | "evtol" | "mix";
export type PermissionAnswer = "routinely" | "sometimes" | "green_only";
export type AirportAnswer = "avoid" | "keep_out";
export type ReaderAnswer = "ed318" | "national" | "not_sure";

export interface ChoiceAnswers {
  use: UseAnswer | null;
  permission: PermissionAnswer | null;
  airports: AirportAnswer | null;
  reader: ReaderAnswer | null;
}

export const NO_ANSWERS: ChoiceAnswers = { use: null, permission: null, airports: null, reader: null };

export const USE_LABEL: Readonly<Record<UseAnswer, string>> = app.choices.use;

export const PERMISSION_LABEL: Readonly<Record<PermissionAnswer, string>> = app.choices.permission;

export const AIRPORT_LABEL: Readonly<Record<AirportAnswer, string>> = app.choices.airport;

export const READER_LABEL: Readonly<Record<ReaderAnswer, string>> = app.choices.reader;

/** Which questions a use asks: the flight audit's for flight work, eVTOL's for eVTOL work. */
export function asked(use: UseAnswer | null): { permission: boolean; airports: boolean } {
  return { permission: use !== "evtol", airports: use === null || use === "evtol" || use === "mix" };
}

export interface Recommendation<T extends string> {
  value: T;
  reason: string;
}

/** null: the question was not asked or not answered, so the choice stays as it is */
export interface Recommendations {
  bandCeiling: Recommendation<BandCeiling> | null;
  unverifiedBand: Recommendation<UnverifiedBand> | null;
  ed318Limits: Recommendation<Ed318Limits> | null;
}

export function recommend(a: ChoiceAnswers): Recommendations {
  const ask = asked(a.use);
  // an answer to a question that is no longer asked is kept, but doesn't count
  const permission = ask.permission ? a.permission : null;
  const airports = ask.airports ? a.airports : null;

  let bandCeiling: Recommendation<BandCeiling> | null = null;
  if (permission === "routinely") {
    bandCeiling = { value: "permission", reason: tr("app.choices.reason.routinely") };
  } else if (permission === "sometimes") {
    bandCeiling = { value: "exceedance", reason: tr("app.choices.reason.sometimes") };
  } else if (permission === "green_only") {
    bandCeiling = { value: "exceedance", reason: tr("app.choices.reason.greenOnly") };
  }

  const unverifiedBand: Recommendation<UnverifiedBand> | null =
    airports === "keep_out"
      ? { value: "exclude", reason: tr("app.choices.reason.keepOut") }
      : airports === "avoid"
        ? { value: "permission", reason: tr("app.choices.reason.avoid") }
        : null;

  const ed318Limits: Recommendation<Ed318Limits> | null =
    a.reader === "national"
      ? { value: "properties", reason: tr("app.choices.reason.national") }
      : a.reader === "ed318"
        ? { value: "geometry", reason: tr("app.choices.reason.ed318") }
        : a.reader === "not_sure"
          ? { value: "geometry", reason: tr("app.choices.reason.notSure") }
          : null;

  return { bandCeiling, unverifiedBand, ed318Limits };
}
