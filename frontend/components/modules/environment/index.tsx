"use client";

/**
 * Environment module: sunrise, sunset and civil twilight with a daylight-profile check of the
 * planned window, the sun's elevation over the day, the WMM2025 magnetic field, a power-law wind
 * estimate at the planned height and proximity to power lines, substations and communication
 * masts. Everything is evidence (times, angles, field values, margins, distances), never a
 * go/no-go. The API computes in UTC; the browser's zone offset only labels the local times.
 */

import * as React from "react";
import type { PickingInfo } from "@deck.gl/core";
import { Sun } from "lucide-react";
import { useTranslations } from "next-intl";
import type { RGBA } from "@/lib/colors";
import {
  formatBearing,
  formatCoord,
  formatDate,
  formatDuration,
  formatHeight,
  formatLength,
  formatNumber,
  formatSpeed,
  lengthParts,
  localizeUnits,
  speedParts,
} from "@/lib/format";
import { DAYLIGHT_PROFILE_LABEL, DAYLIGHT_SEGMENT_LABEL, DAYLIGHT_STATUS_LABEL, EMI_KIND_LABEL } from "@/lib/labels";
import { tr } from "@/lib/messages";
import {
  MODULE_META,
  type LegendItem,
  type LegendSpec,
  type ModuleDefinition,
  type ModuleLayerContext,
  type ModuleLayerOutput,
  type ModulePanelProps,
  type ModuleResultsProps,
} from "@/lib/modules";
import { useMeta } from "@/lib/queries";
import { useUi, useUnits } from "@/lib/store";
import {
  analysisResult,
  type AnalysisInfo,
  type DaylightProfile,
  type DaylightSegment,
  type DaylightSegmentStatus,
  type EmiItem,
  type EmiKind,
  type EnvironmentParams,
  type EnvironmentResult,
  type SunEvent,
  type WindAtHeight,
} from "@/lib/types";
import { geoJsonLayer, mapPalette, pointLayer, textLabelLayer, type MapPalette } from "@/components/map/layers/common";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { KpiGrid, KpiTile, type KpiTone } from "@/components/ui/kpi-tile";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAnalysisRunner } from "@/components/workspace/analysis-runner";
import { PlanStartHint } from "@/components/workspace/plan-start";
import {
  Advanced,
  DemCaveat,
  Disclaimer,
  FormErrorSummary,
  InputHint,
  IssueList,
  ModuleSection,
  NumField,
  RunButton,
  SwitchField,
  SyntheticNote,
  ToneBadge,
  currentUnits,
  pointBounds,
  resultLayer,
  useFocusMap,
  useFormErrors,
} from "../shared";
import { ResetFormButton, paramBoolean, paramChoice, paramNumber, useFormFromAnalysis } from "../analysis-form";
import { BatchToggle, batchDisabledReason, withBatch } from "../batch";
import { batchFeatureCount, batchFromParams, batchParams } from "@/lib/batch";
import { DaylightRibbon } from "./daylight-ribbon";
import { DateTimeField } from "./fields";
import { SunElevationChart } from "./sun-chart";
import {
  BROWSER_ZONE,
  browserOffsetMinutes,
  browserZoneName,
  defaultPlan,
  isHhmm,
  isIsoDate,
  localWithDay,
  offsetChoices,
  offsetLabel,
} from "./time";

const PROFILES: readonly DaylightProfile[] = ["india_daylight", "faa_107", "custom"];

// same defaults as airbrief_core EnvironmentParams
const DEFAULTS = {
  windowOn: true,
  profile: "india_daylight" as DaylightProfile,
  minSun: 0,
  height: 120,
  windOn: false,
  referenceHeight: 10,
  shear: 1 / 7,
  emiOn: true,
  emiRadius: 300,
  sunMin: 30,
  sunMax: 60,
} as const;

/** Heights matching the usual ceilings; in imperial they show as whole feet but keep these exact metres. */
const HEIGHT_PRESETS: readonly number[] = [30, 60, 120];
const EMI_RADIUS_PRESETS: readonly number[] = [100, 300, 1000];

/**
 * Shear exponents and rated wind limits come from /api/meta/ (airbrief_core SHEAR_PRESETS and
 * WIND_LIMIT_PRESETS, with sources). These copies cover the first render and an older API.
 */
const SHEAR_PRESETS: readonly { key: string; label: string; exponent: number }[] = [
  { key: "open_water", label: tr("environment.shearPreset.open_water"), exponent: 0.11 },
  { key: "open_land", label: tr("environment.shearPreset.open_land"), exponent: 1 / 7 },
  { key: "suburbs", label: tr("environment.shearPreset.suburbs"), exponent: 0.25 },
  { key: "city", label: tr("environment.shearPreset.city"), exponent: 0.4 },
];
const WIND_LIMIT_PRESETS: readonly number[] = [10.7, 12, 15];

const LINE_KINDS: ReadonlySet<EmiKind> = new Set(["power_line", "minor_line", "cable"]);

/** Most EMI labels drawn on the map (the table lists every item). */
const MAX_MAP_LABELS = 12;

function sameNumber(a: number | null, b: number): boolean {
  return a !== null && Math.abs(a - b) < 1e-6;
}

function EnvironmentPanel({ file, features, selectedFeatures, analysis }: ModulePanelProps) {
  const t = useTranslations("environment");
  const runner = useAnalysisRunner();
  const form = useFormErrors();
  const meta = useMeta().data;
  const shearPresets = meta?.shear_presets ? Object.values(meta.shear_presets) : SHEAR_PRESETS;
  // two of the aircraft share 12 m/s, and the radios need distinct values
  const limitPresets = meta?.wind_limit_presets
    ? [...new Set(Object.values(meta.wind_limit_presets).map((p) => p.wind_limit_ms))].sort((a, b) => a - b)
    : WIND_LIMIT_PRESETS;
  const [initial] = React.useState(() => defaultPlan());
  const [date, setDate] = React.useState<string>(initial.date);
  const [windowOn, setWindowOn] = React.useState<boolean>(DEFAULTS.windowOn);
  const [start, setStart] = React.useState<string>(initial.start);
  const [end, setEnd] = React.useState<string>(initial.end);
  const [zone, setZone] = React.useState<string>(BROWSER_ZONE);
  const [profile, setProfile] = React.useState<DaylightProfile>(DEFAULTS.profile);
  const [minSun, setMinSun] = React.useState<number | null>(DEFAULTS.minSun);
  const [height, setHeight] = React.useState<number | null>(DEFAULTS.height);
  const [windOn, setWindOn] = React.useState<boolean>(DEFAULTS.windOn);
  const [wind, setWind] = React.useState<number | null>(null);
  const [gust, setGust] = React.useState<number | null>(null);
  const [referenceHeight, setReferenceHeight] = React.useState<number | null>(DEFAULTS.referenceHeight);
  const [shear, setShear] = React.useState<number | null>(DEFAULTS.shear);
  const [limit, setLimit] = React.useState<number | null>(null);
  const [emiOn, setEmiOn] = React.useState<boolean>(DEFAULTS.emiOn);
  const [emiRadius, setEmiRadius] = React.useState<number | null>(DEFAULTS.emiRadius);
  const [sunMin, setSunMin] = React.useState<number | null>(DEFAULTS.sunMin);
  const [sunMax, setSunMax] = React.useState<number | null>(DEFAULTS.sunMax);
  const [batch, setBatch] = React.useState(false);
  const [keyProperty, setKeyProperty] = React.useState<string | null>(null);

  /** Every field from stored parameters; `{}` (Reset) gives today, the next hour and the defaults. */
  const applyParams = (p: Readonly<Record<string, unknown>>) => {
    const fresh = Object.keys(p).length === 0;
    const now = defaultPlan();
    const day = typeof p.date === "string" && isIsoDate(p.date) ? p.date : now.date;
    const ws = typeof p.window_start === "string" && isHhmm(p.window_start) ? p.window_start : null;
    const we = typeof p.window_end === "string" && isHhmm(p.window_end) ? p.window_end : null;
    setDate(day);
    setWindowOn(fresh ? DEFAULTS.windowOn : ws !== null && we !== null);
    setStart(ws ?? now.start);
    setEnd(we ?? now.end);
    const offset = paramNumber(p, "utc_offset_min", null);
    setZone(offset === null || offset === browserOffsetMinutes(day, ws) ? BROWSER_ZONE : String(offset));
    setProfile(paramChoice(p, "daylight_profile", PROFILES, DEFAULTS.profile));
    setMinSun(paramNumber(p, "min_sun_elevation_deg", DEFAULTS.minSun));
    setHeight(paramNumber(p, "height_agl_m", DEFAULTS.height));
    const surface = paramNumber(p, "surface_wind_ms", null);
    setWindOn(surface !== null);
    setWind(surface);
    setGust(paramNumber(p, "gust_ms", null));
    setReferenceHeight(paramNumber(p, "reference_height_m", DEFAULTS.referenceHeight));
    setShear(paramNumber(p, "shear_exponent", DEFAULTS.shear));
    setLimit(paramNumber(p, "wind_limit_ms", null));
    setEmiOn(paramBoolean(p, "include_emi", DEFAULTS.emiOn));
    setEmiRadius(paramNumber(p, "emi_radius_m", DEFAULTS.emiRadius));
    setSunMin(paramNumber(p, "sun_min_deg", DEFAULTS.sunMin));
    setSunMax(paramNumber(p, "sun_max_deg", DEFAULTS.sunMax));
    const b = batchFromParams(p);
    setBatch(b.on);
    setKeyProperty(b.keyProperty);
  };
  const { markStarted, setFields, fieldsKey } = useFormFromAnalysis(analysis, applyParams);

  const browserOffset = browserOffsetMinutes(date, windowOn ? start : null);
  const offset = zone === BROWSER_ZONE ? browserOffset : Number(zone);
  const zoneName = React.useMemo(() => browserZoneName(), []);
  const choices = offsetChoices(zone === BROWSER_ZONE ? null : Number(zone));
  const year = isIsoDate(date) ? Number(date.slice(0, 4)) : null;
  const shearPreset = shearPresets.find((s) => sameNumber(shear, s.exponent))?.key ?? "";

  const ready = file?.status === "COMPLETED";
  const batchCount = batchFeatureCount(features, selectedFeatures);
  const disabledReason = !file
    ? t("panel.noFile")
    : !ready
      ? t("panel.waitProcessing")
      : batchDisabledReason("environment", batch, batchCount);

  const onRun = form.guard(() => {
    const params: Partial<EnvironmentParams> = {
      date,
      utc_offset_min: offset,
      daylight_profile: profile,
      height_agl_m: height ?? DEFAULTS.height,
      include_emi: emiOn,
      sun_min_deg: sunMin ?? DEFAULTS.sunMin,
      sun_max_deg: sunMax ?? DEFAULTS.sunMax,
      ...batchParams(batch, keyProperty),
    };
    if (windowOn) {
      params.window_start = start;
      params.window_end = end;
    }
    if (profile === "custom") params.min_sun_elevation_deg = minSun ?? DEFAULTS.minSun;
    if (windOn && wind !== null) {
      params.surface_wind_ms = wind;
      params.gust_ms = gust;
      params.reference_height_m = referenceHeight ?? DEFAULTS.referenceHeight;
      params.shear_exponent = shear ?? DEFAULTS.shear;
      params.wind_limit_ms = limit;
    }
    if (emiOn) params.emi_radius_m = emiRadius ?? DEFAULTS.emiRadius;
    void runner.run("environment", params).then((info) => {
      if (info) markStarted(info.id);
    });
  });

  return (
    <form className="space-y-4 text-sm" onSubmit={(e) => e.preventDefault()} aria-label={t("panel.formLabel")}>
      {!file ? (
        <PlanStartHint purpose={t("panel.startPurpose")} />
      ) : (
        <InputHint>
          {selectedFeatures.length > 0 ? t("panel.selectedHint", { count: selectedFeatures.length }) : t("panel.allHint")}
        </InputHint>
      )}
      <FormErrorSummary form={form} />

      <ModuleSection title={t("panel.when")}>
        <React.Fragment key={fieldsKey}>
          <DateTimeField
            label={t("panel.date")}
            type="date"
            value={date}
            onChange={setDate}
            validate={(v) => (!v ? t("panel.enterDate") : isIsoDate(v) ? null : t("panel.enterRealDate"))}
            hint={year !== null && (year < 2025 || year > 2029) ? t("panel.wmmExtrapolated") : undefined}
            form={form}
          />
          <SwitchField
            label={t("panel.plannedWindow")}
            checked={windowOn}
            onChange={setWindowOn}
            hint={t("panel.plannedWindowHint")}
          />
          {windowOn ? (
            <div className="grid grid-cols-2 gap-3">
              <DateTimeField
                label={t("panel.start")}
                type="time"
                value={start}
                onChange={setStart}
                validate={(v) => (isHhmm(v) ? null : t("panel.enterTime"))}
                form={form}
              />
              <DateTimeField
                label={t("panel.end")}
                type="time"
                value={end}
                onChange={setEnd}
                validate={(v) => (!isHhmm(v) ? t("panel.enterTime") : v === start ? t("panel.endDiffers") : null)}
                hint={isHhmm(start) && isHhmm(end) && end < start ? t("panel.endsNextDay") : undefined}
                form={form}
              />
            </div>
          ) : null}
        </React.Fragment>
        <p className="text-xs text-fg-muted">
          {zone !== BROWSER_ZONE
            ? t("panel.timesChosen", { offset: offsetLabel(offset) })
            : zoneName
              ? t("panel.timesBrowserNamed", { offset: offsetLabel(offset), name: zoneName })
              : t("panel.timesBrowser", { offset: offsetLabel(offset) })}
        </p>
      </ModuleSection>

      <ModuleSection title={t("panel.daylightProfile")}>
        <div className="space-y-1.5">
          <Label htmlFor="environment-profile">{t("panel.daylightProfile")}</Label>
          <Select value={profile} onValueChange={(v) => setProfile(PROFILES.includes(v as DaylightProfile) ? (v as DaylightProfile) : DEFAULTS.profile)}>
            <SelectTrigger id="environment-profile" aria-describedby="environment-profile-hint">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PROFILES.map((p) => (
                <SelectItem key={p} value={p}>
                  {DAYLIGHT_PROFILE_LABEL[p]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p id="environment-profile-hint" className="text-xs text-fg-muted">
            {t(`panel.profileHint.${profile}`)}
          </p>
        </div>
        {profile === "custom" ? (
          <NumField
            key={fieldsKey}
            label={t("panel.minSun")}
            unit="°"
            value={minSun}
            onChange={setMinSun}
            min={-18}
            max={60}
            step={1}
            hint={t("panel.minSunHint")}
            form={form}
          />
        ) : null}
      </ModuleSection>

      <ModuleSection title={t("panel.plannedHeight")}>
        <NumField
          key={fieldsKey}
          label={t("panel.height")}
          unit="m"
          value={height}
          onChange={setHeight}
          min={1}
          max={1500}
          hint={t("panel.heightHint")}
          presets={{ metric: HEIGHT_PRESETS, label: t("panel.heightPresets") }}
          form={form}
        />
      </ModuleSection>

      <ModuleSection title={t("panel.wind")}>
        <SwitchField label={t("panel.windAtHeight")} checked={windOn} onChange={setWindOn} hint={t("panel.windAtHeightHint")} />
        {windOn ? (
          <div key={fieldsKey} className="space-y-3 rounded border border-border p-3">
            <NumField label={t("panel.surfaceWind")} unit="m/s" value={wind} onChange={setWind} min={0} max={75} hint={t("panel.surfaceWindHint")} form={form} />
            <NumField
              label={t("panel.gust")}
              unit="m/s"
              value={gust}
              onChange={setGust}
              min={0}
              max={100}
              optional
              validate={(v) => (v !== null && wind !== null && v < wind ? t("panel.gustTooLow") : null)}
              form={form}
            />
            <NumField
              label={t("panel.referenceHeight")}
              unit="m"
              value={referenceHeight}
              onChange={setReferenceHeight}
              min={1}
              max={500}
              hint={t("panel.referenceHeightHint")}
              form={form}
            />
            <div className="space-y-1.5">
              <ToggleGroup
                type="single"
                aria-label={t("panel.terrainPresets")}
                value={shearPreset}
                onValueChange={(v) => {
                  const picked = shearPresets.find((s) => s.key === v);
                  if (picked) setShear(picked.exponent);
                }}
                className="flex-wrap"
              >
                {shearPresets.map((s) => (
                  <ToggleGroupItem key={s.key} value={s.key}>
                    {s.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <NumField
                label={t("panel.shear")}
                value={shear}
                onChange={setShear}
                min={0}
                max={0.6}
                step={0.01}
                decimals={3}
                hint={t("panel.shearHint")}
                form={form}
              />
            </div>
            <NumField
              label={t("panel.windLimit")}
              unit="m/s"
              value={limit}
              onChange={setLimit}
              min={0.1}
              max={100}
              optional
              presets={{ metric: limitPresets, label: t("panel.windLimitPresets") }}
              hint={t("panel.windLimitHint")}
              form={form}
            />
          </div>
        ) : null}
      </ModuleSection>

      <ModuleSection title={t("panel.interference")}>
        <SwitchField label={t("panel.emi")} checked={emiOn} onChange={setEmiOn} hint={t("panel.emiHint")} />
        {emiOn ? (
          <NumField
            key={fieldsKey}
            label={t("panel.searchDistance")}
            unit="m"
            value={emiRadius}
            onChange={setEmiRadius}
            min={10}
            max={5000}
            presets={{ metric: EMI_RADIUS_PRESETS, label: t("panel.searchDistancePresets") }}
            form={form}
          />
        ) : null}
        {file ? (
          <BatchToggle
            kind="environment"
            on={batch}
            onChange={setBatch}
            keyProperty={keyProperty}
            onKeyProperty={setKeyProperty}
            features={features}
            count={batchCount}
            selection={selectedFeatures.length > 0}
          />
        ) : null}
      </ModuleSection>

      <Advanced form={form}>
        <div className="space-y-1.5">
          <Label htmlFor="environment-zone">{t("panel.zone")}</Label>
          <Select value={zone} onValueChange={setZone}>
            <SelectTrigger id="environment-zone" aria-describedby="environment-zone-hint">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={BROWSER_ZONE}>
                {zoneName
                  ? t("panel.browserZoneNamed", { offset: offsetLabel(browserOffset), name: zoneName })
                  : t("panel.browserZone", { offset: offsetLabel(browserOffset) })}
              </SelectItem>
              {choices.map((m) => (
                <SelectItem key={m} value={String(m)}>
                  {offsetLabel(m)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p id="environment-zone-hint" className="text-xs text-fg-muted">
            {t("panel.zoneHint")}
          </p>
        </div>
        <React.Fragment key={fieldsKey}>
          <NumField
            label={t("panel.sunWindowFrom")}
            unit="°"
            value={sunMin}
            onChange={setSunMin}
            min={0}
            max={89}
            step={1}
            hint={t("panel.sunWindowFromHint")}
            form={form}
          />
          <NumField
            label={t("panel.sunWindowTo")}
            unit="°"
            value={sunMax}
            onChange={setSunMax}
            min={1}
            max={90}
            step={1}
            validate={(v) => (v !== null && sunMin !== null && v <= sunMin ? t("panel.sunWindowToTooLow") : null)}
            form={form}
          />
        </React.Fragment>
      </Advanced>

      {runner.error ? (
        <ErrorState
          compact
          error={runner.error}
          title={t("panel.couldNotStart")}
          onRetry={disabledReason ? undefined : onRun}
          retrying={runner.isPending}
        />
      ) : null}
      <RunButton onRun={onRun} pending={runner.isPending} disabledReason={disabledReason} label={t("panel.run")} />
      <ResetFormButton onReset={() => setFields({})} />
    </form>
  );
}

function eventText(event: SunEvent | null): string {
  return event ? localWithDay(event.local, event.day_offset) : tr("environment.results.none");
}

function degreesText(value: number, decimals = 1): string {
  return `${formatNumber(value, { decimals })}°`;
}

function emiFeatureName(item: EmiItem): string {
  const head = item.voltage_kv !== null ? `${formatNumber(item.voltage_kv)} kV ${EMI_KIND_LABEL[item.kind].toLowerCase()}` : EMI_KIND_LABEL[item.kind];
  return item.name ? `${head} · ${item.name}` : head;
}

function emiDistanceText(item: EmiItem, units: ReturnType<typeof useUnits>): string {
  if (!item.inside) return formatLength(item.distance_m, units);
  return LINE_KINDS.has(item.kind) ? tr("environment.results.crosses") : tr("environment.results.inside");
}

const STATUS_TONE: Readonly<Record<DaylightSegmentStatus, "neutral" | "info" | "warn">> = {
  allowed: "neutral",
  lighting: "info",
  outside: "warn",
};

/** Mean wind and gust against the rated limit, as bars on one scale (with a text equivalent). */
function WindMargin({ wind, units }: { wind: WindAtHeight; units: ReturnType<typeof useUnits> }) {
  const t = useTranslations("environment");
  const top = Math.max(wind.wind_limit_ms ?? 0, wind.gust_at_height_ms ?? 0, wind.wind_at_height_ms, 0.1) * 1.15;
  const pct = (v: number) => `${Math.min(100, (v / top) * 100)}%`;
  const statement = localizeUnits(wind.statement, units);
  return (
    <div className="space-y-1.5">
      <div className="relative h-6 w-full overflow-hidden rounded border border-border bg-surface" role="img" aria-label={statement}>
        {wind.gust_at_height_ms !== null ? (
          <div
            className="absolute inset-y-0 left-0"
            style={{
              width: pct(wind.gust_at_height_ms),
              backgroundImage: "repeating-linear-gradient(135deg, rgb(var(--accent-rgb) / 0.5) 0 3px, transparent 3px 6px)",
            }}
          />
        ) : null}
        <div className="absolute left-0 top-1 bottom-1 bg-accent/70" style={{ width: pct(wind.wind_at_height_ms) }} />
        {wind.wind_limit_ms !== null ? (
          <div className="absolute inset-y-0 border-l-2 border-fg" style={{ left: pct(wind.wind_limit_ms) }} />
        ) : null}
      </div>
      <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-fg-muted" aria-label={t("results.windLegend")}>
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-3 w-5 rounded-sm bg-accent/70" />
          {t("results.mean", { speed: formatSpeed(wind.wind_at_height_ms, units) })}
        </li>
        {wind.gust_at_height_ms !== null ? (
          <li className="flex items-center gap-1.5">
            <span
              aria-hidden
              className="inline-block h-3 w-5 rounded-sm border border-border"
              style={{ backgroundImage: "repeating-linear-gradient(135deg, rgb(var(--accent-rgb) / 0.5) 0 3px, transparent 3px 6px)" }}
            />
            {t("results.gusts", { speed: formatSpeed(wind.gust_at_height_ms, units) })}
          </li>
        ) : null}
        {wind.wind_limit_ms !== null ? (
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="inline-block h-3 w-0 border-l-2 border-fg" />
            {t("results.ratedLimit", { speed: formatSpeed(wind.wind_limit_ms, units) })}
          </li>
        ) : null}
      </ul>
      <p className="text-xs text-fg-muted">
        {t("results.windFormula", {
          surface: formatSpeed(wind.surface_wind_ms, units),
          reference: formatHeight(wind.reference_height_m, units),
          height: formatHeight(wind.height_agl_m, units),
          exponent: formatNumber(wind.shear_exponent, { maximumFractionDigits: 3 }),
          factor: formatNumber(wind.factor, { maximumFractionDigits: 3 }),
        })}
      </p>
    </div>
  );
}

function MagneticFacts({ result, units }: { result: EnvironmentResult; units: ReturnType<typeof useUnits> }) {
  const t = useTranslations("environment");
  const m = result.magnetic;
  const items: { term: string; value: string }[] = [
    {
      term: t("results.declination"),
      value: t("results.declinationValue", {
        declination: degreesText(m.declination_deg, 2),
        change: formatNumber(m.declination_change_deg_per_year * 60, { signed: true, maximumFractionDigits: 1 }),
      }),
    },
    { term: t("results.inclination"), value: degreesText(m.inclination_deg, 2) },
    { term: t("results.horizontalIntensity"), value: `${formatNumber(m.horizontal_nt, { maximumFractionDigits: 0 })} nT` },
    { term: t("results.totalIntensity"), value: `${formatNumber(m.total_nt, { maximumFractionDigits: 0 })} nT` },
  ];
  if (m.grid_variation_deg !== null) items.push({ term: t("results.gridVariation"), value: degreesText(m.grid_variation_deg, 2) });
  items.push(
    { term: t("results.model"), value: t("results.modelValue", { model: m.model, date: formatDate(m.valid_until, { withTime: false, utc: true }) }) },
    {
      term: t("results.evaluatedAt"),
      value: t("results.evaluatedAtValue", { height: formatHeight(m.altitude_m, units), year: formatNumber(m.decimal_year, { decimals: 2 }) }),
    },
  );
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-2">
      {items.map((i) => (
        <div key={i.term} className="min-w-0">
          <dt className="text-xs text-fg-muted">{i.term}</dt>
          <dd className="num break-words">{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function EnvironmentResults({ analysis }: ModuleResultsProps) {
  const t = useTranslations("environment");
  const units = useUnits();
  const focus = useFocusMap();
  const setHighlight = useUi((s) => s.setResultHighlight);
  const [selectedEmi, setSelectedEmi] = React.useState<string | null>(null);
  const analysisId = analysis?.id ?? null;
  React.useEffect(() => {
    // A different analysis: forget the row picked in the previous one.
    setSelectedEmi(null);
    setHighlight(null);
  }, [analysisId, setHighlight]);
  const result = analysisResult(analysis, "environment");

  const emiColumns = React.useMemo<DataTableColumn<EmiItem>[]>(
    () => [
      { id: "feature", header: t("results.feature"), rowHeader: true, cell: (i) => emiFeatureName(i), sortValue: (i) => EMI_KIND_LABEL[i.kind] },
      {
        id: "voltage",
        header: t("results.voltage"),
        numeric: true,
        cell: (i) => (i.voltage_kv !== null ? `${formatNumber(i.voltage_kv)} kV` : i.source === "power" ? t("results.notTagged") : "—"),
        sortValue: (i) => i.voltage_kv,
      },
      { id: "distance", header: t("results.distance"), numeric: true, cell: (i) => emiDistanceText(i, units), sortValue: (i) => i.distance_m },
      {
        id: "height",
        header: t("results.height"),
        numeric: true,
        cell: (i) => (i.height_m !== null ? formatHeight(i.height_m, units) : "—"),
        sortValue: (i) => i.height_m,
      },
      {
        id: "source",
        header: t("results.source"),
        cell: (i) => (i.source === "power" ? t("results.powerLayer") : t("results.obstacleLayer")),
        sortValue: (i) => i.source,
      },
    ],
    [t, units],
  );

  const windowColumns = React.useMemo<DataTableColumn<DaylightSegment>[]>(
    () => [
      { id: "kind", header: t("results.sun"), rowHeader: true, cell: (s) => DAYLIGHT_SEGMENT_LABEL[s.kind], sortValue: (s) => s.start_minute },
      {
        id: "status",
        header: t("results.profile"),
        cell: (s) => <ToneBadge tone={STATUS_TONE[s.status]} label={DAYLIGHT_STATUS_LABEL[s.status]} />,
        sortValue: (s) => s.status,
      },
      { id: "start", header: t("results.start"), numeric: true, cell: (s) => s.start_local, sortValue: (s) => s.start_minute },
      { id: "end", header: t("results.end"), numeric: true, cell: (s) => s.end_local, sortValue: (s) => s.end_minute },
      { id: "duration", header: t("results.duration"), numeric: true, cell: (s) => formatDuration(s.minutes * 60), sortValue: (s) => s.minutes },
    ],
    [t],
  );

  if (!analysis) return null;
  if (!result) {
    return analysis.status === "COMPLETED" ? (
      <EmptyState compact icon={<Sun />} title={t("results.noResult")} description={t("results.noResultDescription")} />
    ) : null;
  }

  const zoneLabel = result.utc_offset_label;
  const dateLabel = formatDate(result.date, { withTime: false, utc: true });
  const sun = result.sun;
  const daylight = result.daylight;
  const magnetic = result.magnetic;
  const wind = result.wind;
  const nearestLine = result.emi.find((i) => i.source === "power" && LINE_KINDS.has(i.kind)) ?? null;
  const powerNotAssessed = result.issues.some((i) => i.code === "power_not_assessed");
  const target = result.geometry_type.includes("Polygon") ? "area" : result.geometry_type.includes("Point") ? "point" : "route";

  const polarText = sun.polar_day ? t("results.polarDay") : sun.polar_night ? t("results.polarNight") : null;
  // Near the polar circles a date can have a sunrise without a sunset (or the reverse).
  const sunriseExplanation =
    polarText ??
    (sun.sunrise
      ? sun.sunrise.azimuth_deg != null
        ? t("results.sunriseAzimuth", { azimuth: formatBearing(sun.sunrise.azimuth_deg), dawn: eventText(sun.civil_dawn) })
        : undefined
      : t("results.noSunrise"));
  const sunsetExplanation =
    polarText ??
    (sun.sunset
      ? sun.sunset.azimuth_deg != null
        ? t("results.sunsetAzimuth", { azimuth: formatBearing(sun.sunset.azimuth_deg) })
        : undefined
      : t("results.noSunset"));
  const duskExplanation = sun.civil_dusk
    ? t("results.duskBelow")
    : sun.polar_night
      ? t("results.duskPolarNight")
      : t("results.duskAllNight");

  let magneticTone: KpiTone = "neutral";
  let magneticToneLabel: string | undefined;
  if (magnetic.blackout) {
    magneticTone = "danger";
    magneticToneLabel = t("results.wmmBlackout");
  } else if (magnetic.caution) {
    magneticTone = "warn";
    magneticToneLabel = t("results.wmmCaution");
  } else if (!magnetic.within_validity) {
    magneticTone = "warn";
    magneticToneLabel = t("results.outsideValidity");
  }

  let windTile: { value: ReturnType<typeof speedParts> | string; explanation: string; tone: KpiTone; toneLabel?: string };
  if (!wind) {
    windTile = { value: t("results.notGiven"), explanation: t("results.windOff"), tone: "neutral" };
  } else {
    const parts: string[] = [];
    if (wind.margin_ms !== null && wind.wind_limit_ms !== null) {
      const values = { margin: formatSpeed(Math.abs(wind.margin_ms), units), limit: formatSpeed(wind.wind_limit_ms, units) };
      parts.push(wind.margin_ms >= 0 ? t("results.marginBelow", values) : t("results.marginAbove", values));
    }
    if (wind.gust_at_height_ms !== null) parts.push(t("results.gustsAt", { speed: formatSpeed(wind.gust_at_height_ms, units) }));
    if (parts.length === 0) {
      parts.push(t("results.fromSurface", { speed: formatSpeed(wind.surface_wind_ms, units), height: formatHeight(wind.reference_height_m, units) }));
    }
    const over = (wind.margin_ms ?? 0) < 0;
    const gustOver = (wind.gust_margin_ms ?? 0) < 0;
    windTile = {
      value: speedParts(wind.wind_at_height_ms, units),
      explanation: parts.join("; "),
      tone: over || gustOver ? "warn" : "neutral",
      toneLabel: over ? t("results.estimateAboveLimit") : gustOver ? t("results.gustsAboveLimit") : undefined,
    };
  }

  let lineTile: { value: ReturnType<typeof lengthParts> | string; explanation: string; tone: KpiTone; toneLabel?: string };
  if (!result.emi_assessed || powerNotAssessed) {
    lineTile = {
      value: t("results.notAssessed"),
      explanation: !result.emi_assessed
        ? result.emi_radius_m === null
          ? t("results.emiSwitchedOff")
          : t("results.noDataPack")
        : t("results.noPowerLayer"),
      tone: "neutral",
    };
  } else if (!nearestLine) {
    lineTile = { value: t("results.none"), explanation: t("results.noPowerLine", { distance: formatLength(result.emi_radius_m, units) }), tone: "neutral" };
  } else {
    lineTile = {
      value: nearestLine.inside ? t("results.crosses") : lengthParts(nearestLine.distance_m, units),
      explanation: emiFeatureName(nearestLine),
      tone: nearestLine.inside ? "warn" : "neutral",
      toneLabel: nearestLine.inside ? t("results.crossesTarget", { target }) : undefined,
    };
  }

  const outside = daylight.minutes_outside ?? 0;
  const lighting = daylight.minutes_lighting ?? 0;
  const facts = result.facts.map((f) => localizeUnits(f, units));

  return (
    <div className="space-y-4">
      <SyntheticNote synthetic={analysis.datapack_synthetic} />
      <p className="text-xs text-fg-muted">
        {t("results.summary", { date: dateLabel, point: formatCoord(result.point[0], result.point[1]), zone: zoneLabel })}
      </p>

      <KpiGrid label={t("results.summaryLabel")}>
        <KpiTile label={t("results.sunrise")} value={eventText(sun.sunrise)} unit={sun.sunrise ? zoneLabel : undefined} explanation={sunriseExplanation} />
        <KpiTile label={t("results.sunset")} value={eventText(sun.sunset)} unit={sun.sunset ? zoneLabel : undefined} explanation={sunsetExplanation} />
        <KpiTile label={t("results.civilDusk")} value={eventText(sun.civil_dusk)} unit={sun.civil_dusk ? zoneLabel : undefined} explanation={duskExplanation} />
        {daylight.window ? (
          <KpiTile
            label={t("results.plannedWindow")}
            value={formatNumber(outside, { maximumFractionDigits: 0 })}
            unit={t("results.minOutside")}
            tone={outside >= 0.5 ? "warn" : lighting >= 0.5 ? "info" : "neutral"}
            toneLabel={
              outside >= 0.5
                ? t("results.outsideProfile")
                : lighting >= 0.5
                  ? t("results.lightingRequired", { minutes: formatNumber(lighting, { maximumFractionDigits: 0 }) })
                  : undefined
            }
            explanation={`${daylight.window.start_local}–${daylight.window.end_local}, ${DAYLIGHT_PROFILE_LABEL[daylight.profile].toLowerCase()}`}
          />
        ) : null}
        <KpiTile
          label={t("results.magneticDeclination")}
          value={degreesText(magnetic.declination_deg)}
          tone={magneticTone}
          toneLabel={magneticToneLabel}
          explanation={t("results.declinationExplanation", {
            direction: Math.abs(magnetic.declination_deg) < 0.05 ? "along" : magnetic.declination_deg > 0 ? "east" : "west",
            inclination: degreesText(magnetic.inclination_deg),
            model: magnetic.model,
          })}
        />
        <KpiTile
          label={t("results.windAt", { height: formatHeight(result.height_agl_m, units) })}
          value={windTile.value}
          explanation={windTile.explanation}
          tone={windTile.tone}
          toneLabel={windTile.toneLabel}
        />
        <KpiTile
          label={t("results.nearestPowerLine")}
          value={lineTile.value}
          explanation={lineTile.explanation}
          tone={lineTile.tone}
          toneLabel={lineTile.toneLabel}
        />
        <KpiTile
          label={t("results.highestSun")}
          value={degreesText(sun.max_elevation_deg)}
          explanation={t("results.solarNoon", { time: eventText(sun.solar_noon), zone: zoneLabel })}
        />
      </KpiGrid>

      {facts.length > 0 ? (
        <ModuleSection title={t("results.evidence")}>
          <ul className="list-disc space-y-0.5 pl-5 text-sm">
            {facts.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </ModuleSection>
      ) : null}

      <DaylightRibbon daylight={daylight} offsetLabel={zoneLabel} dateLabel={dateLabel} />

      {daylight.window ? (
        <ModuleSection title={t("results.plannedWindowCount", { count: daylight.window_segments.length })}>
          <p className="text-sm">{daylight.statement}</p>
          <DataTable
            data={daylight.window_segments}
            columns={windowColumns}
            getRowId={(s) => `${s.start}-${s.kind}`}
            caption={t("results.windowCaption", {
              start: daylight.window.start_local,
              end: daylight.window.end_local,
              profile: DAYLIGHT_PROFILE_LABEL[daylight.profile],
            })}
            dense
          />
        </ModuleSection>
      ) : null}

      <SunElevationChart
        track={sun.track}
        window={daylight.window}
        sunWindow={{ min: result.sun_window.min_deg, max: result.sun_window.max_deg }}
        offsetLabel={zoneLabel}
      />

      <ModuleSection title={t("results.magneticField", { model: magnetic.model })}>
        <MagneticFacts result={result} units={units} />
        <DemCaveat dem={result.dem} className="mt-2" />
      </ModuleSection>

      {wind ? (
        <ModuleSection title={t("results.windAtHeight")}>
          <WindMargin wind={wind} units={units} />
        </ModuleSection>
      ) : null}

      <ModuleSection title={t("results.emiCount", { count: result.emi.length })}>
        <p className="text-xs text-fg-muted">
          {result.emi_radius_m !== null
            ? t("results.emiWithin", { distance: formatLength(result.emi_radius_m, units), target })
            : t("results.emiSwitchedOffRun")}
        </p>
        <DataTable
          data={result.emi}
          columns={emiColumns}
          getRowId={(i) => `emi-${i.id}`}
          caption={t("results.emiCaption")}
          onRowClick={(i) => {
            setSelectedEmi(`emi-${i.id}`);
            setHighlight(`emi-${i.id}`);
            focus(pointBounds(i.lon, i.lat, 250));
          }}
          onRowHover={(i) => setHighlight(i ? `emi-${i.id}` : selectedEmi)}
          selectedRowIds={selectedEmi ? [selectedEmi] : []}
          getRowLabel={(i) => t("results.showOnMap", { name: emiFeatureName(i) })}
          dense
          emptyState={
            <EmptyState
              compact
              title={result.emi_assessed && !powerNotAssessed ? t("results.nothingNearby") : t("results.notAssessed")}
              description={
                result.emi_assessed
                  ? t("results.noEmi", { distance: formatLength(result.emi_radius_m, units) })
                  : t("results.noPackOrOff")
              }
            />
          }
        />
        {result.emi_truncated ? <p className="text-xs text-fg-muted">{t("results.emiTruncated", { count: result.emi.length })}</p> : null}
      </ModuleSection>

      <ModuleSection title={t("results.sunWindow")}>
        <p className="text-sm">
          {result.sun_window.segments.length > 0
            ? t("results.sunWindowSegments", {
                min: formatNumber(result.sun_window.min_deg),
                max: formatNumber(result.sun_window.max_deg),
                segments: result.sun_window.segments.map((s) => `${s.start_local}–${s.end_local}`).join(t("results.sunWindowJoin")),
                duration: formatDuration(result.sun_window.total_minutes * 60),
                zone: zoneLabel,
              })
            : t("results.sunWindowNever", { min: formatNumber(result.sun_window.min_deg) })}
        </p>
      </ModuleSection>

      <IssueList issues={result.issues} />
      <ModuleSection title={t("results.method")}>
        <p className="text-sm">{result.method}</p>
      </ModuleSection>
      <Disclaimer text={result.disclaimer} />
    </div>
  );
}

const LAYERS = [
  { id: "environment:input", label: tr("environment.layers.input"), resultLayer: "input" },
  { id: "environment:emi", label: tr("environment.layers.emi"), resultLayer: "emi" },
  { id: "environment:search", label: tr("environment.layers.search"), resultLayer: "emi_search" },
  { id: "environment:point", label: tr("environment.layers.point"), resultLayer: "point" },
] as const;

interface EmiProps {
  kind?: EmiKind;
  name?: string | null;
  voltage_kv?: number | null;
  distance_m?: number;
  label?: string;
}

function emiColor(kind: EmiKind | undefined, palette: MapPalette): RGBA {
  switch (kind) {
    case "power_line":
      return palette.danger;
    case "minor_line":
    case "cable":
    case "substation":
    case "plant":
      return palette.warn;
    case "comm_tower":
    case "mast":
      return palette.accent;
    default:
      return palette.muted;
  }
}

/** Legend rows for the kinds present (shape + colour + label, never colour alone). */
function emiLegendItems(kinds: ReadonlySet<EmiKind>): LegendItem[] {
  const items: LegendItem[] = [];
  if (kinds.has("power_line")) items.push({ label: tr("environment.map.powerLine"), color: "var(--danger)", shape: "line" });
  if (kinds.has("minor_line") || kinds.has("cable")) items.push({ label: tr("environment.map.minorLine"), color: "var(--warn)", shape: "line" });
  if (kinds.has("substation") || kinds.has("plant")) items.push({ label: tr("environment.map.substation"), color: "var(--warn)", shape: "fill" });
  if (kinds.has("comm_tower") || kinds.has("mast")) items.push({ label: tr("environment.map.tower"), color: "var(--accent)", shape: "point" });
  if (kinds.has("pylon")) items.push({ label: tr("environment.map.pylon"), color: "var(--text-muted)", shape: "point" });
  return items;
}

function featureId(feature: unknown): string {
  const id = (feature as { id?: unknown } | null)?.id;
  return id === undefined || id === null ? "" : String(id);
}

function buildEnvironmentLayers(analysis: AnalysisInfo, ctx: ModuleLayerContext): ModuleLayerOutput {
  const result = analysis.result as EnvironmentResult | null;
  if (!result) return { layers: [], legends: [] };
  const palette = mapPalette();
  const layers = [];
  const legends: LegendSpec[] = [];
  const highlight = ctx.resultHighlight;
  const isHighlighted = (feature: unknown) => highlight !== null && highlight === `emi-${featureId(feature)}`;

  const search = resultLayer(result.layers, "emi_search");
  if (search.features.length > 0) {
    layers.push(
      geoJsonLayer({
        id: "environment:search",
        data: search,
        filled: false,
        lineColor: palette.muted,
        lineWidth: 1.5,
        dashed: true,
        pickable: false,
        updateTriggers: [ctx.theme],
      }),
    );
  }

  layers.push(
    geoJsonLayer({
      id: "environment:input",
      data: resultLayer(result.layers, "input"),
      fillColor: [palette.accent[0], palette.accent[1], palette.accent[2], 25],
      lineColor: palette.accent,
      lineWidth: 2,
      pickable: false,
      updateTriggers: [ctx.theme],
    }),
  );

  const emi = resultLayer(result.layers, "emi");
  if (emi.features.length > 0) {
    layers.push(
      geoJsonLayer<EmiProps>({
        id: "environment:emi",
        data: emi as unknown as Parameters<typeof geoJsonLayer<EmiProps>>[0]["data"],
        fillColor: (p) => {
          const c = emiColor(p.kind, palette);
          return [c[0], c[1], c[2], p.kind === "comm_tower" || p.kind === "mast" || p.kind === "pylon" ? 230 : 70];
        },
        lineColor: (p, f) => (isHighlighted(f) ? palette.text : emiColor(p.kind, palette)),
        lineWidth: (p, f) => (isHighlighted(f) ? 6 : p.kind && LINE_KINDS.has(p.kind) ? 3 : 1.5),
        pointRadius: (_p, f) => (isHighlighted(f) ? 9 : 6),
        updateTriggers: [ctx.theme, highlight],
      }),
    );
    const labelled = result.emi.slice(0, MAX_MAP_LABELS);
    const labelById = new Map(emi.features.map((f) => [featureId(f), (f.properties as EmiProps | null)?.label ?? null]));
    layers.push(
      textLabelLayer<EmiItem>({
        id: "environment:emi/labels",
        data: labelled,
        getPosition: (i) => [i.lon, i.lat],
        getText: (i) => localizeUnits(labelById.get(i.id) ?? emiFeatureName(i), ctx.units),
        pixelOffset: [0, -16],
        size: 11,
        updateTriggers: [ctx.units, ctx.theme],
      }),
    );
  }
  const kinds = new Set(result.emi.map((i) => i.kind));
  if (kinds.size > 0 || search.features.length > 0) {
    const items = emiLegendItems(kinds);
    if (result.emi_radius_m !== null) {
      items.push({
        label: tr("environment.map.searchDistance", { distance: formatLength(result.emi_radius_m, ctx.units) }),
        color: "var(--text-muted)",
        shape: "dashed-line",
      });
    }
    legends.push({
      id: "environment:emi",
      title: tr("environment.map.emiTitle"),
      kind: "categorical",
      layerId: "environment:emi",
      items,
      note: tr("environment.map.emiNote"),
    });
  }

  const [lon, lat] = result.point;
  layers.push(
    pointLayer<{ position: [number, number] }>({
      id: "environment:point",
      data: [{ position: [lon, lat] }],
      getPosition: (d) => d.position,
      radius: 6,
      fillColor: palette.bg,
      lineColor: palette.accent,
      lineWidth: 3,
      updateTriggers: [ctx.theme],
    }),
    textLabelLayer<{ position: [number, number] }>({
      id: "environment:point/label",
      data: [{ position: [lon, lat] }],
      getPosition: (d) => d.position,
      getText: () => tr("environment.map.pointLabel"),
      pixelOffset: [0, 18],
      size: 11,
      updateTriggers: [ctx.theme],
    }),
  );

  return { layers, legends };
}

function describeEnvironmentPick(info: PickingInfo): string | null {
  const id = info.layer?.id ?? "";
  const obj = info.object as Record<string, unknown> | null;
  if (!obj) return null;
  if (id.startsWith("environment:emi")) {
    const p = (obj.properties ?? {}) as EmiProps;
    const label = p.label ? localizeUnits(p.label, currentUnits()) : null;
    return [label, p.name].filter(Boolean).join(" · ") || null;
  }
  if (id.startsWith("environment:point")) {
    const position = (obj as { position?: [number, number] }).position;
    return position ? tr("environment.map.pointPick", { point: formatCoord(position[0], position[1]) }) : null;
  }
  return null;
}

export const definition: ModuleDefinition = withBatch({
  ...MODULE_META.environment,
  Panel: EnvironmentPanel,
  Results: EnvironmentResults,
  layers: LAYERS,
  buildLayers: buildEnvironmentLayers,
  describePick: describeEnvironmentPick,
});

export default definition;
