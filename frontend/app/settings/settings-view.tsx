"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Database,
  Gauge,
  Link2,
  ListChecks,
  Monitor,
  Moon,
  OctagonAlert,
  Palette,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  SlidersHorizontal,
  Sun,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup } from "@/components/ui/radio-group";
import { Skeleton, SkeletonText } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "@/components/ui/toaster";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useThemeMode, type ThemeMode } from "@/components/layout/theme-toggle";
import { API_URL, DEMO_MODE } from "@/lib/api";
import { formatCoord, formatNumber } from "@/lib/format";
import { tr } from "@/lib/messages";
import {
  BAND_CEILINGS,
  BAND_CEILING_HINT,
  BAND_CEILING_LABEL,
  ED318_LAYOUTS,
  ED318_LIMITS_HINT,
  ED318_LIMITS_LABEL,
  UNVERIFIED_BANDS,
  UNVERIFIED_BAND_HINT,
  UNVERIFIED_BAND_LABEL,
  datapackLayerLabel,
} from "@/lib/labels";
import { useSystemPrefersReducedMotion, resolveReducedMotion } from "@/lib/motion";
import { useHealth, useMeta } from "@/lib/queries";
import {
  useSettings,
  useSettingsHydrated,
  type BasemapId,
  type ReduceMotionPref,
  type Units,
} from "@/lib/store";
import { SCHEMA_VERSION, type DatapackIntegrity, type ZoneFileInfo } from "@/lib/types";
import { validateFlightmdUrl } from "@/lib/urls";
import { useAreaUnits } from "@/lib/area-units";
import { ChoicesQuestionnaire } from "./choices-questionnaire";
import { LocalAreaUnitSetting } from "./local-area-unit";

function isLocalHost(raw: string): boolean {
  try {
    const host = new URL(raw).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  } catch {
    return false;
  }
}

function Section({
  id,
  title,
  icon,
  description,
  children,
}: {
  id: string;
  title: string;
  icon: ReactNode;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="rounded border border-border bg-surface">
      <header className="border-b border-border px-4 py-3">
        <h2 id={id} className="flex items-center gap-2 text-sm font-semibold">
          <span aria-hidden className="text-accent [&_svg]:size-4">
            {icon}
          </span>
          {title}
        </h2>
        {description ? <p className="mt-1 text-sm text-fg-muted">{description}</p> : null}
      </header>
      <div className="space-y-5 p-4">{children}</div>
    </section>
  );
}

function SettingRow({ labelId, label, hint, children }: { labelId: string; label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <p id={labelId} className="text-sm font-medium">
          {label}
        </p>
        {hint ? <p className="mt-0.5 max-w-[55ch] text-xs text-fg-muted">{hint}</p> : null}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function DisplaySection() {
  const ids = useId().replace(/:/g, "");
  const hydrated = useSettingsHydrated();
  const units = useSettings((s) => s.units);
  const setUnits = useSettings((s) => s.setUnits);
  const reduceMotion = useSettings((s) => s.reduceMotion);
  const setReduceMotion = useSettings((s) => s.setReduceMotion);
  const basemap = useSettings((s) => s.basemap);
  const setBasemap = useSettings((s) => s.setBasemap);
  const systemReduced = useSystemPrefersReducedMotion();
  const effectiveReduced = resolveReducedMotion(reduceMotion, systemReduced);
  const theme = useThemeMode();
  const t = useTranslations("settings.display");

  return (
    <Section id={`${ids}-display`} title={t("title")} icon={<Palette />} description={t("description")}>
      <SettingRow labelId={`${ids}-units`} label={t("units")} hint={t("unitsHint")}>
        <ToggleGroup
          type="single"
          aria-labelledby={`${ids}-units`}
          value={units}
          disabled={!hydrated}
          onValueChange={(v) => {
            if (v) setUnits(v as Units);
          }}
        >
          <ToggleGroupItem value="metric">{t("metric")}</ToggleGroupItem>
          <ToggleGroupItem value="imperial">{t("imperial")}</ToggleGroupItem>
        </ToggleGroup>
      </SettingRow>

      <LocalAreaUnitSetting />

      <SettingRow labelId={`${ids}-theme`} label={t("theme")} hint={t("themeHint")}>
        <ToggleGroup
          type="single"
          aria-labelledby={`${ids}-theme`}
          value={theme.mounted ? theme.mode : ""}
          disabled={!theme.mounted}
          onValueChange={(v) => {
            if (v) theme.setMode(v as ThemeMode);
          }}
        >
          <ToggleGroupItem value="dark">
            <Moon aria-hidden />
            {t("dark")}
          </ToggleGroupItem>
          <ToggleGroupItem value="light">
            <Sun aria-hidden />
            {t("light")}
          </ToggleGroupItem>
          <ToggleGroupItem value="system">
            <Monitor aria-hidden />
            {t("system")}
          </ToggleGroupItem>
        </ToggleGroup>
      </SettingRow>

      <SettingRow
        labelId={`${ids}-motion`}
        label={t("reduceMotion")}
        hint={t.rich("reduceMotionHint", {
          device: systemReduced ? "reduce" : "none",
          motion: effectiveReduced ? "reduced" : "full",
          b: (chunks) => <span className="font-medium text-fg">{chunks}</span>,
        })}
      >
        <ToggleGroup
          type="single"
          aria-labelledby={`${ids}-motion`}
          value={reduceMotion}
          disabled={!hydrated}
          onValueChange={(v) => {
            if (v) setReduceMotion(v as ReduceMotionPref);
          }}
        >
          <ToggleGroupItem value="system">{t("system")}</ToggleGroupItem>
          <ToggleGroupItem value="on">{t("on")}</ToggleGroupItem>
          <ToggleGroupItem value="off">{t("off")}</ToggleGroupItem>
        </ToggleGroup>
      </SettingRow>

      <SettingRow labelId={`${ids}-basemap`} label={t("basemap")} hint={t("basemapHint")}>
        <ToggleGroup
          type="single"
          aria-labelledby={`${ids}-basemap`}
          value={basemap}
          disabled={!hydrated}
          onValueChange={(v) => {
            if (v) setBasemap(v as BasemapId);
          }}
        >
          <ToggleGroupItem value="openfreemap">{t("openFreeMap")}</ToggleGroupItem>
          <ToggleGroupItem value="pmtiles">{t("offline")}</ToggleGroupItem>
          <ToggleGroupItem value="none">{t("none")}</ToggleGroupItem>
        </ToggleGroup>
      </SettingRow>
    </Section>
  );
}

function ChoicesSection() {
  const hydrated = useSettingsHydrated();
  const bandCeiling = useSettings((s) => s.bandCeiling);
  const unverifiedBand = useSettings((s) => s.unverifiedBand);
  const ed318Limits = useSettings((s) => s.ed318Limits);
  const setChoices = useSettings((s) => s.setChoices);
  const [asking, setAsking] = useState(false);
  const helpRef = useRef<HTMLButtonElement>(null);
  const t = useTranslations("settings.choices");
  // until the saved choices are read, no option shows: the defaults would flash as if chosen

  useEffect(() => {
    // the panels' "Answer 3 questions" link; focus the button first so closing the dialog lands on it
    if (window.location.hash !== "#help-me-choose") return;
    helpRef.current?.focus();
    setAsking(true);
  }, []);

  return (
    <Section
      id="assessment-choices"
      title={t("title")}
      icon={<SlidersHorizontal />}
      description={t("description")}
    >
      <RadioGroup
        legend={t("bandCeiling")}
        hint={t("bandCeilingHint")}
        options={BAND_CEILINGS.map((c) => ({ value: c, label: BAND_CEILING_LABEL[c], description: BAND_CEILING_HINT[c] }))}
        value={hydrated ? bandCeiling : null}
        onChange={(v) => setChoices({ bandCeiling: v })}
        disabled={!hydrated}
      />
      <RadioGroup
        legend={t("unverifiedBand")}
        hint={t("unverifiedBandHint")}
        options={UNVERIFIED_BANDS.map((c) => ({ value: c, label: UNVERIFIED_BAND_LABEL[c], description: UNVERIFIED_BAND_HINT[c] }))}
        value={hydrated ? unverifiedBand : null}
        onChange={(v) => setChoices({ unverifiedBand: v })}
        disabled={!hydrated}
      />
      <RadioGroup
        legend={t("ed318Limits")}
        hint={t("ed318LimitsHint")}
        options={ED318_LAYOUTS.map((c) => ({ value: c, label: ED318_LIMITS_LABEL[c], description: ED318_LIMITS_HINT[c] }))}
        value={hydrated ? ed318Limits : null}
        onChange={(v) => setChoices({ ed318Limits: v })}
        disabled={!hydrated}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button id="help-me-choose" ref={helpRef} variant="secondary" size="sm" onClick={() => setAsking(true)}>
          <ListChecks aria-hidden />
          {t("helpMeChoose")}
        </Button>
        <p className="text-xs text-fg-muted">{t("helpMeChooseHint")}</p>
      </div>
      <ChoicesQuestionnaire open={asking} onOpenChange={setAsking} />
    </Section>
  );
}

function FlightmdSection() {
  const ids = useId().replace(/:/g, "");
  const hydrated = useSettingsHydrated();
  const saved = useSettings((s) => s.flightmdUrl);
  const setFlightmdUrl = useSettings((s) => s.setFlightmdUrl);
  const meta = useMeta();
  const [draft, setDraft] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  const t = useTranslations("settings.flightmd");

  useEffect(() => {
    if (hydrated) setDraft(saved);
  }, [hydrated, saved]);

  const save = () => {
    const message = validateFlightmdUrl(draft);
    setError(message);
    if (message) {
      document.getElementById(`${ids}-url`)?.focus();
      return;
    }
    setFlightmdUrl(draft);
    toast.success(draft.trim() ? t("saved") : t("cleared"));
  };

  const insecure = !error && draft.trim().startsWith("http://") && !isLocalHost(draft.trim());
  const serverDefault = meta.data?.flightmd;

  return (
    <Section
      id={`${ids}-flightmd`}
      title={t("title")}
      icon={<Link2 />}
      description={t("description")}
    >
      <form
        noValidate
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Field
          id={`${ids}-url`}
          label={t("url")}
          hint={serverDefault?.configured && serverDefault.url ? t("serverDefault", { url: serverDefault.url }) : t("hint")}
          error={error}
        >
          {(p) => (
            <Input
              {...p}
              type="url"
              inputMode="url"
              autoComplete="url"
              spellCheck={false}
              placeholder={t("placeholder")}
              value={draft}
              disabled={!hydrated}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => setError(validateFlightmdUrl(draft))}
            />
          )}
        </Field>
        {insecure ? (
          <Alert variant="warn">
            <AlertTitle>{t("insecureTitle")}</AlertTitle>
            <AlertDescription>{t("insecure")}</AlertDescription>
          </Alert>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={!hydrated || draft.trim().replace(/\/+$/, "") === saved}>
            {t("save")}
          </Button>
          {saved ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setDraft("");
                setError(null);
                setFlightmdUrl("");
                toast.success(t("cleared"));
              }}
            >
              {t("clear")}
            </Button>
          ) : null}
        </div>
      </form>
    </Section>
  );
}

/** bbox [west, south, east, north] → "12.700° N, 77.300° E → 13.100° N, 77.800° E" (lat first, as everywhere). */
function formatBbox(b: readonly number[]): string {
  return `${formatCoord(b[0], b[1], { precision: 3 })} → ${formatCoord(b[2], b[3], { precision: 3 })}`;
}

/** Written labels for the server limits of `/api/meta/` (the unit goes with the value, not the label). */
const LIMIT_LABELS: Readonly<Record<string, string>> = {
  max_upload_mb: tr("settings.limits.maxUpload"),
  max_unzipped_mb: tr("settings.limits.maxUnzipped"),
  max_archive_files: tr("settings.limits.maxArchiveFiles"),
  max_features: tr("settings.limits.maxFeatures"),
  inline_process_max_mb: tr("settings.limits.inlineProcessMax"),
  rate_limit_per_hour: tr("settings.limits.rateLimitPerHour"),
  upload_ttl_hours: tr("settings.limits.uploadTtl"),
  flightmd_max_mb: tr("settings.limits.flightmdMax"),
  flightmd_fetch_timeout_s: tr("settings.limits.flightmdFetchTimeout"),
};

/** Limits where 0 switches the limit off, and what 0 means then. */
const LIMIT_OFF: Readonly<Record<string, string>> = {
  rate_limit_per_hour: tr("settings.limits.noLimit"),
  upload_ttl_hours: tr("settings.limits.untilDeleted"),
  inline_process_max_mb: tr("settings.limits.allQueued"),
};

const UNIT_SUFFIXES: readonly (readonly [string, string])[] = [
  ["_mb", "MB"],
  ["_seconds", "s"],
  ["_s", "s"],
  ["_hours", "h"],
  ["_km2", "km²"],
  ["_m", "m"],
];

function limitLabel(key: string): string {
  const known = LIMIT_LABELS[key];
  if (known) return known;
  const suffix = UNIT_SUFFIXES.find(([s]) => key.endsWith(s));
  const words = (suffix ? key.slice(0, -suffix[0].length) : key).replace(/_/g, " ").replace(/\bflightmd\b/gi, "FlightMD");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function limitValue(key: string, value: number): string {
  const off = LIMIT_OFF[key];
  if (off && value === 0) return off;
  if (key.endsWith("_hours") && value >= 48 && value % 24 === 0) return tr("settings.limits.days", { days: formatNumber(value / 24) });
  const unit = UNIT_SUFFIXES.find(([s]) => key.endsWith(s))?.[1];
  return unit ? `${formatNumber(value)} ${unit}` : formatNumber(value);
}

function SourceBadge({ synthetic }: { synthetic: boolean }) {
  const t = useTranslations("settings.data");
  return synthetic ? (
    <Badge variant="warn">
      <AlertTriangle aria-hidden />
      {t("synthetic")}
    </Badge>
  ) : (
    <Badge variant="ok">
      <CheckCircle2 aria-hidden />
      {t("realData")}
    </Badge>
  );
}

function IntegrityBadge({ integrity }: { integrity?: DatapackIntegrity }) {
  const t = useTranslations("settings.data");
  if (integrity === "verified") {
    return (
      <Badge variant="ok">
        <ShieldCheck aria-hidden />
        {t("hashesMatch")}
      </Badge>
    );
  }
  if (integrity === "mismatch") {
    return (
      <Badge variant="danger">
        <ShieldAlert aria-hidden />
        {t("hashesChanged")}
      </Badge>
    );
  }
  if (integrity === "unverified") {
    return (
      <Badge variant="secondary">
        <ShieldQuestion aria-hidden />
        {t("noHashes")}
      </Badge>
    );
  }
  return null;
}

function LayerBadges({ pack, layers }: { pack: string; layers: readonly string[] }) {
  const t = useTranslations("settings.data");
  return (
    <ul className="flex flex-wrap gap-1" aria-label={t("layersIn", { pack })}>
      {layers.map((l) => (
        <li key={l}>
          <Badge variant="secondary">{datapackLayerLabel(l)}</Badge>
        </li>
      ))}
    </ul>
  );
}

/** Where the pack's zones came from: the publisher's file, its date and whether the pack may be passed on. */
function ZoneFileNote({ file }: { file: ZoneFileInfo | null | undefined }) {
  const t = useTranslations("settings.zoneFile");
  if (!file) return null;
  const kept = typeof file.feature_count === "number" && typeof file.zones_in_file === "number"
    ? t("kept", { shown: formatNumber(file.feature_count), total: formatNumber(file.zones_in_file) })
    : t("allZones");
  const from = file.provider || file.licence || file.file_name || (file.url ? file.url.replace(/^https?:\/\//, "").split("/")[0] : t("aZoneFile"));
  return (
    <p className="mt-1.5 text-xs text-fg-muted">
      {t("note", {
        kept,
        from,
        source: file.source,
        dated: file.published ? "yes" : "no",
        published: file.published ?? "",
        redistributable: file.redistributable ? "yes" : "no",
      })}
    </p>
  );
}

function DataSection() {
  const ids = useId().replace(/:/g, "");
  const meta = useMeta();
  // null = the server doesnt sign; the static demo makes no bundles, so it says nothing
  const signing = DEMO_MODE ? undefined : meta.data?.signing;
  const t = useTranslations("settings.data");
  const code = (chunks: ReactNode) => <code className="font-mono text-fg">{chunks}</code>;

  return (
    <Section id={`${ids}-data`} title={t("title")} icon={<Database />} description={t("description")}>
      {meta.isPending ? (
        <div aria-busy="true">
          <span className="sr-only" role="status">
            {t("loading")}
          </span>
          <SkeletonText lines={4} />
        </div>
      ) : meta.isError ? (
        <ErrorState error={meta.error} onRetry={() => void meta.refetch()} retrying={meta.isFetching} compact />
      ) : (
        <>
          {meta.data.datapacks.length === 0 ? (
            <Alert variant="warn">
              <AlertTitle>{t("noneTitle")}</AlertTitle>
              <AlertDescription>{t.rich("none", { code })}</AlertDescription>
            </Alert>
          ) : (
            <>
              {/* Below 768 px: one card per pack (PLAN: tables become cards). */}
              <ul className="space-y-2 md:hidden" aria-label={t("installed")}>
                {meta.data.datapacks.map((p) => (
                  <li key={p.name} className="rounded border border-border p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="min-w-0 break-all font-mono text-sm font-medium">{p.name}</p>
                      <div className="flex flex-wrap gap-1">
                        <SourceBadge synthetic={p.synthetic} />
                        <IntegrityBadge integrity={p.integrity} />
                      </div>
                    </div>
                    <dl className="mt-2 space-y-2 text-xs">
                      <div>
                        <dt className="text-fg-muted">{t("coverage")}</dt>
                        <dd className="num mt-0.5 break-words text-fg">{formatBbox(p.bbox)}</dd>
                      </div>
                      <div>
                        <dt className="text-fg-muted">{t("layers")}</dt>
                        <dd className="mt-1">
                          <LayerBadges pack={p.name} layers={p.layers} />
                          <ZoneFileNote file={p.zone_file} />
                        </dd>
                      </div>
                    </dl>
                  </li>
                ))}
              </ul>
              <Table containerClassName="hidden md:block">
                <caption className="sr-only">{t("installed")}</caption>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("name")}</TableHead>
                    <TableHead>{t("source")}</TableHead>
                    <TableHead>{t("coverage")}</TableHead>
                    <TableHead>{t("layers")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {meta.data.datapacks.map((p) => (
                    <TableRow key={p.name}>
                      <TableHead scope="row" className="h-auto py-2 font-mono text-sm text-fg">
                        {p.name}
                      </TableHead>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          <SourceBadge synthetic={p.synthetic} />
                          <IntegrityBadge integrity={p.integrity} />
                        </div>
                      </TableCell>
                      <TableCell className="num text-xs">{formatBbox(p.bbox)}</TableCell>
                      <TableCell>
                        <LayerBadges pack={p.name} layers={p.layers} />
                        <ZoneFileNote file={p.zone_file} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </>
          )}
          {meta.data.datapacks
            .filter((p) => p.integrity === "mismatch")
            .map((p) => (
              <Alert key={`integrity-${p.name}`} variant="danger">
                <AlertTitle>{t("mismatchTitle", { name: p.name })}</AlertTitle>
                <AlertDescription>{t.rich("mismatch", { code })}</AlertDescription>
              </Alert>
            ))}
          {signing ? (
            <p className="flex items-start gap-1.5 text-xs text-fg-muted">
              <ShieldCheck className="mt-px size-3.5 shrink-0 text-ok" aria-hidden />
              <span>
                {t.rich("signed", {
                  algorithm: signing.algorithm,
                  keyId: signing.key_id,
                  key: signing.public_key,
                  code,
                  publicKey: (chunks) => <code className="break-all font-mono text-fg">{chunks}</code>,
                })}
              </span>
            </p>
          ) : signing === null ? (
            <p className="flex items-start gap-1.5 text-xs text-fg-muted">
              <ShieldQuestion className="mt-px size-3.5 shrink-0" aria-hidden />
              {t("unsigned")}
            </p>
          ) : null}
          {meta.data.datapacks.some((p) => p.synthetic) ? (
            <p className="flex items-start gap-1.5 text-xs text-fg-muted">
              <AlertTriangle className="mt-px size-3.5 shrink-0 text-warn" aria-hidden />
              {t("syntheticNote")}
            </p>
          ) : null}

          <div>
            <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
              <Gauge className="size-4 text-accent" aria-hidden />
              {t("serverLimits")}
            </h3>
            <dl className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
              {Object.entries(meta.data.limits).map(([key, value]) => (
                <div key={key} className="flex items-baseline justify-between gap-3 border-b border-border/60 py-1">
                  <dt className="text-fg-muted">{limitLabel(key)}</dt>
                  <dd className="num text-fg">{limitValue(key, value)}</dd>
                </div>
              ))}
            </dl>
          </div>
        </>
      )}
    </Section>
  );
}

function HealthSection() {
  const ids = useId().replace(/:/g, "");
  const health = useHealth();
  const meta = useMeta();
  const t = useTranslations("settings.health");

  return (
    <Section
      id={`${ids}-health`}
      title={t("title")}
      icon={<Activity />}
      description={<span className="break-all">{t("api", { url: DEMO_MODE ? t("staticDemo") : API_URL })}</span>}
    >
      {health.isPending ? (
        <div aria-busy="true" className="grid gap-2 sm:grid-cols-3">
          <span className="sr-only" role="status">
            {t("checking")}
          </span>
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
        </div>
      ) : health.isError ? (
        <ErrorState error={health.error} onRetry={() => void health.refetch()} retrying={health.isFetching} compact />
      ) : (
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-sm">
            {health.data.status === "ok" ? (
              <Badge variant="ok">
                <CheckCircle2 aria-hidden />
                {t("online")}
              </Badge>
            ) : (
              <Badge variant="warn">
                <AlertTriangle aria-hidden />
                {health.data.status}
              </Badge>
            )}
            <span className="text-fg-muted">
              {t.rich("database", { db: health.data.db, b: (chunks) => <span className="text-fg">{chunks}</span> })}
            </span>
          </p>
          <dl className="grid gap-2 sm:grid-cols-3">
            <div className="rounded border border-border p-3">
              <dt className="text-xs text-fg-muted">{t("version")}</dt>
              <dd className="num mt-1 text-sm">{health.data.version}</dd>
            </div>
            <div className="rounded border border-border p-3">
              <dt className="text-xs text-fg-muted">{t("schema")}</dt>
              <dd className="num mt-1 text-sm">{health.data.schema_version}</dd>
            </div>
            <div className="rounded border border-border p-3">
              <dt className="flex items-center gap-1 text-xs text-fg-muted">
                <Cpu className="size-3.5" aria-hidden />
                {t("backend")}
              </dt>
              <dd className="mt-1 text-sm">{health.data.native_backend === "cpp" ? t("nativeBackend") : t("pythonBackend")}</dd>
            </div>
          </dl>
          {health.data.schema_version !== SCHEMA_VERSION ? (
            <Alert variant="warn">
              <AlertTitle>{t("schemaMismatchTitle")}</AlertTitle>
              <AlertDescription>
                {t("schemaMismatch", { server: health.data.schema_version, expected: SCHEMA_VERSION })}
              </AlertDescription>
            </Alert>
          ) : null}
          {meta.data && meta.data.version !== health.data.version ? (
            <p className="flex items-center gap-1.5 text-xs text-fg-muted">
              <OctagonAlert className="size-3.5 text-warn" aria-hidden />
              {t("metaVersion", { version: meta.data.version })}
            </p>
          ) : null}
        </div>
      )}
    </Section>
  );
}

/** The app's default theme (`defaultTheme` of the ThemeProvider in app/providers.tsx). */
const DEFAULT_THEME_MODE: ThemeMode = "dark";

export function SettingsView() {
  const resetSettings = useSettings((s) => s.resetSettings);
  const theme = useThemeMode();
  const t = useTranslations("settings.reset");

  // Resets everything on this page that is stored in the browser, theme included, with Undo
  // (it also clears a saved FlightMD URL).
  const reset = () => {
    const { units, reduceMotion, basemap, flightmdUrl, bandCeiling, unverifiedBand, ed318Limits, choicesSet } = useSettings.getState();
    const { unit: areaUnit, bighaM2 } = useAreaUnits.getState();
    const previousMode = theme.mounted ? theme.mode : null;
    const setMode = theme.setMode;
    resetSettings();
    useAreaUnits.getState().reset();
    setMode(DEFAULT_THEME_MODE);
    toast.success(t("done"), {
      description: t("doneDescription"),
      action: {
        label: t("undo"),
        onClick: () => {
          useSettings.setState({ units, reduceMotion, basemap, flightmdUrl, bandCeiling, unverifiedBand, ed318Limits, choicesSet });
          useAreaUnits.setState({ unit: areaUnit, bighaM2 });
          if (previousMode) setMode(previousMode);
          toast.success(t("restored"));
        },
      },
    });
  };

  return (
    <div className="space-y-6">
      <DisplaySection />
      <ChoicesSection />
      <FlightmdSection />
      <DataSection />
      <HealthSection />
      <div className="flex justify-end">
        <Button variant="ghost" size="sm" onClick={reset}>
          <RotateCcw aria-hidden />
          {t("button")}
        </Button>
      </div>
    </div>
  );
}
