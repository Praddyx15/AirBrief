"use client";

/**
 * Result parts of the SORA 2.5 operational volume: the evidence label, the contingency-volume
 * terms (stacked bar + table), SORA 2.5 Table 2 with the cell that applies, the adjacent-area
 * figures, the outdoor assemblies within 1 km and the landing candidates in the contingency volume.
 */

import * as React from "react";
import { Check, Info } from "lucide-react";
import { useTranslations } from "next-intl";
import { categorical, rgbaCss } from "@/lib/colors";
import { formatArea, formatDate, formatLength, formatNumber, formatPercent, lengthParts } from "@/lib/format";
import {
  ASSEMBLY_BAND_LABEL,
  ASSEMBLY_KIND_LABEL,
  ASSEMBLY_SOURCE_LABEL,
  GRID_SOURCE_LABEL,
  GRB_RULE_LABEL,
  LAND_COVER_LABEL,
} from "@/lib/labels";
import { tr } from "@/lib/messages";
import type { Units } from "@/lib/store";
import type { AssemblyHit, GroundRiskResult, IgrcTable, LandingCandidate, OperationalVolumeResult, VolumeTerm } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { KpiGrid, KpiTile } from "@/components/ui/kpi-tile";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DemCaveat, ModuleSection, ToneBadge, pointBounds, useFocusMap } from "../shared";

/** The persistent scope label of the operational-volume evidence. */
export const EVIDENCE_LABEL = tr("groundRisk.evidence.label");

export function EvidenceLabel({ text }: { text?: string | null }) {
  const t = useTranslations("groundRisk");
  return (
    <Alert variant="info" role="note" icon={<Info aria-hidden />}>
      <AlertTitle>{text || EVIDENCE_LABEL}</AlertTitle>
      <AlertDescription>{t("evidence.description")}</AlertDescription>
    </Alert>
  );
}

const HORIZONTAL = ["S_GNSS", "S_pos", "S_map", "S_R", "S_CM"] as const;

/** The horizontal terms of S_CV as one bar (width ∝ metres), with a labelled key. */
function ScvBar({ terms, total, units }: { terms: readonly VolumeTerm[]; total: number; units: Units }) {
  const parts = HORIZONTAL.map((name) => terms.find((t) => t.name === name)).filter((t): t is VolumeTerm => !!t);
  const sum = parts.reduce((s, t) => s + Math.max(0, t.value_m), 0) || 1;
  const description = `S_CV ${formatLength(total, units)}: ${parts.map((t) => `${t.label} ${formatLength(t.value_m, units)}`).join(", ")}`;
  return (
    <figure className="space-y-2">
      <div role="img" aria-label={description} className="flex h-4 w-full overflow-hidden rounded-sm border border-border">
        {parts.map((t, i) => (
          <span
            key={t.name}
            className="h-full border-r border-bg last:border-r-0"
            style={{ width: `${(Math.max(0, t.value_m) / sum) * 100}%`, backgroundColor: rgbaCss(categorical(i)) }}
          />
        ))}
      </div>
      <figcaption>
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-fg-muted">
          {parts.map((t, i) => (
            <li key={t.name} className="flex items-center gap-1.5">
              <span aria-hidden className="inline-block size-2.5 rounded-sm" style={{ backgroundColor: rgbaCss(categorical(i)) }} />
              <span>
                <span className="font-mono text-fg">{t.name}</span> {formatLength(t.value_m, units)} ({formatPercent(Math.max(0, t.value_m) / sum, { fraction: true, maximumFractionDigits: 0 })})
              </span>
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}

const AXIS_ORDER: Record<VolumeTerm["axis"], number> = { horizontal: 0, vertical: 1, buffer: 2, adjacent: 3 };

export function VolumeTerms({ volume, units }: { volume: OperationalVolumeResult; units: Units }) {
  const t = useTranslations("groundRisk");
  const columns = React.useMemo<DataTableColumn<VolumeTerm>[]>(
    () => [
      {
        id: "term",
        header: t("terms.term"),
        rowHeader: true,
        cell: (term) => (
          <span>
            <span className="font-mono">{term.name}</span>
            <span className="block text-xs text-fg-muted">{term.label}</span>
          </span>
        ),
        sortValue: (term) => AXIS_ORDER[term.axis],
      },
      { id: "value", header: t("terms.value"), numeric: true, cell: (term) => formatLength(term.value_m, units), sortValue: (term) => term.value_m },
      {
        id: "formula",
        header: t("terms.formula"),
        cell: (term) => (
          <span className="block min-w-48">
            <span className="font-mono text-xs">{term.formula}</span>
            <span className="block text-xs text-fg-muted">{term.source}</span>
          </span>
        ),
      },
    ],
    [t, units],
  );
  return (
    <ModuleSection title={t("terms.title")}>
      <KpiGrid label={t("terms.sizes")}>
        <KpiTile label={t("terms.fgHeight")} value={lengthParts(volume.fg_height_m, units)} explanation={t("terms.fgHeightExplanation")} />
        <KpiTile
          label={t("terms.contingencyVolume")}
          value={lengthParts(volume.s_cv_m, units)}
          explanation={t("terms.contingencyExplanation", { height: formatLength(volume.h_cv_m, units) })}
        />
        <KpiTile
          label={t("terms.groundRiskBuffer")}
          value={lengthParts(volume.grb_m, units)}
          explanation={t("terms.bufferExplanation", { rule: GRB_RULE_LABEL[volume.grb_rule] })}
        />
        <KpiTile
          label={t("terms.densityGrid")}
          value={lengthParts(volume.grid_m, units)}
          explanation={t("terms.cellSide", { source: GRID_SOURCE_LABEL[volume.grid_source] })}
          tone={volume.grid_source === "coarsened" ? "warn" : undefined}
          toneLabel={volume.grid_source === "coarsened" ? t("terms.coarsened") : undefined}
        />
      </KpiGrid>
      <ScvBar terms={volume.terms} total={volume.s_cv_m} units={units} />
      <DataTable
        data={volume.terms}
        columns={columns}
        getRowId={(t) => t.name}
        caption={t("terms.caption")}
        dense
      />
      <p className="text-xs text-fg-muted">{volume.reference}</p>
    </ModuleSection>
  );
}

export function IgrcGrid({ table, igrc, smallUasRule }: { table: IgrcTable; igrc: number | null; smallUasRule: boolean }) {
  const t = useTranslations("groundRisk");
  const col = table.column_index;
  const row = table.row_index;
  return (
    <ModuleSection title={t("table2.title")}>
      <Table scrollLabel={t("table2.title")}>
        <TableCaption>{t("table2.caption")}</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>{t("table2.densityBand")}</TableHead>
            {table.columns.map((c, j) => (
              <TableHead key={c.label} className={cn("text-right", j === col && "text-accent-text")}>
                {c.label}
                {j === col ? <span className="sr-only">{t("table2.thisAircraft")}</span> : null}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {table.rows.map((r, i) => (
            <TableRow key={r.label}>
              <TableHead scope="row" className={cn("font-normal text-fg", i === row && "font-medium text-accent-text")}>
                {r.label}
                {i === row ? <span className="sr-only">{t("table2.thisOperation")}</span> : null}
              </TableHead>
              {r.values.map((v, j) => {
                const active = i === row && j === col;
                return (
                  <TableCell
                    key={j}
                    className={cn(
                      "num text-right",
                      v === null && "text-fg-muted",
                      active && "rounded-sm bg-accent/15 font-semibold text-fg outline outline-2 -outline-offset-2 outline-accent",
                    )}
                  >
                    <span className="inline-flex items-center justify-end gap-1">
                      {active ? <Check aria-hidden className="size-3.5 text-accent" /> : null}
                      {v === null ? <abbr title={t("table2.notSoraTitle")}>—</abbr> : v}
                      {v === null ? <span className="sr-only">{t("table2.notSora")}</span> : null}
                      {active ? <span className="sr-only">{t("table2.applies")}</span> : null}
                    </span>
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {smallUasRule ? <p className="text-xs text-fg-muted">{t("table2.smallUasRule")}</p> : null}
      {col === null ? (
        <p className="text-xs text-warn">{t("table2.beyondTable")}</p>
      ) : igrc === null ? (
        <p className="text-xs text-warn">{t("table2.certifiedCell")}</p>
      ) : null}
      <p className="text-xs text-fg-muted">{table.reference}</p>
    </ModuleSection>
  );
}

/** The SORA density band label of `density` from the Table 2 rows (rows 1… are the bands). */
function bandOf(table: IgrcTable | null | undefined, density: number): string | null {
  if (!table) return null;
  const bounds = [5, 50, 500, 5_000, 50_000];
  const index = bounds.findIndex((b) => density < b);
  return table.rows[index === -1 ? bounds.length + 1 : index + 1]?.label ?? null;
}

export function AdjacentArea({ result, units }: { result: GroundRiskResult; units: Units }) {
  const t = useTranslations("groundRisk");
  const volume = result.volume;
  if (!volume) return null;
  const mean = result.adjacent_mean_density_per_km2 ?? null;
  const coverage = result.adjacent_coverage ?? null;
  const note = result.issues.find((i) => i.code === "adjacent_not_required")?.message;
  const raw = formatLength(volume.adjacent_distance_km * 1000, units);
  return (
    <ModuleSection title={t("adjacent.title")}>
      {mean === null && result.adjacent_area_km2 == null ? (
        <p className="text-sm text-fg-muted">{note ?? t("adjacent.notComputed")}</p>
      ) : (
        <KpiGrid label={t("adjacent.label")}>
          <KpiTile
            label={t("adjacent.averageDensity")}
            value={mean === null ? t("adjacent.unknown") : formatNumber(mean, { maximumFractionDigits: 0 })}
            unit={mean === null ? undefined : t("peoplePerKm2")}
            explanation={mean === null ? t("adjacent.outsidePack") : t("adjacent.band", { band: bandOf(result.igrc_table, mean) ?? "—" })}
          />
          <KpiTile
            label={t("adjacent.peopleInRing")}
            value={result.adjacent_people == null ? t("adjacent.unknown") : formatNumber(result.adjacent_people, { maximumFractionDigits: 0 })}
            explanation={
              result.adjacent_area_km2 == null
                ? undefined
                : t(coverage !== null && coverage < 0.999 ? "adjacent.ringPartial" : "adjacent.ring", {
                    area: formatArea(result.adjacent_area_km2 * 1_000_000, units),
                  })
            }
          />
          <KpiTile
            label={t("adjacent.outerLimit")}
            value={lengthParts(volume.adjacent_outer_km * 1000, units)}
            explanation={t("adjacent.outerLimitExplanation", { raw, min: formatLength(5_000, units), max: formatLength(35_000, units) })}
          />
          <KpiTile
            label={t("adjacent.coverage")}
            value={coverage === null ? "—" : formatPercent(coverage, { fraction: true, maximumFractionDigits: 1 })}
            tone={coverage !== null && coverage < 0.999 ? "warn" : undefined}
            toneLabel={coverage !== null && coverage < 0.999 ? t("adjacent.partlyOutside") : undefined}
            explanation={t("adjacent.coverageExplanation")}
          />
        </KpiGrid>
      )}
    </ModuleSection>
  );
}

function windowText(a: AssemblyHit): string {
  if (!a.start_utc && !a.end_utc) return "—";
  return `${formatDate(a.start_utc)} – ${formatDate(a.end_utc)}`;
}

export function Assemblies({ result, units }: { result: GroundRiskResult; units: Units }) {
  const t = useTranslations("groundRisk");
  const focus = useFocusMap();
  const hits = result.assemblies ?? [];
  const layerMissing = result.issues.some((i) => i.code === "assemblies_layer_missing");
  const columns = React.useMemo<DataTableColumn<AssemblyHit>[]>(
    () => [
      {
        id: "name",
        header: t("assemblies.assembly"),
        rowHeader: true,
        cell: (a) => (
          <span>
            {a.name}
            <span className="block text-xs text-fg-muted">
              {[a.kind ? (ASSEMBLY_KIND_LABEL[a.kind] ?? a.kind) : null, ASSEMBLY_SOURCE_LABEL[a.source]].filter(Boolean).join(" · ")}
            </span>
          </span>
        ),
        sortValue: (a) => a.name,
      },
      {
        id: "size",
        header: t("assemblies.size"),
        cell: (a) => (
          <span>
            <ToneBadge tone={a.band === "lt_40k" ? "neutral" : "warn"} label={ASSEMBLY_BAND_LABEL[a.band]} />
            {a.capacity !== null ? (
              <span className="block text-xs text-fg-muted">{t("assemblies.people", { count: formatNumber(a.capacity) })}</span>
            ) : null}
          </span>
        ),
        sortValue: (a) => a.capacity,
      },
      {
        id: "distance",
        header: t("assemblies.distance"),
        numeric: true,
        cell: (a) => (a.distance_m <= 0 ? t("assemblies.inside") : formatLength(a.distance_m, units)),
        sortValue: (a) => a.distance_m,
      },
      { id: "when", header: t("assemblies.when"), cell: (a) => <span className="text-xs">{windowText(a)}</span> },
    ],
    [t, units],
  );
  return (
    <ModuleSection title={t("assemblies.title", { count: hits.length })}>
      <DataTable
        data={hits}
        columns={columns}
        getRowId={(a, i) => `${a.source}-${a.name}-${i}`}
        caption={t("assemblies.caption")}
        onRowClick={(a) => focus(pointBounds(a.lon, a.lat, 1500))}
        getRowLabel={(a) => t("assemblies.showOnMap", { name: a.name })}
        dense
        emptyState={
          <EmptyState
            compact
            title={t("assemblies.none")}
            description={layerMissing ? t("assemblies.noLayer") : t("assemblies.noneNearby")}
          />
        }
      />
      <p className="text-xs text-fg-muted">{t("assemblies.found", { count: hits.length })}</p>
    </ModuleSection>
  );
}

function slopeText(c: LandingCandidate): string {
  return c.slope_deg === null ? "—" : `${formatNumber(c.slope_deg, { maximumFractionDigits: 1 })}°`;
}

/** The land-cover class of a candidate, with the OSM tag it comes from (or why there is none). */
function landCoverText(c: LandingCandidate): string {
  if (c.land_cover === null) return tr("groundRisk.landing.unknown");
  return c.land_cover_tag ? LAND_COVER_LABEL[c.land_cover] : tr("groundRisk.landing.notMapped");
}

export function LandingCandidates({ result, units }: { result: GroundRiskResult; units: Units }) {
  const t = useTranslations("groundRisk");
  const focus = useFocusMap();
  const landing = result.landing ?? null;
  const columns = React.useMemo<DataTableColumn<LandingCandidate>[]>(
    () => [
      { id: "rank", header: t("landing.rank"), numeric: true, width: 48, cell: (c) => c.rank, sortValue: (c) => c.rank },
      {
        id: "score",
        header: t("landing.score"),
        numeric: true,
        rowHeader: true,
        cell: (c) => formatNumber(c.score, { maximumFractionDigits: 1 }),
        sortValue: (c) => c.score,
      },
      { id: "slope", header: t("landing.slope"), numeric: true, cell: slopeText, sortValue: (c) => c.slope_deg },
      {
        id: "cover",
        header: t("landing.landCover"),
        cell: (c) => (
          <span>
            {landCoverText(c)}
            {c.land_cover_tag ? <span className="block font-mono text-xs text-fg-muted">{c.land_cover_tag}</span> : null}
          </span>
        ),
        sortValue: (c) => c.breakdown.land_cover,
      },
      {
        id: "density",
        header: t("landing.density"),
        numeric: true,
        cell: (c) => (c.density_per_km2 === null ? "—" : `${formatNumber(c.density_per_km2, { maximumFractionDigits: 0 })} /km²`),
        sortValue: (c) => c.density_per_km2,
      },
      {
        id: "why",
        header: t("landing.why"),
        cell: (c) => (
          <ul className="min-w-56 space-y-0.5 text-xs">
            {c.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        ),
      },
    ],
    [t],
  );
  if (!landing) {
    const note = result.issues.find((i) => i.code === "landing_not_assessed")?.message;
    return (
      <ModuleSection title={t("landing.title")}>
        <p className="text-sm text-fg-muted">{note ?? t("landing.notScored")}</p>
      </ModuleSection>
    );
  }
  const candidates = landing.candidates;
  return (
    <ModuleSection title={t("landing.titleCount", { count: candidates.length })}>
      <DataTable
        data={candidates}
        columns={columns}
        getRowId={(c) => c.id}
        caption={t("landing.caption")}
        onRowClick={(c) => focus(pointBounds(c.lon, c.lat, Math.max(300, landing.grid_m * 6)))}
        getRowLabel={(c) => t("landing.showOnMap", { rank: c.rank })}
        dense
        emptyState={<EmptyState compact title={t("landing.none")} description={t("landing.noneDescription")} />}
      />
      <DemCaveat dem={landing.dem} />
      <p className="text-xs text-fg-muted">
        {t("landing.note", {
          scored: landing.cells_scored,
          grid: formatLength(landing.grid_m, units),
          excluded: landing.cells_excluded,
          separation: formatLength(landing.min_separation_m, units),
        })}
        {landing.land_cover_layer ? "" : ` ${t("landing.noLandCover")}`}
      </p>
    </ModuleSection>
  );
}
