"use client";

/**
 * "Operational volume" form section: the SORA 2.5 flight geography height and every
 * contingency-volume term, pre-filled from the aircraft class, each editable with a hint naming
 * its formula and source, plus the adjacent-area switch and the density grid size. A preview
 * shows the sizes the analysis will compute.
 */

import * as React from "react";
import { RotateCcw } from "lucide-react";
import { useTranslations } from "next-intl";
import { formatLength } from "@/lib/format";
import { AIRCRAFT_TYPE_LABEL } from "@/lib/labels";
import type { Units } from "@/lib/store";
import type { AircraftType } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Advanced, NumField, SwitchField, type FormErrors } from "../shared";
import { autoGridM, previewVolume, type VolumeForm } from "./volume";

export interface VolumeFieldsProps {
  value: VolumeForm;
  onChange: (patch: Partial<VolumeForm>) => void;
  adjacentArea: boolean;
  onAdjacentArea: (on: boolean) => void;
  gridM: number | null;
  onGridM: (value: number | null) => void;
  /** values of the rest of the form, for the preview and the defaults shown in hints */
  heightAgl: number | null;
  speed: number | null;
  dimension: number | null;
  bufferRule: "one_to_one" | "ballistic";
  /** name of the aircraft class the terms came from, or null for Custom */
  presetName: string | null;
  onResetTerms: () => void;
  form: FormErrors;
  units: Units;
  /** changes when the fields are set from an analysis or reset (remounts invalid text) */
  fieldsKey: number;
}

export function VolumeFields({
  value: v,
  onChange,
  adjacentArea,
  onAdjacentArea,
  gridM,
  onGridM,
  heightAgl,
  speed,
  dimension,
  bufferRule,
  presetName,
  onResetTerms,
  form,
  units,
  fieldsKey,
}: VolumeFieldsProps) {
  const t = useTranslations("groundRisk");
  const typeId = React.useId();
  const preview = previewVolume(v, { speed, heightAgl, dimension, rule: bufferRule });
  const fgHeight = v.fgHeight ?? heightAgl;
  const autoGrid = fgHeight === null ? null : autoGridM(fgHeight);
  const fixedWing = v.aircraft === "fixed_wing";
  const set = <K extends keyof VolumeForm>(key: K) => (value: VolumeForm[K]) => onChange({ [key]: value } as Partial<VolumeForm>);

  return (
    <div className="space-y-3">
      <NumField
        key={`fg-${fieldsKey}`}
        label={t("volumeFields.fgHeight")}
        unit="m"
        value={v.fgHeight}
        onChange={set("fgHeight")}
        min={1}
        max={1500}
        optional
        hint={
          heightAgl !== null
            ? t("volumeFields.fgHeightHintWithHeight", { height: formatLength(heightAgl, units) })
            : t("volumeFields.fgHeightHint")
        }
        form={form}
      />

      <div className="rounded border border-border bg-elevated/40 p-2.5 text-xs">
        {preview ? (
          <p>
            {t.rich("volumeFields.preview", {
              label: (chunks) => <span className="font-medium text-fg">{chunks}</span>,
              cv: formatLength(preview.sCv, units),
              height: formatLength(preview.hCv, units),
              grb: formatLength(preview.grb, units),
              adjacent: formatLength(preview.adjacent, units),
            })}
          </p>
        ) : (
          <p className="text-fg-muted">{t("volumeFields.previewMissing")}</p>
        )}
      </div>

      <Advanced label={t("volumeFields.terms")} form={form}>
        <p className="text-xs text-fg-muted">
          {presetName ? t("volumeFields.termsNotePreset", { name: presetName }) : t("volumeFields.termsNote")}
        </p>
        <div className="space-y-1.5">
          <p className="text-sm font-medium" id={typeId}>
            {t("volumeFields.manoeuvre")}
          </p>
          <ToggleGroup type="single" value={v.aircraft} onValueChange={(x) => x && onChange({ aircraft: x as AircraftType })} aria-labelledby={typeId}>
            <ToggleGroupItem value="multirotor">{t("volumeFields.stop", { type: AIRCRAFT_TYPE_LABEL.multirotor })}</ToggleGroupItem>
            <ToggleGroupItem value="fixed_wing">{t("volumeFields.turn", { type: AIRCRAFT_TYPE_LABEL.fixed_wing })}</ToggleGroupItem>
          </ToggleGroup>
        </div>
        <React.Fragment key={`terms-${fieldsKey}`}>
          <NumField
            label={t("volumeFields.gnss")}
            unit="m"
            value={v.gnss}
            onChange={set("gnss")}
            min={0}
            max={500}
            hint={t("volumeFields.gnssHint")}
            form={form}
          />
          <NumField
            label={t("volumeFields.position")}
            unit="m"
            value={v.position}
            onChange={set("position")}
            min={0}
            max={500}
            hint={t("volumeFields.positionHint")}
            form={form}
          />
          <NumField
            label={t("volumeFields.map")}
            unit="m"
            value={v.map}
            onChange={set("map")}
            min={0}
            max={500}
            hint={t("volumeFields.mapHint")}
            form={form}
          />
          <NumField
            label={t("volumeFields.reaction")}
            unit="s"
            value={v.reaction}
            onChange={set("reaction")}
            min={0}
            max={60}
            hint={t("volumeFields.reactionHint")}
            form={form}
          />
          {fixedWing ? (
            <NumField
              label={t("volumeFields.bank")}
              unit="°"
              value={v.bank}
              onChange={set("bank")}
              min={5}
              max={75}
              hint={t("volumeFields.bankHint")}
              form={form}
            />
          ) : (
            <NumField
              label={t("volumeFields.pitch")}
              unit="°"
              value={v.pitch}
              onChange={set("pitch")}
              min={5}
              max={75}
              hint={t("volumeFields.pitchHint")}
              form={form}
            />
          )}
          <NumField
            label={t("volumeFields.altimetry")}
            unit="m"
            value={v.altimetry}
            onChange={set("altimetry")}
            min={0}
            max={500}
            hint={t("volumeFields.altimetryHint")}
            form={form}
          />
          <NumField
            label={t("volumeFields.climb")}
            unit="°"
            value={v.climb}
            onChange={set("climb")}
            min={0}
            max={90}
            hint={t("volumeFields.climbHint")}
            form={form}
          />
        </React.Fragment>
        <Button type="button" variant="ghost" size="sm" className="w-full" onClick={onResetTerms}>
          <RotateCcw aria-hidden />
          {t("volumeFields.resetTerms")}
        </Button>
      </Advanced>

      <SwitchField
        label={t("volumeFields.adjacent")}
        checked={adjacentArea}
        onChange={onAdjacentArea}
        hint={t("volumeFields.adjacentHint")}
      />
      <NumField
        key={`grid-${fieldsKey}`}
        label={t("volumeFields.gridCell")}
        unit="m"
        value={gridM}
        onChange={onGridM}
        min={25}
        max={10000}
        optional
        hint={
          autoGrid !== null ? t("volumeFields.gridCellHintWithSize", { size: formatLength(autoGrid, units) }) : t("volumeFields.gridCellHint")
        }
        form={form}
      />
    </div>
  );
}
