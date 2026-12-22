"use client";

/**
 * "Assemblies and events": outdoor gatherings the data pack cannot know (a match, a festival, a
 * market day), checked within 1 km of the operational volume (SORA 2.5 Step #8). Each entry has
 * a name, a place (latitude, longitude with an optional radius, typed or placed with a map click,
 * or a point or polygon of the dataset), the expected people and an optional time window. Typed
 * coordinates keep it keyboard-operable; nothing needs dragging on the map.
 */

import * as React from "react";
import { Crosshair, Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { formatCoord, formatDate, formatNumber, localizeUnits } from "@/lib/format";
import { cancelMapPick, startMapPick, useMapPick } from "@/lib/map-pick";
import { tr } from "@/lib/messages";
import { usePlan } from "@/lib/plan-store";
import { useUnits } from "@/lib/store";
import { ASSEMBLY_BAND_LABEL } from "@/lib/labels";
import type { AssemblyBand, AssemblyInput, DatasetFeatureCollection } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { announce } from "@/components/workspace/live-region";
import { ModuleSection, NumField, featureName } from "../shared";
import { assemblyPlace, circlePolygon, isAssemblyGeometry, parseLatLon } from "./volume";

/** At most this many entries (the API's limit). */
export const MAX_ASSEMBLIES = 100;

function bandOf(people: number | null | undefined): AssemblyBand {
  if (people === null || people === undefined) return "unknown";
  if (people < 40_000) return "lt_40k";
  return people <= 400_000 ? "40k_400k" : "gt_400k";
}

/** `datetime-local` text (local time) → ISO UTC, or null when empty or invalid. */
function localToUtc(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function describe(entry: AssemblyInput): string {
  const place = assemblyPlace(entry.geometry);
  const point = place ? formatCoord(place.lon, place.lat) : "";
  const where = place && entry.geometry.type !== "Point" ? tr("groundRisk.assembliesEntry.areaAround", { point }) : point;
  const people = entry.expected_people == null ? null : tr("groundRisk.assembliesEntry.people", { count: formatNumber(entry.expected_people) });
  const when = entry.start_utc || entry.end_utc ? `${formatDate(entry.start_utc)} – ${formatDate(entry.end_utc)}` : null;
  return [people, ASSEMBLY_BAND_LABEL[bandOf(entry.expected_people)], where, when].filter(Boolean).join(" · ");
}

export function AssembliesEntry({
  entries,
  onChange,
  features,
  selectedFeatures = [],
  disabledReason,
}: {
  entries: readonly AssemblyInput[];
  onChange: (entries: AssemblyInput[]) => void;
  features: DatasetFeatureCollection | null;
  /** selected feature indices: the flight geography (every feature when empty) */
  selectedFeatures?: readonly number[];
  /** shown instead of the add form (e.g. the operational volume is off) */
  disabledReason?: string | null;
}) {
  const t = useTranslations("groundRisk");
  const ids = React.useId();
  const units = useUnits();
  const nameRef = React.useRef<HTMLInputElement>(null);
  const [name, setName] = React.useState("");
  const [placeMode, setPlaceMode] = React.useState<"coordinates" | "feature">("coordinates");
  const [coords, setCoords] = React.useState("");
  const [radius, setRadius] = React.useState<number | null>(null);
  const [featureIndex, setFeatureIndex] = React.useState<string>("");
  const [people, setPeople] = React.useState<number | null>(null);
  const [start, setStart] = React.useState("");
  const [end, setEnd] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [fieldsKey, setFieldsKey] = React.useState(0);

  const placeFeatures = React.useMemo(
    () => (features?.features ?? []).filter((f) => isAssemblyGeometry(f.geometry)),
    [features],
  );
  const featureInFlightGeography =
    placeMode === "feature" &&
    featureIndex !== "" &&
    (selectedFeatures.length === 0 || selectedFeatures.includes(Number(featureIndex)));

  // "Place on map" (lib/map-pick.ts): the next map click (or Space on the focused map, for its
  // centre) fills the coordinates. Ends on Escape, when plan drawing starts and on unmount.
  const pickId = `${ids}-assembly`;
  const picking = useMapPick((s) => s.request?.id === pickId);
  const planDrawing = usePlan((s) => s.drawing);
  React.useEffect(
    () => () => {
      if (useMapPick.getState().request?.id === pickId) cancelMapPick();
    },
    [pickId],
  );
  const addHidden = Boolean(disabledReason) || placeMode !== "coordinates";
  React.useEffect(() => {
    if ((planDrawing || addHidden) && useMapPick.getState().request?.id === pickId) cancelMapPick();
  }, [planDrawing, addHidden, pickId]);
  React.useEffect(() => {
    if (!picking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      cancelMapPick();
      announce(t("assembliesEntry.pickCancelled"));
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [picking, t]);
  const placeOnMap = () => {
    if (picking) {
      cancelMapPick();
      announce(t("assembliesEntry.pickCancelled"));
      return;
    }
    usePlan.getState().cancelDrawing();
    startMapPick({
      id: pickId,
      label: t("assembliesEntry.pickLabel"),
      onPick: ([lon, lat]) => {
        setCoords(`${lat.toFixed(6)}, ${lon.toFixed(6)}`);
        setError(null);
        announce(t("assembliesEntry.placedAt", { point: formatCoord(lon, lat) }));
      },
    });
    announce(t("assembliesEntry.pickPrompt"));
  };

  const add = () => {
    const label = name.trim();
    if (!label) return setError(t("assembliesEntry.nameMissing"));
    if (label.length > 120) return setError(t("assembliesEntry.nameTooLong"));
    if (entries.length >= MAX_ASSEMBLIES) return setError(t("assembliesEntry.tooMany", { max: MAX_ASSEMBLIES }));
    let geometry: AssemblyInput["geometry"] | null = null;
    if (placeMode === "coordinates") {
      const p = parseLatLon(coords);
      if (!p) return setError(t("assembliesEntry.placeInvalid"));
      if (radius !== null && !(radius > 0 && radius <= 5_000)) return setError(localizeUnits(t("assembliesEntry.radiusInvalid"), units));
      geometry = radius ? circlePolygon(p.lon, p.lat, radius) : { type: "Point", coordinates: [p.lon, p.lat] };
    } else {
      const feature = placeFeatures.find((f) => String(f.properties._index) === featureIndex);
      if (!feature || !feature.geometry) return setError(t("assembliesEntry.featureMissing"));
      geometry = feature.geometry;
    }
    if (people !== null && !(Number.isInteger(people) && people >= 0 && people <= 100_000_000)) {
      return setError(t("assembliesEntry.peopleInvalid"));
    }
    const startUtc = localToUtc(start);
    const endUtc = localToUtc(end);
    if (startUtc && endUtc && endUtc <= startUtc) return setError(t("assembliesEntry.windowInvalid"));
    onChange([...entries, { name: label, geometry, expected_people: people, start_utc: startUtc, end_utc: endUtc }]);
    announce(t("assembliesEntry.addedAnnouncement", { name: label, count: entries.length + 1 }));
    if (useMapPick.getState().request?.id === pickId) cancelMapPick();
    setError(null);
    setName("");
    setCoords("");
    setRadius(null);
    setPeople(null);
    setStart("");
    setEnd("");
    setFieldsKey((k) => k + 1);
    nameRef.current?.focus();
  };

  // Enter in a field of the add form adds the entry (after the field has committed its value)
  // instead of submitting the module form, which would run the analysis.
  const addRef = React.useRef(add);
  addRef.current = add;
  const [addRequest, setAddRequest] = React.useState(0);
  React.useEffect(() => {
    if (addRequest > 0) addRef.current();
  }, [addRequest]);
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Enter" || e.defaultPrevented || (e.target as HTMLElement).tagName !== "INPUT") return;
    e.preventDefault();
    setAddRequest((n) => n + 1);
  };

  const remove = (index: number) => {
    const removed = entries[index];
    onChange(entries.filter((_, i) => i !== index));
    if (removed) announce(t("assembliesEntry.removed", { name: removed.name }));
    nameRef.current?.focus();
  };

  return (
    <ModuleSection
      title={t("assembliesEntry.title")}
      aside={entries.length > 0 ? <span className="text-xs text-fg-muted">{t("assembliesEntry.added", { count: entries.length })}</span> : null}
    >
      <p className="text-xs text-fg-muted">{t("assembliesEntry.intro")}</p>
      {entries.length > 0 ? (
        <ul className="space-y-1.5" aria-label={t("assembliesEntry.list")}>
          {entries.map((entry, i) => (
            <li key={`${entry.name}-${i}`} className="flex items-start gap-2 rounded border border-border p-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{entry.name}</p>
                <p className="text-xs text-fg-muted">{describe(entry)}</p>
              </div>
              <IconButton label={t("assembliesEntry.remove", { name: entry.name })} icon={<Trash2 />} size="icon-sm" onClick={() => remove(i)} />
            </li>
          ))}
        </ul>
      ) : null}

      {disabledReason ? (
        <p className="text-xs text-fg-muted">{disabledReason}</p>
      ) : (
        <div role="group" aria-labelledby={`${ids}-add`} onKeyDown={onKeyDown} className="space-y-3 rounded border border-dashed border-border p-2.5">
          <p id={`${ids}-add`} className="text-sm font-medium">
            {t("assembliesEntry.add")}
          </p>
          <Field label={t("assembliesEntry.name")} hint={t("assembliesEntry.nameHint")}>
            {(p) => <Input {...p} ref={nameRef} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />}
          </Field>
          <div className="space-y-1.5">
            <p className="text-sm font-medium" id={`${ids}-place`}>
              {t("assembliesEntry.place")}
            </p>
            <ToggleGroup
              type="single"
              value={placeMode}
              onValueChange={(v) => v && setPlaceMode(v as typeof placeMode)}
              aria-labelledby={`${ids}-place`}
            >
              <ToggleGroupItem value="coordinates">{t("assembliesEntry.coordinates")}</ToggleGroupItem>
              <ToggleGroupItem value="feature" disabled={placeFeatures.length === 0}>
                {t("assembliesEntry.datasetFeature")}
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
          {placeMode === "coordinates" ? (
            <>
              <Field label={t("assembliesEntry.latLon")} hint={t("assembliesEntry.latLonHint")}>
                {(p) => (
                  <Input {...p} value={coords} inputMode="decimal" autoComplete="off" onChange={(e) => setCoords(e.target.value)} />
                )}
              </Field>
              <Button type="button" variant={picking ? "secondary" : "outline"} size="sm" aria-pressed={picking} onClick={placeOnMap}>
                <Crosshair aria-hidden />
                {picking ? t("assembliesEntry.picking") : t("assembliesEntry.placeOnMap")}
              </Button>
              {picking ? (
                <p className="rounded border border-accent/60 bg-accent/10 px-2 py-1.5 text-xs">{t("assembliesEntry.pickPrompt")}</p>
              ) : null}
              <NumField
                key={`radius-${fieldsKey}`}
                label={t("assembliesEntry.radius")}
                unit="m"
                value={radius}
                onChange={setRadius}
                min={1}
                max={5000}
                optional
                hint={t("assembliesEntry.radiusHint")}
              />
            </>
          ) : (
            <div className="space-y-1.5">
              <label htmlFor={`${ids}-feature`} className="text-sm font-medium">
                {t("assembliesEntry.feature")}
              </label>
              <Select value={featureIndex} onValueChange={setFeatureIndex}>
                <SelectTrigger id={`${ids}-feature`}>
                  <SelectValue placeholder={t("assembliesEntry.chooseFeature")} />
                </SelectTrigger>
                <SelectContent>
                  {placeFeatures.map((f) => (
                    <SelectItem key={f.properties._index} value={String(f.properties._index)}>
                      {featureName(f.properties)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {featureInFlightGeography ? (
                <p className="text-xs text-warn">
                  {selectedFeatures.length === 0 ? t("assembliesEntry.inFlightGeographyAll") : t("assembliesEntry.inFlightGeographySelected")}
                </p>
              ) : null}
            </div>
          )}
          <NumField
            key={`people-${fieldsKey}`}
            label={t("assembliesEntry.expectedPeople")}
            value={people}
            onChange={setPeople}
            min={0}
            max={100_000_000}
            integer
            optional
            hint={t("assembliesEntry.expectedPeopleHint")}
          />
          {/* One column: a date-and-time input needs the whole width of the side panel. */}
          <div className="space-y-3">
            <Field label={t("assembliesEntry.starts")} hint={t("assembliesEntry.localTimeHint")}>
              {(p) => <Input {...p} type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />}
            </Field>
            <Field label={t("assembliesEntry.ends")} hint={t("assembliesEntry.localTimeHint")}>
              {(p) => <Input {...p} type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />}
            </Field>
          </div>
          {error ? (
            <p role="alert" className="text-xs text-danger">
              {error}
            </p>
          ) : null}
          <Button type="button" variant="secondary" size="sm" className="w-full" onClick={add}>
            <Plus aria-hidden />
            {t("assembliesEntry.addButton")}
          </Button>
        </div>
      )}
    </ModuleSection>
  );
}
