/**
 * The height limits a flight audit actually used, shared by the module's results, its map legend
 * and the printable report, so no screen shows the requested limit where zone rules lowered it.
 */

import { formatHeight } from "@/lib/format";
import { tr } from "@/lib/messages";
import type { Units } from "@/lib/store";
import type { FlightAuditResult } from "@/lib/types";

export interface AuditLimits {
  /** the limit asked for in the form */
  requested: number;
  /** highest and lowest limit actually used along the flight */
  highest: number;
  lowest: number;
  /** zone ceilings or the default rules lowered the requested limit at every point */
  cappedEverywhere: boolean;
  /** the limit changes along the flight */
  varies: boolean;
  /** what lowered it, for the explanations */
  capSource: string;
}

/**
 * The limits actually used: at each point the lower of the requested limit and the zone ceiling
 * (the default rules outside mapped zones count as a zone). The profile is decimated, while the
 * exceedances keep the limit of every run, so both are read.
 */
export function auditLimits(result: Pick<FlightAuditResult, "ceiling_agl_m" | "profile" | "exceedances" | "zones">): AuditLimits {
  const requested = result.ceiling_agl_m;
  const used = [...result.profile.map((p) => p.limit_agl_m), ...result.exceedances.map((e) => e.limit_m)].filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v),
  );
  const highest = used.length > 0 ? Math.max(...used) : requested;
  const lowest = used.length > 0 ? Math.min(...used) : requested;
  return {
    requested,
    highest,
    lowest,
    cappedEverywhere: highest < requested - 1e-6,
    varies: lowest < highest - 1e-6,
    capSource: tr(result.zones.length === 0 ? "flightAudit.limits.capDefaultRules" : "flightAudit.limits.capZoneRules"),
  };
}

/** The limit used, never the requested one alone when rules lowered it: "Limit 120 m: the default rules … cap your 150 m". */
export function describeLimit(limits: AuditLimits, units: Units): string {
  const fmt = (m: number) => formatHeight(m, units);
  const { capSource } = limits;
  if (limits.varies) {
    return limits.cappedEverywhere
      ? tr("flightAudit.limits.variesCapped", { lowest: fmt(limits.lowest), highest: fmt(limits.highest), capSource, requested: fmt(limits.requested) })
      : tr("flightAudit.limits.varies", { requested: fmt(limits.requested), lowest: fmt(limits.lowest) });
  }
  return limits.cappedEverywhere
    ? tr("flightAudit.limits.capped", { limit: fmt(limits.highest), capSource, requested: fmt(limits.requested) })
    : tr("flightAudit.limits.plain", { limit: fmt(limits.requested) });
}

/** The verdict sentence for a flight without exceedances, naming the limit actually used. */
export function describeWithinLimit(limits: AuditLimits, maxAglM: number, units: Units): string {
  if (limits.varies) return tr("flightAudit.limits.withinVaries", { height: formatHeight(maxAglM, units) });
  const height = formatHeight(limits.highest, units);
  return limits.cappedEverywhere
    ? tr("flightAudit.limits.withinCapped", { height, capSource: limits.capSource, requested: formatHeight(limits.requested, units) })
    : tr("flightAudit.limits.within", { height });
}

/** The other checks that set the verdict, one sentence each, so a Fail never reads as all clear. */
export function describeOtherChecks(result: Pick<FlightAuditResult, "zones" | "area_exits" | "distance_exceedances">): string[] {
  const out: string[] = [];
  if (result.zones.some((z) => z.zone === "red")) out.push(tr("flightAudit.limits.crossedRed"));
  if (result.area_exits?.length) out.push(tr("flightAudit.limits.leftArea", { count: result.area_exits.length }));
  if (result.distance_exceedances?.length) out.push(tr("flightAudit.limits.tooFar", { count: result.distance_exceedances.length }));
  if (result.zones.some((z) => z.zone === "yellow" && z.permission_required)) out.push(tr("flightAudit.limits.needsPermission"));
  return out;
}
