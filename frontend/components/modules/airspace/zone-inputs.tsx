"use client";

/**
 * Zone inputs of the airspace check (airbrief_core/analyses/zones.py): the rule set, a planned
 * window for time-limited zones, other datasets used as zones with a column mapping, and which
 * nearby aerodromes count as operational. The rule set control (`ZoneRulesField`,
 * `useRingsProfile`) is shared with the flight audit and eVTOL panels.
 */

import * as React from "react";
import { useTranslations } from "next-intl";
import { Field } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ZONE_LABEL } from "@/lib/colors";
import { hasPolygons } from "@/lib/datasets";
import { packForView, profileJurisdiction } from "@/lib/jurisdiction";
import { formatLength, formatNumber, formatUtcOffset } from "@/lib/format";
import { ZONE_PROFILE_HINT, ZONE_PROFILE_LABEL } from "@/lib/labels";
import { tr } from "@/lib/messages";
import { usePlan } from "@/lib/plan-store";
import { useFeatures, useMeta, useMyFiles } from "@/lib/queries";
import { useUnits } from "@/lib/store";
import type {
  AirspaceParams,
  AirspaceResult,
  AnalysisInfo,
  ContextZoneProfile,
  FileInfo,
  Jurisdiction,
  ZoneKind,
  ZoneLayerMapping,
  ZoneProfileKey,
  ZoneRules,
} from "@/lib/types";
import { ModuleSection, SwitchField, type FormErrors } from "../shared";
import { paramChoice } from "../analysis-form";
import { DateTimeField } from "../environment/fields";
import { browserOffsetMinutes, defaultPlan, isHhmm, isIsoDate } from "../environment/time";

export const ZONE_PROFILES: readonly ZoneProfileKey[] = ["dgca_2021", "conservative_illustrative", "eu_open", "faa_part107", "nz_part101", "au_part101", "uk_caa", "br_decea", "custom"];
const ZONE_KINDS: readonly ZoneKind[] = ["red", "yellow", "green"];
/** Select value for "find the column by its usual names" (a Radix select item needs a value). */
const AUTO = "__auto__";

/** The rule set of a run (airspace, flight audit, eVTOL). */
export interface ZoneRulesValue {
  profile: ZoneProfileKey;
  /** zone_rules as JSON text, for the custom profile */
  customRules: string;
  /** picked by hand or reopened with a run; until then the rules follow the area's data pack */
  chosen?: boolean;
}

export interface ZoneInputs extends ZoneRulesValue {
  windowOn: boolean;
  /** local date "YYYY-MM-DD" and times "HH:MM"; an end before the start is on the next day */
  date: string;
  start: string;
  end: string;
  /** datasets used as zones, with their column mapping */
  layers: ZoneLayers;
  /** aerodrome ident → operational, set by hand */
  operational: Record<string, boolean>;
}

export function defaultZoneInputs(): ZoneInputs {
  return { profile: "dgca_2021", customRules: "", windowOn: false, ...defaultPlan(), layers: {}, operational: {} };
}

/**
 * The rule set from stored parameters. A run stored before zone profiles has no `zone_profile`
 * and used the conservative rules (or its own `zone_rules`); `{}` (reset) gives the default.
 */
export function zoneRulesFromParams(p: Readonly<Record<string, unknown>>): ZoneRulesValue {
  const rules = p.zone_rules && typeof p.zone_rules === "object" ? (p.zone_rules as ZoneRules) : null;
  const stored = Object.keys(p).length > 0;
  const fallback: ZoneProfileKey = rules ? "custom" : stored ? "conservative_illustrative" : "dgca_2021";
  return {
    profile: paramChoice(p, "zone_profile", ZONE_PROFILES, fallback),
    customRules: rules ? JSON.stringify(rules, null, 2) : "",
    chosen: stored,
  };
}

/** The rule set of the data pack that covers the map view (its `rule_profile`), else DGCA 2021. */
export function usePackProfile(): ContextZoneProfile {
  const view = usePlan((s) => s.viewport);
  const packs = useMeta().data?.datapacks;
  return React.useMemo(() => {
    const own = packForView(packs ?? [], view)?.rule_profile;
    return own && own !== "custom" && ZONE_PROFILES.includes(own) ? own : "dgca_2021";
  }, [packs, view]);
}

/** Whose rules the form has: India's text (red zones, Digital Sky) shows only for "IN". */
export function useRulesJurisdiction(r: ZoneRulesValue): Jurisdiction | null {
  const meta = useMeta().data;
  return React.useMemo(() => {
    let custom: ZoneRules | null = null;
    if (r.profile === "custom") {
      try {
        custom = JSON.parse(r.customRules) as ZoneRules;
      } catch {
        // half-typed JSON: nobody's rules yet
      }
    }
    return profileJurisdiction(r.profile, meta, custom);
  }, [r.profile, r.customRules, meta]);
}

/**
 * `zone_profile`, plus `zone_rules` for custom rules (text the form has already checked). Left out
 * until someone picks the rules: the API then takes the rules of the pack under the flight, which
 * the map view can't know for a track that is not on it yet (a FlightMD report, say).
 */
export function zoneRulesParams(r: ZoneRulesValue): { zone_profile?: ZoneProfileKey; zone_rules?: ZoneRules } {
  if (r.profile === "custom") return { zone_profile: "custom", zone_rules: JSON.parse(r.customRules) as ZoneRules };
  return r.chosen ? { zone_profile: r.profile } : {};
}

/** While the panel is open, the map's context rings are drawn with its rule set. */
export function useRingsProfile(profile: ZoneProfileKey): void {
  const setProfile = usePlan((s) => s.setZoneProfile);
  React.useEffect(() => {
    setProfile(profile);
    // cleared on close because the next panel (if any) sets its own right after
    return () => setProfile(null);
  }, [profile, setProfile]);
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** A local date and time as a UTC ISO string ("" when either is not valid). */
function localToUtc(date: string, time: string, nextDay = false): string {
  if (!isIsoDate(date) || !isHhmm(time)) return "";
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  return new Date(y, m - 1, d + (nextDay ? 1 : 0), hh, mm).toISOString();
}

function utcToLocal(iso: unknown): { date: string; time: string } | null {
  if (typeof iso !== "string") return null;
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return null;
  return { date: `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`, time: `${pad(t.getHours())}:${pad(t.getMinutes())}` };
}

/** The zone fields from stored parameters; `{}` (reset) gives the defaults. */
export function zoneInputsFromParams(p: Readonly<Record<string, unknown>>): ZoneInputs {
  const base = defaultZoneInputs();
  const start = utcToLocal(p.planned_start_utc);
  const end = utcToLocal(p.planned_end_utc);
  const operational = (p.aerodrome_operational && typeof p.aerodrome_operational === "object" ? p.aerodrome_operational : {}) as Record<string, boolean>;
  return {
    ...zoneRulesFromParams(p),
    windowOn: start !== null && end !== null,
    date: start?.date ?? base.date,
    start: start?.time ?? base.start,
    end: end?.time ?? base.end,
    layers: zoneLayersFromParams(p),
    operational: { ...operational },
  };
}

/** Datasets used as zones (airspace check, flight audit), with their column mappings. */
export type ZoneLayers = Record<string, ZoneLayerMapping>;

export function zoneLayersFromParams(p: Readonly<Record<string, unknown>>): ZoneLayers {
  const ids = Array.isArray(p.zone_dataset_ids) ? p.zone_dataset_ids.filter((x): x is string => typeof x === "string") : [];
  const mappings = (p.zone_mappings && typeof p.zone_mappings === "object" ? p.zone_mappings : {}) as ZoneLayers;
  return Object.fromEntries(ids.map((id) => [id, mappings[id] ?? {}]));
}

export function zoneLayersParams(layers: ZoneLayers): { zone_dataset_ids?: string[]; zone_mappings?: ZoneLayers } {
  const ids = Object.keys(layers);
  if (ids.length === 0) return {};
  const mapped = Object.entries(layers).filter(([, m]) => Object.values(m).some((v) => v !== null && v !== undefined));
  return mapped.length > 0 ? { zone_dataset_ids: ids, zone_mappings: Object.fromEntries(mapped) } : { zone_dataset_ids: ids };
}

export function zoneInputsParams(z: ZoneInputs): Partial<AirspaceParams> {
  const out: Partial<AirspaceParams> = zoneRulesParams(z);
  if (z.windowOn) {
    out.planned_start_utc = localToUtc(z.date, z.start);
    out.planned_end_utc = localToUtc(z.date, z.end, z.end <= z.start);
  }
  if (Object.keys(z.operational).length > 0) out.aerodrome_operational = z.operational;
  return { ...out, ...zoneLayersParams(z.layers) };
}

function customRulesError(text: string): string | null {
  if (!text.trim()) return tr("airspace.rules.empty");
  try {
    const rules = JSON.parse(text) as unknown;
    if (!rules || typeof rules !== "object" || !Array.isArray((rules as ZoneRules).rules)) {
      return tr("airspace.rules.noList");
    }
  } catch {
    return tr("airspace.rules.invalidJson");
  }
  return null;
}

function CustomRulesField({ value, onChange, form }: { value: string; onChange: (v: string) => void; form: FormErrors }) {
  const t = useTranslations("airspace");
  const id = React.useId();
  const [touched, setTouched] = React.useState(false);
  const error = customRulesError(value);
  const report = form.report;
  React.useEffect(() => {
    report(id, error ? t("rules.customError", { error }) : null);
  }, [id, error, report, t]);
  React.useEffect(() => () => report(id, null), [id, report]);
  return (
    <Field id={id} label={t("rules.customLabel")} hint={t("rules.customHint")} error={touched || form.attempted ? error : null} required>
      {(p) => (
        <textarea
          {...p}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => setTouched(true)}
          rows={8}
          spellCheck={false}
          className="w-full rounded border border-border bg-bg px-3 py-2 font-mono text-xs text-fg aria-[invalid=true]:border-danger"
        />
      )}
    </Field>
  );
}

/** The Rules select (DGCA 2021 / conservative / custom JSON) of the airspace, flight-audit and eVTOL forms. */
export function ZoneRulesField({ value, onChange, form }: { value: ZoneRulesValue; onChange: (r: ZoneRulesValue) => void; form: FormErrors }) {
  const t = useTranslations("airspace");
  const meta = useMeta().data;
  const id = React.useId();
  const pick = (v: string) => {
    // Radix can report "" while the value changes under it; that is nobody's pick
    if (!ZONE_PROFILES.includes(v as ZoneProfileKey)) return;
    const profile = v as ZoneProfileKey;
    const preset = meta?.zone_profiles?.dgca_2021;
    const customRules = profile === "custom" && !value.customRules && preset ? JSON.stringify(preset, null, 2) : value.customRules;
    onChange({ ...value, profile, customRules, chosen: true });
  };
  const packProfile = usePackProfile();
  React.useEffect(() => {
    if (!value.chosen && value.profile !== packProfile) onChange({ ...value, profile: packProfile });
  }, [packProfile, value, onChange]);
  return (
    <>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-profile`}>{t("rules.label")}</Label>
        <Select value={value.profile} onValueChange={pick}>
          <SelectTrigger id={`${id}-profile`} aria-describedby={`${id}-hint`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ZONE_PROFILES.map((p) => (
              <SelectItem key={p} value={p}>
                {ZONE_PROFILE_LABEL[p]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p id={`${id}-hint`} className="text-xs text-fg-muted">
          {ZONE_PROFILE_HINT[value.profile]}
        </p>
      </div>
      {value.profile === "custom" ? (
        <CustomRulesField value={value.customRules} onChange={(customRules) => onChange({ ...value, customRules })} form={form} />
      ) : null}
    </>
  );
}

function PlannedWindow({ value, onChange, form }: { value: ZoneInputs; onChange: (z: ZoneInputs) => void; form: FormErrors }) {
  const t = useTranslations("airspace");
  const offset = browserOffsetMinutes(value.date, value.start);
  return (
    <>
      <SwitchField
        label={t("window.label")}
        checked={value.windowOn}
        onChange={(windowOn) => onChange({ ...value, windowOn })}
        hint={t("window.hint")}
      />
      {value.windowOn ? (
        <>
          <DateTimeField
            label={t("window.date")}
            type="date"
            value={value.date}
            onChange={(date) => onChange({ ...value, date })}
            validate={(v) => (!v ? t("window.enterDate") : isIsoDate(v) ? null : t("window.realDate"))}
            form={form}
          />
          <div className="grid grid-cols-2 gap-3">
            <DateTimeField
              label={t("window.start")}
              type="time"
              value={value.start}
              onChange={(start) => onChange({ ...value, start })}
              validate={(v) => (isHhmm(v) ? null : t("window.enterTime"))}
              form={form}
            />
            <DateTimeField
              label={t("window.end")}
              type="time"
              value={value.end}
              onChange={(end) => onChange({ ...value, end })}
              validate={(v) => (!isHhmm(v) ? t("window.enterTime") : v === value.start ? t("window.sameAsStart") : null)}
              hint={isHhmm(value.start) && isHhmm(value.end) && value.end < value.start ? t("window.nextDay") : undefined}
              form={form}
            />
          </div>
          <p className="text-xs text-fg-muted">{t("window.localTimes", { offset: formatUtcOffset(offset) })}</p>
        </>
      ) : null}
    </>
  );
}

/** Property names of a dataset's features, without the `_` system ones (first 500 features). */
function useColumns(fileId: string): string[] {
  const features = useFeatures(fileId).data;
  return React.useMemo(() => {
    const keys = new Set<string>();
    for (const f of (features?.features ?? []).slice(0, 500)) {
      for (const k of Object.keys(f.properties ?? {})) if (!k.startsWith("_")) keys.add(k);
    }
    return [...keys].sort((a, b) => a.localeCompare(b));
  }, [features]);
}

function ColumnSelect({
  label,
  value,
  columns,
  autoLabel,
  onChange,
}: {
  label: string;
  value: string | null | undefined;
  columns: string[];
  autoLabel: string;
  onChange: (v: string | null) => void;
}) {
  const id = React.useId();
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <Select value={value ?? AUTO} onValueChange={(v) => onChange(v === AUTO ? null : v)}>
        <SelectTrigger id={id} className="h-8 text-sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={AUTO}>{autoLabel}</SelectItem>
          {columns.map((c) => (
            <SelectItem key={c} value={c}>
              {c}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function LayerMapping({ file, mapping, onChange }: { file: FileInfo; mapping: ZoneLayerMapping; onChange: (m: ZoneLayerMapping) => void }) {
  const t = useTranslations("airspace");
  const columns = useColumns(file.id);
  const layerId = React.useId();
  const kindId = React.useId();
  const set = (patch: Partial<ZoneLayerMapping>) => onChange({ ...mapping, ...patch });
  return (
    <fieldset className="space-y-2 rounded border border-border p-2">
      <legend className="px-1 text-xs font-medium text-fg-muted">{t("layerColumns.legend", { file: file.filename })}</legend>
      <div className="grid grid-cols-2 gap-2">
        <ColumnSelect label={t("layerColumns.zoneKind")} value={mapping.zone_field} columns={columns} autoLabel={t("layerColumns.zoneKindAuto")} onChange={(zone_field) => set({ zone_field })} />
        <div className="space-y-1">
          <Label htmlFor={kindId} className="text-xs">
            {t("layerColumns.otherwise")}
          </Label>
          <Select value={mapping.default_zone ?? "red"} onValueChange={(v) => set({ default_zone: v as ZoneKind })}>
            <SelectTrigger id={kindId} className="h-8 text-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ZONE_KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {ZONE_LABEL[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <ColumnSelect label={t("layerColumns.ceiling")} value={mapping.ceiling_field} columns={columns} autoLabel={t("layerColumns.ceilingAuto")} onChange={(ceiling_field) => set({ ceiling_field })} />
        {file.layers.length > 1 ? (
          <div className="space-y-1">
            <Label htmlFor={layerId} className="text-xs">
              {t("layerColumns.layer")}
            </Label>
            <Select value={mapping.layer ?? AUTO} onValueChange={(v) => set({ layer: v === AUTO ? null : v })}>
              <SelectTrigger id={layerId} className="h-8 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={AUTO}>{t("layerColumns.everyLayer")}</SelectItem>
                {file.layers.map((l) => (
                  <SelectItem key={l.name} value={l.name}>
                    {l.name || t("layerColumns.layer")}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : (
          <span aria-hidden />
        )}
        <ColumnSelect label={t("layerColumns.validFrom")} value={mapping.valid_from_field} columns={columns} autoLabel={t("layerColumns.validFromAuto")} onChange={(valid_from_field) => set({ valid_from_field })} />
        <ColumnSelect label={t("layerColumns.validTo")} value={mapping.valid_to_field} columns={columns} autoLabel={t("layerColumns.validToAuto")} onChange={(valid_to_field) => set({ valid_to_field })} />
      </div>
    </fieldset>
  );
}

const LAYERS_SHOWN = 5;

export function ZoneLayersField({ value, onChange }: { value: ZoneLayers; onChange: (layers: ZoneLayers) => void }) {
  const t = useTranslations("airspace");
  // Only this browser's own uploads: zones are your data, not whatever else is on the server.
  const files = useMyFiles(30).data?.items ?? [];
  const [showAll, setShowAll] = React.useState(false);
  const usable = files.filter((f) => f.status === "COMPLETED" && hasPolygons(f));
  const chosen = new Set(Object.keys(value));
  const shown = showAll ? usable : usable.filter((f, i) => i < LAYERS_SHOWN || chosen.has(f.id));
  // A chosen dataset that is no longer listed (older than the list) stays chosen.
  const missing = [...chosen].filter((id) => !usable.some((f) => f.id === id));
  const toggle = (id: string, on: boolean) => {
    const layers = { ...value };
    if (on) layers[id] = layers[id] ?? {};
    else delete layers[id];
    onChange(layers);
  };
  if (usable.length === 0 && missing.length === 0) {
    return <p className="text-xs text-fg-muted">{t("zoneLayers.none")}</p>;
  }
  return (
    <div className="space-y-3">
      {shown.map((f) => (
        <div key={f.id} className="space-y-2">
          <SwitchField
            label={f.filename}
            checked={chosen.has(f.id)}
            onChange={(on) => toggle(f.id, on)}
            hint={t("zoneLayers.featureHint", { count: f.feature_count })}
          />
          {chosen.has(f.id) ? (
            <LayerMapping file={f} mapping={value[f.id] ?? {}} onChange={(m) => onChange({ ...value, [f.id]: m })} />
          ) : null}
        </div>
      ))}
      {usable.length > LAYERS_SHOWN ? (
        <button type="button" className="text-xs font-medium text-accent-text underline underline-offset-4" onClick={() => setShowAll((v) => !v)}>
          {showAll ? t("zoneLayers.showFewer") : t("zoneLayers.showAll", { count: formatNumber(usable.length) })}
        </button>
      ) : null}
      {missing.length > 0 ? (
        <p className="text-xs text-fg-muted">
          {t("zoneLayers.missing", { count: missing.length })}{" "}
          <button type="button" className="font-medium text-accent-text underline underline-offset-4" onClick={() => onChange(Object.fromEntries(Object.entries(value).filter(([id]) => !missing.includes(id))))}>
            {t("zoneLayers.stopUsing", { count: missing.length })}
          </button>
        </p>
      ) : null}
    </div>
  );
}

function AerodromeStatus({ value, onChange, analysis }: { value: ZoneInputs; onChange: (z: ZoneInputs) => void; analysis: AnalysisInfo | null }) {
  const t = useTranslations("airspace");
  const units = useUnits();
  const result = analysis?.status === "COMPLETED" ? (analysis.result as AirspaceResult | null) : null;
  const aerodromes = (result?.nearest_aerodromes ?? []).filter((a) => a.operational !== null && a.operational !== undefined);
  if (aerodromes.length === 0) {
    return <p className="text-xs text-fg-muted">{t("aerodromes.none")}</p>;
  }
  return (
    <ul className="space-y-2" aria-label={t("aerodromes.listLabel")}>
      {aerodromes.map((a) => {
        const set = value.operational[a.ident];
        const how = t(set !== undefined ? "aerodromes.setByYou" : a.scheduled_service ? "aerodromes.scheduled" : "aerodromes.byType");
        return (
          <li key={a.ident}>
            <SwitchField
              label={t("aerodromes.operational", { ident: a.ident, name: a.name })}
              checked={set ?? a.operational === true}
              onChange={(on) => onChange({ ...value, operational: { ...value.operational, [a.ident]: on } })}
              hint={t("aerodromes.hint", { distance: formatLength(a.distance_km * 1000, units), how })}
            />
          </li>
        );
      })}
    </ul>
  );
}

export function ZoneInputsFields({
  value,
  onChange,
  form,
  fieldsKey,
  analysis,
}: {
  value: ZoneInputs;
  onChange: (z: ZoneInputs) => void;
  form: FormErrors;
  fieldsKey: number;
  analysis: AnalysisInfo | null;
}) {
  const t = useTranslations("airspace");
  const count = Object.keys(value.layers).length;
  return (
    <React.Fragment key={fieldsKey}>
      <ModuleSection title={t("zoneSections.rules")}>
        <ZoneRulesField value={value} onChange={(r) => onChange({ ...value, ...r })} form={form} />
        <PlannedWindow value={value} onChange={onChange} form={form} />
      </ModuleSection>
      <ModuleSection title={count > 0 ? t("zoneSections.layersCount", { count: formatNumber(count) }) : t("zoneSections.layers")}>
        <ZoneLayersField value={value.layers} onChange={(layers) => onChange({ ...value, layers })} />
      </ModuleSection>
      <ModuleSection title={t("zoneSections.aerodromes")}>
        <AerodromeStatus value={value} onChange={onChange} analysis={analysis} />
      </ModuleSection>
    </React.Fragment>
  );
}
