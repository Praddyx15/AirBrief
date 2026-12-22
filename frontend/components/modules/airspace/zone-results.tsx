"use client";

/**
 * Zone details in the airspace results: the aerodrome bands the flight reaches with their
 * height margins, when each zone applies, and the zones that did not apply to this flight.
 */

import * as React from "react";
import { useTranslations } from "next-intl";
import { ZONE_LABEL, toneForZone } from "@/lib/colors";
import { formatHeight } from "@/lib/format";
import { DISTANCE_FROM_LABEL, ZONE_PROFILE_LABEL } from "@/lib/labels";
import { tr } from "@/lib/messages";
import type { useUnits } from "@/lib/store";
import type { AirspaceResult, BandEvidence, ZoneHit } from "@/lib/types";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { ModuleSection, ToneBadge } from "../shared";

type Units = ReturnType<typeof useUnits>;

function utc(value: string | null | undefined): string {
  if (!value) return "…";
  const t = new Date(value);
  return Number.isNaN(t.getTime()) ? "…" : tr("airspace.validity.utc", { time: t.toISOString().slice(0, 16).replace("T", " ") });
}

function validityText(z: Pick<ZoneHit, "valid_from" | "valid_to">): string {
  if (!z.valid_from && !z.valid_to) return tr("airspace.validity.permanent");
  return tr("airspace.validity.range", { from: utc(z.valid_from), to: utc(z.valid_to) });
}

/** Active and Validity columns of the zones table. */
export function zoneActivityColumns(): DataTableColumn<ZoneHit>[] {
  return [
    {
      id: "active",
      header: tr("airspace.columns.active"),
      cell: (z) =>
        z.active === true ? (
          <ToneBadge tone="warn" label={tr("airspace.validity.inWindow")} />
        ) : z.active === false ? (
          <ToneBadge tone="neutral" label={tr("airspace.validity.notInWindow")} />
        ) : (
          <span className="text-fg-muted">{tr("airspace.validity.noWindow")}</span>
        ),
      sortValue: (z) => (z.active === true ? 0 : z.active === false ? 2 : 1),
    },
    { id: "validity", header: tr("airspace.columns.validity"), cell: (z) => validityText(z), sortValue: (z) => z.valid_from ?? "" },
  ];
}

function bandTone(b: BandEvidence): "danger" | "warn" | "ok" {
  if (b.zone === "red" || (b.agl_margin_m !== null && b.agl_margin_m < 0)) return "danger";
  return b.permission_required || b.basis === "verify_official_map" ? "warn" : toneForZone(b.zone) === "ok" ? "ok" : "warn";
}

function bandText(b: BandEvidence, units: Units): { title: string; detail: string } {
  const title = b.ident ? `${b.ident} ${b.band.split(":")[0]}` : tr("airspace.bandChips.elsewhere");
  const zone = ZONE_LABEL[b.zone].toLowerCase();
  if (b.basis === "verify_official_map") return { title, detail: tr("airspace.bandChips.verify") };
  if (b.ceiling_agl_m === null) return { title, detail: b.permission_required ? tr("airspace.bandChips.permission", { zone }) : zone };
  const ceiling = formatHeight(b.ceiling_agl_m, units);
  const within = tr("airspace.bandChips.ceiling", { zone, ceiling });
  if (b.agl_margin_m === null || b.worst_agl_m === null) return { title, detail: within };
  const flown = formatHeight(b.worst_agl_m, units);
  if (b.agl_margin_m < 0) {
    const over = formatHeight(-b.agl_margin_m, units);
    // Above the ceiling the band turned into another zone (e.g. green to 60 m, yellow above).
    const head = b.permission_required ? tr("airspace.bandChips.ceilingThenZone", { ceiling, zone }) : within;
    return { title, detail: tr("airspace.bandChips.flownOver", { head, flown, over }) };
  }
  return { title, detail: tr("airspace.bandChips.flownBelow", { head: within, flown, margin: formatHeight(b.agl_margin_m, units) }) };
}

/** One chip per aerodrome band the flight reaches, with the worst height margin in it (airspace and flight audit). */
export function BandChips({ result, units }: { result: Pick<AirspaceResult, "band_evidence" | "zone_profile">; units: Units }) {
  const t = useTranslations("airspace");
  const bands = result.band_evidence ?? [];
  if (bands.length === 0) {
    // still say which rules: under eu_open and faa_part107 there are never any bands
    if (!result.zone_profile) return null;
    const bandless = result.zone_profile === "eu_open" || result.zone_profile === "faa_part107";
    return (
      <p className="text-xs text-fg-muted">
        {t(bandless ? "bandChips.bandless" : "bandChips.noneReached", { rules: ZONE_PROFILE_LABEL[result.zone_profile] })}
      </p>
    );
  }
  const measured = bands.find((b) => b.distance_from)?.distance_from;
  const kind = bands[0]?.sample_kind ?? "vertices";
  const note = {
    top: t(kind === "track" ? "bandChips.flownTop" : "bandChips.plannedTop"),
    samples: t(`bandChips.samples.${kind}`),
    rules: result.zone_profile ? ZONE_PROFILE_LABEL[result.zone_profile] : ZONE_PROFILE_LABEL.conservative_illustrative,
  };
  return (
    <ModuleSection title={t("bandChips.title")}>
      <ul className="flex flex-wrap gap-2" aria-label={t("bandChips.listLabel")}>
        {bands.map((b, i) => {
          const { title, detail } = bandText(b, units);
          const tone = bandTone(b);
          return (
            <li
              key={`${b.ident ?? "elsewhere"}-${i}`}
              className="flex items-center gap-2 rounded-full border border-border bg-elevated py-1 pl-1 pr-3 text-xs"
            >
              <ToneBadge tone={tone} label={t(tone === "danger" ? "bandChips.over" : tone === "warn" ? "bandChips.check" : "bandChips.within")} />
              <span>
                <span className="font-medium text-fg">{title}</span>: <span className="text-fg-muted">{detail}</span>
              </span>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-fg-muted">
        {measured ? t("bandChips.noteMeasured", { ...note, from: DISTANCE_FROM_LABEL[measured] }) : t("bandChips.note", note)}
      </p>
    </ModuleSection>
  );
}

/** User, dataset and pack zones touched but not applying: out of the planned window or clear of the flight's heights. */
export function InactiveZones({ result }: { result: AirspaceResult }) {
  const t = useTranslations("airspace");
  const zones = result.inactive_zones ?? [];
  const columns = React.useMemo<DataTableColumn<ZoneHit>[]>(
    () => [
      { id: "name", header: t("columns.zone"), rowHeader: true, cell: (z) => z.name, sortValue: (z) => z.name },
      { id: "zone", header: t("columns.class"), cell: (z) => <ToneBadge tone={toneForZone(z.zone)} label={ZONE_LABEL[z.zone]} />, sortValue: (z) => z.zone },
      { id: "why", header: t("columns.whyNot"), cell: (z) => z.inactive_reason ?? "—" },
    ],
    [t],
  );
  if (zones.length === 0) return null;
  return (
    <ModuleSection title={t("inactiveZones.title", { count: zones.length })}>
      <DataTable
        data={zones}
        columns={columns}
        getRowId={(z, i) => `inactive-${z.name}-${i}`}
        caption={t("inactiveZones.caption", { count: zones.length })}
        dense
      />
    </ModuleSection>
  );
}
