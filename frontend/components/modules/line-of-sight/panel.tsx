"use client";

/**
 * Line-of-sight panel: observers (typed coordinates or a click on the map), target height, radio
 * band and clearance, VLOS guidance inputs and the grid. The form keeps its values after a run,
 * so moving one observer and running again is quick.
 */

import * as React from "react";
import { Crosshair, MapPin, Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { formatCoord, formatHeight, formatNumber } from "@/lib/format";
import { cancelMapPick, cancelMapPickToStart, startMapPick, useMapPick } from "@/lib/map-pick";
import type { ModulePanelProps } from "@/lib/modules";
import { usePlan } from "@/lib/plan-store";
import { useUnits } from "@/lib/store";
import type { LineOfSightParams, ObserverInput, ObserverRole, RadioTargetInput } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { Field } from "@/components/ui/field";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAnalysisRunner } from "@/components/workspace/analysis-runner";
import { announce } from "@/components/workspace/live-region";
import {
  Advanced,
  FormErrorSummary,
  InputHint,
  ModuleSection,
  NumField,
  RunButton,
  SwitchField,
  useFormErrors,
  type FormErrors,
} from "../shared";
import { ResetFormButton, paramBoolean, paramChoice, paramNumber, useFormFromAnalysis } from "../analysis-form";
import { BatchToggle, batchDisabledReason } from "../batch";
import { batchFromParams, batchParams } from "@/lib/batch";
import {
  AIRCRAFT,
  DEFAULTS,
  EVIDENCE_NOTE,
  FREQUENCY_PRESETS,
  MAX_OBSERVERS,
  RADIO_NOTE,
  ROLES,
  ROLE_HEIGHT_M,
  ROLE_LABEL,
  ROLE_SHORT,
  TARGET_PRESETS,
  datasetObservers,
  newRowKey,
  observerRole,
  operationFeatureCount,
  type ObserverDraft,
} from "./model";

type Params = Readonly<Record<string, unknown>>;

interface RadioTargetDraft {
  name: string;
  lon: number | null;
  lat: number | null;
  height: number | null;
}

const EMPTY_TARGET: RadioTargetDraft = { name: "", lon: null, lat: null, height: null };
const RADIO_TARGET_PICK_ID = "radio-target";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Observers stored with an analysis, as panel rows (malformed entries are skipped). */
function observersFromParams(value: unknown): ObserverDraft[] {
  if (!Array.isArray(value)) return [];
  const rows: ObserverDraft[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const role = observerRole(null, { role: item.role }) ?? "pilot";
    rows.push({
      key: newRowKey(),
      name: typeof item.name === "string" ? item.name : ROLE_SHORT[role],
      role,
      lon: paramNumber(item, "lon", null),
      lat: paramNumber(item, "lat", null),
      height: paramNumber(item, "height_agl_m", null),
    });
  }
  return rows.slice(0, MAX_OBSERVERS);
}

function targetFromParams(value: unknown): RadioTargetDraft | null {
  if (!isRecord(value)) return null;
  return {
    name: typeof value.name === "string" ? value.name : "",
    lon: paramNumber(value, "lon", null),
    lat: paramNumber(value, "lat", null),
    height: paramNumber(value, "height_agl_m", null),
  };
}

/** Name sent for a row left unnamed: "Pilot", "Observer 2", "GCS"… */
function defaultName(rows: readonly ObserverDraft[], index: number): string {
  const row = rows[index] as ObserverDraft;
  const sameRole = rows.filter((r) => r.role === row.role);
  const nth = sameRole.indexOf(row) + 1;
  return sameRole.length > 1 ? `${ROLE_SHORT[row.role]} ${nth}` : ROLE_SHORT[row.role];
}

/** Ends a pending map pick when the panel goes away, on Escape, and when plan drawing starts. */
function useMapPickLifecycle() {
  const t = useTranslations("lineOfSight.panel");
  const pending = useMapPick((s) => s.request !== null);
  const planDrawing = usePlan((s) => s.drawing);
  React.useEffect(() => () => cancelMapPick(), []);
  React.useEffect(() => {
    if (planDrawing) cancelMapPick();
  }, [planDrawing]);
  React.useEffect(() => {
    if (!pending) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      cancelMapPickToStart();
      announce(t("placingCancelled"));
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [pending, t]);
  return pending;
}

function PlaceOnMapButton({ id, label, onPlaced }: { id: string; label: string; onPlaced: (lon: number, lat: number) => void }) {
  const t = useTranslations("lineOfSight.panel");
  const active = useMapPick((s) => s.request?.id === id);
  const onPlacedRef = React.useRef(onPlaced);
  onPlacedRef.current = onPlaced;
  const buttonRef = React.useRef<HTMLButtonElement>(null);
  return (
    <Button
      ref={buttonRef}
      type="button"
      variant={active ? "secondary" : "outline"}
      size="sm"
      aria-pressed={active}
      onClick={() => {
        if (active) {
          cancelMapPick();
          announce(t("placingCancelled"));
          return;
        }
        usePlan.getState().cancelDrawing();
        startMapPick({
          id,
          label,
          onPick: ([lon, lat]) => {
            onPlacedRef.current(lon, lat);
            announce(t("placed", { label, coord: formatCoord(lon, lat) }));
          },
          returnFocus: buttonRef.current,
        });
        announce(t("placePrompt", { label }));
      }}
    >
      <Crosshair aria-hidden />
      {active ? t("picking") : t("placeOnMap")}
    </Button>
  );
}

function ObserverRow({
  row,
  index,
  shownName,
  form,
  fieldsKey,
  onChange,
  onRemove,
}: {
  row: ObserverDraft;
  index: number;
  shownName: string;
  form: FormErrors;
  fieldsKey: number;
  onChange: (key: string, patch: Partial<ObserverDraft>) => void;
  onRemove: (key: string) => void;
}) {
  const t = useTranslations("lineOfSight.panel");
  const units = useUnits();
  const legendId = React.useId();
  const roleId = React.useId();
  const set = (patch: Partial<ObserverDraft>) => onChange(row.key, patch);
  return (
    <div role="group" aria-labelledby={legendId} className="space-y-3 rounded border border-border p-3" data-observer-row={index + 1}>
      <div className="flex items-center justify-between gap-2">
        <p id={legendId} className="flex items-center gap-1.5 text-sm font-medium">
          <MapPin aria-hidden className="size-3.5 text-accent" />
          {t("observerHeading", { number: index + 1, name: shownName })}
        </p>
        <IconButton label={t("remove", { name: shownName })} icon={<Trash2 />} size="icon-sm" onClick={() => onRemove(row.key)} />
      </div>
      <Field label={t("name")} hint={row.name.trim() ? undefined : t("emptyName", { name: shownName })}>
        {(p) => (
          <Input
            {...p}
            data-observer-name={row.key}
            value={row.name}
            maxLength={80}
            placeholder={shownName}
            onChange={(e) => set({ name: e.target.value })}
          />
        )}
      </Field>
      <div className="space-y-1.5">
        <Label htmlFor={roleId}>{t("role")}</Label>
        <Select value={row.role} onValueChange={(v) => set({ role: v as ObserverRole })}>
          <SelectTrigger id={roleId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ROLES.map((r) => (
              <SelectItem key={r} value={r}>
                {ROLE_LABEL[r]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <React.Fragment key={fieldsKey}>
        <div className="grid grid-cols-2 gap-2">
          <NumField label={t("latitude")} unit="°" value={row.lat} onChange={(v) => set({ lat: v })} min={-90} max={90} step={0.0001} form={form} />
          <NumField label={t("longitude")} unit="°" value={row.lon} onChange={(v) => set({ lon: v })} min={-180} max={180} step={0.0001} form={form} />
        </div>
        <NumField
          label={row.role === "gcs" ? t("antennaHeight") : t("eyeHeight")}
          unit="m"
          value={row.height}
          onChange={(v) => set({ height: v })}
          min={0}
          max={500}
          step={0.1}
          optional
          hint={t("emptyHeight", { height: formatHeight(ROLE_HEIGHT_M[row.role], units) })}
          form={form}
        />
      </React.Fragment>
      <PlaceOnMapButton id={`observer-${row.key}`} label={shownName} onPlaced={(lon, lat) => set({ lon, lat })} />
    </div>
  );
}

export function LineOfSightPanel({ datasetId, file, features, selectedFeatures, analysis }: ModulePanelProps) {
  const t = useTranslations("lineOfSight.panel");
  const runner = useAnalysisRunner();
  const form = useFormErrors();
  const units = useUnits();
  const picking = useMapPickLifecycle();

  const detected = React.useMemo(() => datasetObservers(features), [features]);

  const [observers, setObservers] = React.useState<ObserverDraft[]>([]);
  const [target, setTarget] = React.useState<number | null>(DEFAULTS.target);
  const [radioCheck, setRadioCheck] = React.useState<boolean>(DEFAULTS.radioCheck);
  const [frequency, setFrequency] = React.useState<number | null>(DEFAULTS.frequency);
  const [clearance, setClearance] = React.useState<number | null>(DEFAULTS.clearance);
  const [useRadioTarget, setUseRadioTarget] = React.useState(false);
  const [radioTarget, setRadioTarget] = React.useState<RadioTargetDraft>(EMPTY_TARGET);
  const [aircraft, setAircraft] = React.useState<(typeof AIRCRAFT)[number]>(DEFAULTS.aircraft);
  const [dimension, setDimension] = React.useState<number | null>(null);
  const [visibility, setVisibility] = React.useState<number | null>(DEFAULTS.visibility);
  const [grid, setGrid] = React.useState<number | null>(DEFAULTS.grid);
  const [maxRange, setMaxRange] = React.useState<number | null>(null);
  const [includeObstacles, setIncludeObstacles] = React.useState<boolean>(DEFAULTS.includeObstacles);
  const [kVisible, setKVisible] = React.useState<number | null>(DEFAULTS.kVisible);
  const [kRadio, setKRadio] = React.useState<number | null>(DEFAULTS.kRadio);
  const [batch, setBatch] = React.useState(false);
  const [keyProperty, setKeyProperty] = React.useState<string | null>(null);

  // Observers come from the dataset (points named pilot, observer or GCS) until the user edits
  // them or an analysis puts its own back; another dataset brings its own again.
  const observersSet = React.useRef(false);
  const detectedRef = React.useRef(detected);
  detectedRef.current = detected;

  const seededFor = React.useRef<string | null>(null);

  const applyParams = (p: Params) => {
    // These observers belong to this dataset: the dataset-change seeding below must keep them.
    observersSet.current = true;
    seededFor.current = datasetId;
    setObservers(Array.isArray(p.observers) ? observersFromParams(p.observers) : detectedRef.current.map((o) => ({ ...o, key: newRowKey() })));
    setTarget(paramNumber(p, "target_height_agl_m", DEFAULTS.target));
    setRadioCheck(paramBoolean(p, "radio_check", DEFAULTS.radioCheck));
    setFrequency(paramNumber(p, "frequency_mhz", DEFAULTS.frequency));
    setClearance(paramNumber(p, "fresnel_clearance_pct", DEFAULTS.clearance));
    const storedTarget = targetFromParams(p.radio_target);
    setUseRadioTarget(storedTarget !== null);
    setRadioTarget(storedTarget ?? EMPTY_TARGET);
    setAircraft(paramChoice(p, "vlos_aircraft", AIRCRAFT, DEFAULTS.aircraft));
    setDimension(paramNumber(p, "characteristic_dimension_m", null));
    setVisibility(paramNumber(p, "ground_visibility_m", DEFAULTS.visibility));
    setGrid(paramNumber(p, "grid_m", DEFAULTS.grid));
    setMaxRange(paramNumber(p, "max_range_m", null));
    setIncludeObstacles(paramBoolean(p, "include_obstacles", DEFAULTS.includeObstacles));
    setKVisible(paramNumber(p, "k_visible", DEFAULTS.kVisible));
    setKRadio(paramNumber(p, "k_radio", DEFAULTS.kRadio));
    const b = batchFromParams(p);
    setBatch(b.on);
    setKeyProperty(b.keyProperty);
  };
  const { markStarted, setFields, fieldsKey } = useFormFromAnalysis(analysis, applyParams);

  React.useEffect(() => {
    if (datasetId !== seededFor.current && seededFor.current !== null) observersSet.current = false;
    seededFor.current = datasetId;
    if (observersSet.current || !features) return;
    setObservers(detected.map((o) => ({ ...o, key: newRowKey() })));
  }, [datasetId, features, detected]);

  const updateObserver = React.useCallback((key: string, patch: Partial<ObserverDraft>) => {
    observersSet.current = true;
    setObservers((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }, []);
  // Focus after the rows re-render: a new row's name field; after a removal, "Add observer" (the
  // pressed button is gone, and "Add observer" may only now be enabled again).
  const formRef = React.useRef<HTMLFormElement>(null);
  const addButtonRef = React.useRef<HTMLButtonElement>(null);
  const pendingFocus = React.useRef<string | "add" | null>(null);
  React.useEffect(() => {
    const target = pendingFocus.current;
    if (target === null) return;
    pendingFocus.current = null;
    if (target === "add") addButtonRef.current?.focus();
    else formRef.current?.querySelector<HTMLInputElement>(`[data-observer-name="${target}"]`)?.focus();
  }, [observers]);
  const removeObserver = (key: string) => {
    const index = observers.findIndex((r) => r.key === key);
    if (index < 0) return;
    observersSet.current = true;
    cancelMapPick();
    announce(t("removed", { name: observers[index]?.name.trim() || defaultName(observers, index) }));
    pendingFocus.current = "add";
    setObservers((rows) => rows.filter((r) => r.key !== key));
  };
  const addObserver = () => {
    if (observers.length >= MAX_OBSERVERS) return;
    observersSet.current = true;
    const key = newRowKey();
    const role: ObserverRole = observers.some((r) => r.role === "pilot") ? "observer" : "pilot";
    pendingFocus.current = key;
    setObservers((rows) => (rows.length >= MAX_OBSERVERS ? rows : [...rows, { key, name: "", role, lon: null, lat: null, height: null }]));
    announce(t("added", { role: ROLE_LABEL[role] }));
  };

  const operationCount = React.useMemo(() => operationFeatureCount(features, selectedFeatures), [features, selectedFeatures]);
  const ready = file?.status === "COMPLETED";
  const disabledReason = !file
    ? t("noDataset")
    : !ready
      ? t("processing")
      : features && operationCount === 0
        ? t("onlyObservers")
        : batchDisabledReason("line_of_sight", batch, operationCount);

  const onRun = form.guard(() => {
    cancelMapPick();
    const sent: ObserverInput[] = observers.map((o, i) => ({
      name: o.name.trim() || defaultName(observers, i),
      role: o.role,
      lon: o.lon as number,
      lat: o.lat as number,
      ...(o.height !== null ? { height_agl_m: o.height } : {}),
    }));
    const targetInput: RadioTargetInput | null =
      radioCheck && useRadioTarget
        ? {
            name: radioTarget.name.trim() || t("radioTarget"),
            lon: radioTarget.lon as number,
            lat: radioTarget.lat as number,
            ...(radioTarget.height !== null ? { height_agl_m: radioTarget.height } : {}),
          }
        : null;
    const params: Partial<LineOfSightParams> = {
      // Untouched while the features still load: let the API read the observers from the dataset.
      ...(observersSet.current || features ? { observers: sent } : {}),
      target_height_agl_m: target ?? DEFAULTS.target,
      grid_m: grid ?? DEFAULTS.grid,
      max_range_m: maxRange,
      k_visible: kVisible ?? DEFAULTS.kVisible,
      k_radio: kRadio ?? DEFAULTS.kRadio,
      radio_check: radioCheck,
      frequency_mhz: frequency ?? DEFAULTS.frequency,
      fresnel_clearance_pct: clearance ?? DEFAULTS.clearance,
      radio_target: targetInput,
      include_obstacles: includeObstacles,
      vlos_aircraft: aircraft,
      characteristic_dimension_m: dimension,
      ground_visibility_m: visibility ?? DEFAULTS.visibility,
      ...batchParams(batch, keyProperty),
    };
    void runner.run("line_of_sight", params).then((info) => {
      if (info) markStarted(info.id);
    });
  });

  const scope = selectedFeatures.length > 0 ? t("scopeSelected", { count: selectedFeatures.length }) : t("scopeAll");
  const fromDataset = detected.length;

  return (
    <form ref={formRef} className="space-y-4 text-sm" onSubmit={(e) => e.preventDefault()} aria-label={t("form")}>
      {/* While placing on the map, the map shows a crosshair (workspace-map.tsx); announce() speaks it. */}
      {picking ? (
        <p className="rounded border border-accent/60 bg-accent/10 px-2 py-1.5 text-xs">{t("pickingNote")}</p>
      ) : null}
      <InputHint>
        {t("checks", { scope })} {EVIDENCE_NOTE}
      </InputHint>
      <FormErrorSummary form={form} />

      <ModuleSection
        title={t("observersTitle", { count: observers.length })}
        aside={
          fromDataset > 0 ? (
            <span className="text-xs text-fg-muted">{t("inDataset", { count: formatNumber(fromDataset) })}</span>
          ) : null
        }
      >
        {observers.length === 0 ? (
          <p className="text-xs text-fg-muted">{t("noObserver", { height: formatHeight(ROLE_HEIGHT_M.pilot, units) })}</p>
        ) : null}
        <div className="space-y-3">
          {observers.map((row, i) => (
            <ObserverRow
              key={row.key}
              row={row}
              index={i}
              shownName={row.name.trim() || defaultName(observers, i)}
              form={form}
              fieldsKey={fieldsKey}
              onChange={updateObserver}
              onRemove={removeObserver}
            />
          ))}
        </div>
        <Button ref={addButtonRef} type="button" variant="outline" size="sm" className="w-full" onClick={addObserver} disabled={observers.length >= MAX_OBSERVERS}>
          <Plus aria-hidden />
          {t("addObserver")}
        </Button>
        {observers.length >= MAX_OBSERVERS ? <p className="text-xs text-fg-muted">{t("maxObservers", { max: MAX_OBSERVERS })}</p> : null}
      </ModuleSection>

      <ModuleSection title={t("aircraft")}>
        <NumField
          key={`target-${fieldsKey}`}
          label={t("targetHeight")}
          unit="m"
          value={target}
          onChange={setTarget}
          min={0}
          max={1500}
          hint={t("targetHeightHint")}
          presets={{ metric: TARGET_PRESETS, label: t("targetPresets") }}
          form={form}
        />
      </ModuleSection>

      {file ? (
        <ModuleSection title={t("features")}>
          <BatchToggle
            kind="line_of_sight"
            on={batch}
            onChange={setBatch}
            keyProperty={keyProperty}
            onKeyProperty={setKeyProperty}
            features={features}
            count={operationCount}
            selection={selectedFeatures.length > 0}
          />
        </ModuleSection>
      ) : null}

      <ModuleSection title={t("radioPath")}>
        <SwitchField
          label={t("radioCheck")}
          checked={radioCheck}
          onChange={setRadioCheck}
          hint={`${t("radioCheckHint")} ${RADIO_NOTE}`}
        />
        {radioCheck ? (
          <React.Fragment key={`radio-${fieldsKey}`}>
            <NumField
              label={t("frequency")}
              unit="MHz"
              value={frequency}
              onChange={setFrequency}
              min={30}
              max={100000}
              presets={{ metric: FREQUENCY_PRESETS, label: t("frequencyPresets") }}
              hint={t("frequencyHint")}
              form={form}
            />
            <NumField
              label={t("clearance")}
              unit="%"
              value={clearance}
              onChange={setClearance}
              min={0}
              max={100}
              hint={t("clearanceHint")}
              form={form}
            />
            <SwitchField
              label={t("fixedTarget")}
              checked={useRadioTarget}
              onChange={setUseRadioTarget}
              hint={t("fixedTargetHint")}
            />
            {useRadioTarget ? (
              <fieldset className="space-y-3 rounded border border-border p-3" aria-label={t("radioTarget")}>
                <Field label={t("targetName")}>
                  {(p) => (
                    <Input
                      {...p}
                      value={radioTarget.name}
                      maxLength={80}
                      placeholder={t("radioTarget")}
                      onChange={(e) => setRadioTarget((r) => ({ ...r, name: e.target.value }))}
                    />
                  )}
                </Field>
                <div className="grid grid-cols-2 gap-2">
                  <NumField label={t("latitude")} unit="°" value={radioTarget.lat} onChange={(v) => setRadioTarget((r) => ({ ...r, lat: v }))} min={-90} max={90} step={0.0001} form={form} />
                  <NumField label={t("longitude")} unit="°" value={radioTarget.lon} onChange={(v) => setRadioTarget((r) => ({ ...r, lon: v }))} min={-180} max={180} step={0.0001} form={form} />
                </div>
                <NumField
                  label={t("antennaHeight")}
                  unit="m"
                  value={radioTarget.height}
                  onChange={(v) => setRadioTarget((r) => ({ ...r, height: v }))}
                  min={0}
                  max={1500}
                  optional
                  hint={t("targetAntennaHint")}
                  form={form}
                />
                <PlaceOnMapButton
                  id={RADIO_TARGET_PICK_ID}
                  label={radioTarget.name.trim() || t("theRadioTarget")}
                  onPlaced={(lon, lat) => setRadioTarget((r) => ({ ...r, lon, lat }))}
                />
              </fieldset>
            ) : null}
          </React.Fragment>
        ) : null}
      </ModuleSection>

      <Advanced form={form}>
        <ModuleSection title={t("vlosGuidance")}>
          <div className="space-y-1.5">
            <p className="text-sm font-medium" id="los-aircraft">
              {t("aircraftType")}
            </p>
            <ToggleGroup type="single" value={aircraft} onValueChange={(v) => v && setAircraft(v as typeof aircraft)} aria-labelledby="los-aircraft">
              <ToggleGroupItem value="multirotor">{t("multirotor")}</ToggleGroupItem>
              <ToggleGroupItem value="fixed_wing">{t("fixedWing")}</ToggleGroupItem>
            </ToggleGroup>
          </div>
          <React.Fragment key={`vlos-${fieldsKey}`}>
            <NumField
              label={t("dimension")}
              unit="m"
              value={dimension}
              onChange={setDimension}
              min={0.01}
              max={30}
              step={0.05}
              optional
              hint={t("dimensionHint")}
              form={form}
            />
            <NumField label={t("visibility")} unit="m" value={visibility} onChange={setVisibility} min={500} max={100000} hint={t("visibilityHint")} form={form} />
          </React.Fragment>
        </ModuleSection>
        <ModuleSection title={t("gridTerrain")}>
          <React.Fragment key={`grid-${fieldsKey}`}>
            <NumField label={t("grid")} unit="m" value={grid} onChange={setGrid} min={5} max={500} hint={t("gridHint")} form={form} />
            <NumField label={t("maxRange")} unit="m" value={maxRange} onChange={setMaxRange} min={1} max={50000} optional hint={t("maxRangeHint")} form={form} />
            <NumField label={t("kVisible")} value={kVisible} onChange={setKVisible} min={0.5} max={100} step={0.01} decimals={4} hint={t("kVisibleHint")} form={form} />
            <NumField label={t("kRadio")} value={kRadio} onChange={setKRadio} min={0.5} max={100} step={0.01} decimals={4} hint={t("kRadioHint")} form={form} />
          </React.Fragment>
          <SwitchField
            label={t("obstacles")}
            checked={includeObstacles}
            onChange={setIncludeObstacles}
            hint={t("obstaclesHint")}
          />
        </ModuleSection>
      </Advanced>

      {runner.error ? (
        <ErrorState compact error={runner.error} title={t("couldNotStart")} onRetry={disabledReason ? undefined : onRun} retrying={runner.isPending} />
      ) : null}
      <RunButton onRun={onRun} pending={runner.isPending} disabledReason={disabledReason} label={t("run")} />
      <ResetFormButton
        onReset={() => {
          cancelMapPick();
          setFields({});
        }}
      />
    </form>
  );
}
