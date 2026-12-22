"use client";

/**
 * Airspace module: indicative zones, free-flight ceilings, terrain and obstacle clearance for
 * the selected features (or the whole dataset), plus an H3 flyability grid. The planned height
 * is read above ground (AGL), above the take-off point or above sea level (AMSL): the last two
 * give terrain-true heights above ground along the flight, the stretches below a minimum height
 * and above the ceiling (airbrief_core/analyses/heights.py).
 */

import * as React from "react";
import type { PickingInfo } from "@deck.gl/core";
import { Plane } from "lucide-react";
import { useTranslations } from "next-intl";
import { ZONE_LABEL, toneForFlyability, toneForZone, toneRgba } from "@/lib/colors";
import { areaParts, formatCoord, formatHeight, formatLength, formatNumber, heightParts, lengthParts } from "@/lib/format";
import { profileJurisdiction } from "@/lib/jurisdiction";
import { HEIGHT_REFERENCE_SUFFIX, OBSTACLE_HEIGHT_SOURCE_LABEL, TAKEOFF_SOURCE_LABEL } from "@/lib/labels";
import { tr } from "@/lib/messages";
import { usePlan } from "@/lib/plan-store";
import { useMeta } from "@/lib/queries";
import {
  MODULE_META,
  type LegendSpec,
  type ModuleDefinition,
  type ModuleLayerContext,
  type ModuleLayerOutput,
  type ModulePanelProps,
  type ModuleResultsProps,
} from "@/lib/modules";
import { useUnits } from "@/lib/store";
import {
  analysisResult,
  type AirspaceResult,
  type AnalysisInfo,
  type FeatureCollection,
  type FlyabilityCell,
  type Geometry,
  type HeightReference,
  type HeightSegment,
  type ObstacleHit,
  type TakeoffPoint,
  type ZoneHit,
  type ZoneRules,
} from "@/lib/types";
import { derived, geoJsonLayer, h3Layer, hatchZoneLayer, mapPalette, pointLayer, textLabelLayer, zoneLegend } from "@/components/map/layers/common";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { KpiGrid, KpiTile } from "@/components/ui/kpi-tile";
import { useAnalysisRunner } from "@/components/workspace/analysis-runner";
import { PlanStartHint } from "@/components/workspace/plan-start";
import {
  Advanced,
  DEFAULT_HEIGHT_REFERENCE,
  DemCaveat,
  Disclaimer,
  FormErrorSummary,
  HeightReferenceField,
  InputHint,
  IssueList,
  ModuleSection,
  NumField,
  RunButton,
  SwitchField,
  SyntheticNote,
  ToneBadge,
  VerdictBanner,
  ZONE_ORDER,
  currentUnits,
  formatDistanceKm,
  heightReferenceFromParams,
  heightReferenceParams,
  pointBounds,
  resultLayer,
  useFocusMap,
  useFormErrors,
  type HeightReferenceState,
} from "../shared";
import { ResetFormButton, paramBoolean, paramNumber, useFormFromAnalysis } from "../analysis-form";
import { BatchToggle, batchDisabledReason, withBatch } from "../batch";
import { batchFeatureCount, batchFromParams, batchParams } from "@/lib/batch";
import { HeightProfileChart, HeightStretchTable, HeightsNotAssessedBanner, heightRangeParts, heightStretches } from "../height-profile";
import { DigitalSkyLink, NotAssessedBanner, RedZonesBanner } from "./assessment-notice";
import {
  ZoneInputsFields,
  defaultZoneInputs,
  useRingsProfile,
  useRulesJurisdiction,
  zoneInputsFromParams,
  zoneInputsParams,
  type ZoneInputs,
} from "./zone-inputs";
import { BandChips, InactiveZones, zoneActivityColumns } from "./zone-results";
import { h3Collection } from "../h3-layers";

/** Heights matching the zone ceilings; in imperial they show as whole feet but keep these exact metres. */
const ALTITUDE_PRESETS: readonly number[] = [30, 60, 120];

/** Form defaults, the same as the API's (airbrief_core AirspaceParams). */
const DEFAULTS = {
  altitude: 120,
  grid: true,
  datapackZones: true,
  resolution: 9,
  obstacleSearch: 300,
  clearance: 30,
  spacing: 30,
  maxGridCells: 20_000,
  minAgl: 30,
} as const;

/** Largest planned height above ground or above take-off (an AMSL level may be higher). */
const MAX_ABOVE_GROUND_M = 1500;
const MAX_AMSL_M = 9000;

function flyabilityLabel(status: FlyabilityCell["status"]): string {
  return tr(`airspace.flyability.${status}`);
}

/** "120 m AGL", "120 m above take-off", "1,050 m AMSL" in the user's units. */
function plannedHeightText(value: number, reference: HeightReference | undefined, units: ReturnType<typeof useUnits>): string {
  return `${formatHeight(value, units)} ${HEIGHT_REFERENCE_SUFFIX[reference ?? "agl"]}`;
}

/** Where the take-off point is and how its ground elevation is known. */
function takeoffText(t: TakeoffPoint, units: ReturnType<typeof useUnits>): string {
  const where = TAKEOFF_SOURCE_LABEL[t.source];
  const elevation =
    t.elevation_m === null
      ? tr("airspace.heights.elevationUnknown")
      : tr("airspace.heights.ground", {
          height: formatHeight(t.elevation_m, units),
          source: tr(t.elevation_source === "override" ? "airspace.heights.typed" : "airspace.heights.fromTerrain"),
        });
  return tr("airspace.heights.takeoffText", { coord: formatCoord(t.lon, t.lat), where, elevation });
}

function totalLength(segments: readonly HeightSegment[] | undefined): number {
  return (segments ?? []).reduce((sum, s) => sum + s.length_m, 0);
}

function AirspacePanel({ file, features, selectedFeatures, analysis }: ModulePanelProps) {
  const t = useTranslations("airspace");
  const runner = useAnalysisRunner();
  const form = useFormErrors();
  const [altitude, setAltitude] = React.useState<number | null>(DEFAULTS.altitude);
  const [heights, setHeights] = React.useState<HeightReferenceState>(DEFAULT_HEIGHT_REFERENCE);
  const [minAgl, setMinAgl] = React.useState<number | null>(DEFAULTS.minAgl);
  const [grid, setGrid] = React.useState<boolean>(DEFAULTS.grid);
  const [datapackZones, setDatapackZones] = React.useState<boolean>(DEFAULTS.datapackZones);
  const [resolution, setResolution] = React.useState<number | null>(DEFAULTS.resolution);
  const [obstacleSearch, setObstacleSearch] = React.useState<number | null>(DEFAULTS.obstacleSearch);
  const [clearance, setClearance] = React.useState<number | null>(DEFAULTS.clearance);
  const [spacing, setSpacing] = React.useState<number | null>(DEFAULTS.spacing);
  const [maxGridCells, setMaxGridCells] = React.useState<number | null>(DEFAULTS.maxGridCells);
  const [batch, setBatch] = React.useState(false);
  const [keyProperty, setKeyProperty] = React.useState<string | null>(null);
  const [zones, setZones] = React.useState<ZoneInputs>(defaultZoneInputs);
  const jurisdiction = useRulesJurisdiction(zones);
  useRingsProfile(zones.profile);

  /** Every field from stored parameters; missing ones take the default (as the API does). */
  const applyParams = (p: Readonly<Record<string, unknown>>) => {
    setAltitude(paramNumber(p, "altitude_agl_m", DEFAULTS.altitude));
    setHeights(heightReferenceFromParams(p));
    setMinAgl(paramNumber(p, "min_agl_m", DEFAULTS.minAgl));
    setGrid(paramBoolean(p, "grid", DEFAULTS.grid));
    setDatapackZones(paramBoolean(p, "include_datapack_zones", DEFAULTS.datapackZones));
    setResolution(paramNumber(p, "h3_resolution", DEFAULTS.resolution));
    setObstacleSearch(paramNumber(p, "obstacle_search_m", DEFAULTS.obstacleSearch));
    setClearance(paramNumber(p, "vertical_clearance_m", DEFAULTS.clearance));
    setSpacing(paramNumber(p, "profile_spacing_m", DEFAULTS.spacing));
    setMaxGridCells(paramNumber(p, "max_grid_cells", DEFAULTS.maxGridCells));
    const b = batchFromParams(p);
    setBatch(b.on);
    setKeyProperty(b.keyProperty);
    setZones(zoneInputsFromParams(p));
  };
  const { markStarted, setFields, fieldsKey } = useFormFromAnalysis(analysis, applyParams);

  const ready = file?.status === "COMPLETED";
  const batchCount = batchFeatureCount(features, selectedFeatures);
  const disabledReason = !file
    ? t("panel.noFile")
    : !ready
      ? t("panel.processing")
      : batchDisabledReason("airspace", batch, batchCount);

  const reference = heights.reference;
  // a fixed level, AMSL or above the ellipsoid: no 120 m cap and no AGL presets
  const amsl = reference === "amsl" || reference === "ellipsoid";

  const onRun = form.guard(() => {
    void runner
      .run("airspace", {
        altitude_agl_m: altitude ?? DEFAULTS.altitude,
        ...heightReferenceParams(heights),
        min_agl_m: minAgl ?? DEFAULTS.minAgl,
        grid,
        include_datapack_zones: datapackZones,
        h3_resolution: resolution ?? DEFAULTS.resolution,
        obstacle_search_m: obstacleSearch ?? DEFAULTS.obstacleSearch,
        vertical_clearance_m: clearance ?? DEFAULTS.clearance,
        profile_spacing_m: spacing ?? DEFAULTS.spacing,
        max_grid_cells: maxGridCells ?? DEFAULTS.maxGridCells,
        ...batchParams(batch, keyProperty),
        ...zoneInputsParams(zones),
      })
      .then((info) => {
        if (info) markStarted(info.id);
      });
  });

  return (
    <form className="space-y-4 text-sm" onSubmit={(e) => e.preventDefault()} aria-label={t("panel.label")}>
      {!file ? (
        <PlanStartHint purpose={t("panel.purpose")} />
      ) : (
        <InputHint>{selectedFeatures.length > 0 ? t("panel.selected", { count: selectedFeatures.length }) : t("panel.everyFeature")}</InputHint>
      )}
      <FormErrorSummary form={form} />
      <RedZonesBanner jurisdiction={jurisdiction} />

      <ModuleSection title={t("panel.plannedHeight")}>
        <HeightReferenceField
          value={heights}
          onChange={setHeights}
          form={form}
          fieldsKey={fieldsKey}
          pickId="airspace-takeoff"
          defaultTakeoff={t("panel.defaultTakeoff")}
        />
        <NumField
          // A new reference is a new field: its bounds, presets and unit text change.
          key={`altitude-${reference}-${fieldsKey}`}
          label={t(`heightField.${reference}.label`)}
          unit="m"
          value={altitude}
          onChange={setAltitude}
          min={1}
          max={amsl ? MAX_AMSL_M : MAX_ABOVE_GROUND_M}
          hint={t(`heightField.${reference}.hint`)}
          presets={amsl ? undefined : { metric: ALTITUDE_PRESETS, label: t("panel.heightPresets") }}
          form={form}
        />
        {/* The minimum is checked where the height above ground varies: above take-off and AMSL. */}
        {reference === "agl" ? null : (
          <NumField
            key={`min-agl-${fieldsKey}`}
            label={t("panel.minAgl")}
            unit="m"
            value={minAgl}
            onChange={setMinAgl}
            min={0}
            max={MAX_ABOVE_GROUND_M}
            hint={t("panel.minAglHint")}
            form={form}
          />
        )}
      </ModuleSection>

      <ModuleSection title={t("panel.options")}>
        <SwitchField label={t("panel.grid")} checked={grid} onChange={setGrid} hint={t("panel.gridHint")} />
        <SwitchField label={t("panel.datapackZones")} checked={datapackZones} onChange={setDatapackZones} hint={t("panel.datapackZonesHint")} />
        {file ? (
          <BatchToggle
            kind="airspace"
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

      <ZoneInputsFields value={zones} onChange={setZones} form={form} fieldsKey={fieldsKey} analysis={analysis} />

      <Advanced form={form}>
        <React.Fragment key={fieldsKey}>
          <NumField label={t("panel.resolution")} value={resolution} onChange={setResolution} min={6} max={11} step={1} decimals={0} integer hint={t("panel.resolutionHint")} form={form} />
          <NumField
            label={t("panel.cellLimit")}
            value={maxGridCells}
            onChange={setMaxGridCells}
            min={100}
            max={200_000}
            step={1000}
            decimals={0}
            integer
            hint={t("panel.cellLimitHint")}
            form={form}
          />
          <NumField label={t("panel.obstacleSearch")} unit="m" value={obstacleSearch} onChange={setObstacleSearch} min={0} max={5000} form={form} />
          <NumField label={t("panel.clearance")} unit="m" value={clearance} onChange={setClearance} min={0} max={500} hint={t("panel.clearanceHint")} form={form} />
          <NumField label={t("panel.spacing")} unit="m" value={spacing} onChange={setSpacing} min={5} max={1000} form={form} />
        </React.Fragment>
      </Advanced>

      <RunButton onRun={onRun} pending={runner.isPending} disabledReason={disabledReason} label={t("panel.run")} />
      <ResetFormButton onReset={() => setFields({})} />
    </form>
  );
}

/** "25 m" or "25 m (assumed height)" when OSM maps no height and a per-kind default was used. */
function obstacleHeightText(o: ObstacleHit, units: ReturnType<typeof useUnits>): string {
  const height = formatHeight(o.height_m, units);
  return o.height_assumed ? `${height} (${OBSTACLE_HEIGHT_SOURCE_LABEL.default.toLowerCase()})` : height;
}

function AirspaceHeights({ result, units }: { result: AirspaceResult; units: ReturnType<typeof useUnits> }) {
  const t = useTranslations("airspace");
  const focus = useFocusMap();
  const reference = result.height_reference ?? "agl";
  const terrainTrue = reference !== "agl";
  const stretches = heightStretches(result.below_min_agl, result.above_ceiling);
  const isRoute = result.profile.length > 1;
  const level = result.flight_level_amsl_m ?? null;
  const flightLabel =
    terrainTrue && level !== null
      ? t("heights.flightLevel", { height: formatHeight(level, units) })
      : t("heights.flight", { height: plannedHeightText(result.altitude_agl_m, reference, units) });
  const stretchFeatures = resultLayer(result.layers, "heights");
  if (!terrainTrue && !isRoute && stretches.length === 0) return null;
  const lead = (chunks: React.ReactNode) => <span className="font-medium text-fg">{chunks}</span>;
  return (
    <ModuleSection title={t("heights.title")}>
      {result.takeoff ? (
        <p className="text-xs text-fg-muted">
          {level !== null
            ? t.rich("heights.takeoffLevel", { lead, takeoff: takeoffText(result.takeoff, units), level: formatHeight(level, units) })
            : t.rich("heights.takeoff", { lead, takeoff: takeoffText(result.takeoff, units) })}
        </p>
      ) : null}
      {isRoute ? (
        <HeightProfileChart
          title={t("heights.profileTitle")}
          points={result.profile}
          units={units}
          flightLabel={flightLabel}
          minAgl={result.min_agl_m ?? null}
          below={result.below_min_agl ?? []}
          above={result.above_ceiling ?? []}
        />
      ) : null}
      {stretches.length > 0 ? (
        <HeightStretchTable
          stretches={stretches}
          units={units}
          onSelect={(s) => {
            const feature = stretchFeatures.features.find((f) => f.id === s.id);
            if (feature) focus(feature);
          }}
        />
      ) : isRoute && terrainTrue && result.heights_assessed !== false ? (
        <p className="text-xs text-fg-muted">{t("heights.withinLimits", { height: formatHeight(result.min_agl_m ?? DEFAULTS.minAgl, units) })}</p>
      ) : null}
      <DemCaveat dem={result.dem} />
    </ModuleSection>
  );
}

function AirspaceResults({ analysis }: ModuleResultsProps) {
  const t = useTranslations("airspace");
  const units = useUnits();
  const focus = useFocusMap();
  const result = analysisResult(analysis, "airspace");
  const meta = useMeta().data;
  const jurisdiction = profileJurisdiction(result?.zone_profile, meta, (analysis?.params.zone_rules ?? null) as ZoneRules | null);

  const zoneColumns = React.useMemo<DataTableColumn<ZoneHit>[]>(
    () => [
      { id: "name", header: t("columns.zone"), rowHeader: true, cell: (z) => z.name, sortValue: (z) => z.name },
      {
        id: "zone",
        header: t("columns.class"),
        cell: (z) =>
          z.basis === "verify_official_map" ? (
            <ToneBadge tone="warn" label={t("verifyOnDigitalSky")} />
          ) : (
            <ToneBadge tone={toneForZone(z.zone)} label={ZONE_LABEL[z.zone]} />
          ),
        sortValue: (z) => ZONE_ORDER[z.zone],
      },
      { id: "ring", header: t("columns.ring"), cell: (z) => z.ring ?? "—", sortValue: (z) => z.ring ?? "" },
      {
        id: "ceiling",
        header: t("columns.ceiling"),
        numeric: true,
        cell: (z) =>
          z.permission_required
            ? z.agl_margin_m != null && z.agl_margin_m < 0
              ? t("results.permissionOver", { height: formatHeight(-z.agl_margin_m, units) })
              : t("results.permission")
            : formatHeight(z.ceiling_agl_m, units),
        sortValue: (z) => (z.permission_required ? -1 : z.ceiling_agl_m),
      },
      { id: "distance", header: t("columns.distance"), numeric: true, cell: (z) => formatDistanceKm(z.distance_km, units), sortValue: (z) => z.distance_km },
      {
        id: "overlap",
        header: t("columns.overlap"),
        numeric: true,
        cell: (z) =>
          z.overlap_area_m2 !== null && z.overlap_area_m2 !== undefined
            ? areaParts(z.overlap_area_m2, units).text
            : formatLength(z.overlap_length_m ?? null, units),
        sortValue: (z) => z.overlap_area_m2 ?? z.overlap_length_m ?? null,
      },
      ...zoneActivityColumns(),
    ],
    [units, t],
  );

  const obstacleColumns = React.useMemo<DataTableColumn<ObstacleHit>[]>(
    () => [
      { id: "name", header: t("columns.obstacle"), rowHeader: true, cell: (o) => o.name ?? o.kind, sortValue: (o) => o.name ?? o.kind },
      {
        id: "conflict",
        header: t("columns.status"),
        cell: (o) => <ToneBadge tone={o.conflict ? "danger" : "ok"} label={t(o.conflict ? "results.conflict" : "results.clear")} />,
        sortValue: (o) => (o.conflict ? 0 : 1),
      },
      {
        id: "height",
        header: t("columns.height"),
        numeric: true,
        cell: (o) =>
          o.height_assumed ? (
            <>
              {formatHeight(o.height_m, units)}
              <span className="block text-fg-muted">{OBSTACLE_HEIGHT_SOURCE_LABEL.default}</span>
            </>
          ) : (
            formatHeight(o.height_m, units)
          ),
        sortValue: (o) => o.height_m,
      },
      { id: "clearance", header: t("columns.clearance"), numeric: true, cell: (o) => formatHeight(o.clearance_m, units), sortValue: (o) => o.clearance_m },
      { id: "distance", header: t("columns.distance"), numeric: true, cell: (o) => formatLength(o.distance_m, units), sortValue: (o) => o.distance_m },
    ],
    [units, t],
  );

  if (!analysis) return null;
  if (!result) {
    return analysis.status === "COMPLETED" ? (
      <EmptyState compact icon={<Plane />} title={t("results.noResult")} description={t("results.noResultText")} />
    ) : null;
  }

  const reference = result.height_reference ?? "agl";
  const terrainTrue = reference !== "agl";
  const planned = plannedHeightText(result.altitude_agl_m, reference, units);
  const isRoute = result.profile.length > 1;
  const nearest = result.nearest_aerodromes[0] ?? null;
  const ceiling = result.permission_required
    ? t("kpi.permissionRequired")
    : result.effective_ceiling_agl_m === null
      ? t("kpi.restricted")
      : heightParts(result.effective_ceiling_agl_m, units);
  const belowM = totalLength(result.below_min_agl);
  const aboveM = totalLength(result.above_ceiling);
  const cellsBelow = result.cells_below_min_agl ?? 0;
  const cellsAbove = result.cells_above_ceiling ?? 0;
  const belowAny = belowM > 0 || cellsBelow > 0;
  const aboveAny = aboveM > 0 || cellsAbove > 0;
  const minAgl = result.min_agl_m ?? DEFAULTS.minAgl;
  const showHeightTiles = terrainTrue || belowAny || aboveAny;
  const assessed = result.heights_assessed !== false;
  const notAssessedMessage = result.issues.find((i) => i.code === "heights_not_assessed")?.message ?? null;

  return (
    <div className="space-y-4">
      <VerdictBanner verdict={result.verdict} title={t("results.verdictTitle")} summary={result.summary} />
      <RedZonesBanner jurisdiction={jurisdiction} />
      <NotAssessedBanner result={result} jurisdiction={jurisdiction} />
      <HeightsNotAssessedBanner assessed={result.heights_assessed} message={notAssessedMessage} />
      <SyntheticNote synthetic={analysis.datapack_synthetic} />

      <KpiGrid label={t("kpi.label")}>
        <KpiTile
          label={t("kpi.ceiling")}
          value={ceiling}
          tone={result.permission_required ? "warn" : "neutral"}
          toneLabel={result.permission_required ? t("kpi.needsPermission") : undefined}
          explanation={t("kpi.planned", { height: planned })}
        />
        <KpiTile label={t("kpi.terrain")} value={heightParts(result.max_terrain_m, units)} explanation={t("kpi.terrainNote")} />
        <KpiTile
          label={t("kpi.top")}
          value={heightParts(result.max_altitude_amsl_m, units)}
          explanation={t(terrainTrue && result.flight_level_amsl_m != null ? "kpi.topLevel" : "kpi.topSum")}
        />
        {showHeightTiles ? (
          <>
            <KpiTile
              label={t("kpi.agl")}
              value={assessed ? heightRangeParts(result.agl_min_m, result.agl_max_m, units) : t("kpi.notAssessed")}
              tone={!assessed ? "warn" : belowAny ? "warn" : aboveAny ? "danger" : "ok"}
              toneLabel={
                !assessed
                  ? t("kpi.noTerrainModel")
                  : belowAny
                    ? t("kpi.belowInPlaces", { height: formatHeight(minAgl, units) })
                    : t(aboveAny ? "kpi.aboveInPlaces" : "kpi.withinLimits")
              }
              explanation={t(terrainTrue ? "kpi.aglRange" : "kpi.aglConstant")}
            />
            {/* AGL plans are not checked against a minimum (their height is the planned one). */}
            {terrainTrue ? (
              <KpiTile
                label={t("kpi.belowMin")}
                value={isRoute ? lengthParts(belowM, units) : t("kpi.cells", { count: cellsBelow })}
                tone={belowAny ? "warn" : "ok"}
                toneLabel={belowAny ? t("kpi.under", { height: formatHeight(minAgl, units) }) : t("kpi.none")}
                explanation={isRoute ? t("kpi.stretches", { count: (result.below_min_agl ?? []).length }) : t("kpi.gridCells")}
              />
            ) : null}
            <KpiTile
              label={t("kpi.aboveCeiling")}
              value={isRoute ? lengthParts(aboveM, units) : t("kpi.cells", { count: cellsAbove })}
              tone={aboveAny ? "danger" : "ok"}
              toneLabel={t(aboveAny ? "kpi.higherThanCeiling" : "kpi.none")}
              explanation={isRoute ? t("kpi.stretches", { count: (result.above_ceiling ?? []).length }) : t("kpi.gridCells")}
            />
          </>
        ) : null}
        <KpiTile
          label={t("kpi.nearest")}
          value={nearest ? lengthParts(nearest.distance_km * 1000, units) : t("kpi.noneInData")}
          explanation={nearest ? `${nearest.name} (${nearest.ident})` : t("kpi.noAerodromes")}
        />
        <KpiTile label={t("kpi.zones")} value={formatNumber(result.zones.length)} />
        <KpiTile
          label={t("kpi.conflicts")}
          value={formatNumber(result.obstacles.filter((o) => o.conflict).length)}
          tone={result.obstacles.some((o) => o.conflict) ? "danger" : "ok"}
          toneLabel={t(result.obstacles.some((o) => o.conflict) ? "kpi.conflictsTone" : "kpi.none")}
        />
      </KpiGrid>

      <AirspaceHeights result={result} units={units} />
      <BandChips result={result} units={units} />

      <ModuleSection title={t("results.zonesTitle", { count: result.zones.length })}>
        <DataTable
          data={result.zones}
          columns={zoneColumns}
          getRowId={(z, i) => `${z.source}-${z.ident ?? z.name}-${i}`}
          caption={t("results.zonesCaption")}
          dense
          emptyState={<EmptyState compact title={t("results.noZones")} description={t("results.noZonesText")} />}
        />
      </ModuleSection>
      <InactiveZones result={result} />

      <ModuleSection title={t("results.obstaclesTitle", { count: result.obstacles.length })}>
        <DataTable
          data={result.obstacles}
          columns={obstacleColumns}
          getRowId={(o) => o.id}
          caption={t("results.obstaclesCaption")}
          onRowClick={(o) => focus(pointBounds(o.lon, o.lat, 300))}
          getRowLabel={(o) => t("results.zoomTo", { name: o.name ?? o.kind })}
          initialSort={{ columnId: "conflict", direction: "asc" }}
          dense
          emptyState={<EmptyState compact title={t("results.noObstacles")} description={t("results.noObstaclesText")} />}
        />
        {result.obstacles.some((o) => o.height_assumed) ? <p className="text-xs text-fg-muted">{t("results.assumedHeight")}</p> : null}
      </ModuleSection>

      {result.terrain ? (
        <div className="space-y-1">
          <p className="text-xs text-fg-muted">
            {t("results.terrain", {
              min: formatHeight(result.terrain.min_m, units),
              max: formatHeight(result.terrain.max_m, units),
              relief: formatHeight(result.terrain.relief_m, units),
              samples: formatNumber(result.terrain.samples),
              source: result.dem?.title ?? result.terrain.source,
            })}
          </p>
          {/* The caveat is already under the height profile when that section is shown. */}
          {terrainTrue || isRoute ? null : <DemCaveat dem={result.dem} />}
        </div>
      ) : null}

      {result.grid.length > 0 ? (
        <p className="text-xs text-fg-muted">
          {t(result.grid_truncated ? "results.gridTruncated" : "results.grid", {
            count: formatNumber(result.grid.length),
            resolution: result.grid_resolution ?? "",
          })}
        </p>
      ) : null}

      <IssueList issues={result.issues} />
      <DigitalSkyLink jurisdiction={jurisdiction} />
      <Disclaimer text={result.disclaimer} />
    </div>
  );
}

const LAYERS = [
  { id: "airspace:input", label: tr("airspace.layers.input"), resultLayer: "input" },
  { id: "airspace:zones", label: tr("airspace.layers.zones"), resultLayer: "zones" },
  { id: "airspace:grid", label: tr("airspace.layers.grid"), resultLayer: "grid" },
  { id: "airspace:heights", label: tr("airspace.layers.heights"), resultLayer: "heights" },
  { id: "airspace:takeoff", label: tr("airspace.layers.takeoff"), resultLayer: "takeoff" },
  { id: "airspace:obstacles", label: tr("airspace.layers.obstacles"), resultLayer: "obstacles" },
] as const;

/** The flyability grid as hexagon polygons ("grid", as in the GeoJSON export), for its table. */
function airspaceDerivedLayers(analysis: AnalysisInfo): Record<string, FeatureCollection> {
  const result = analysis.result as AirspaceResult | null;
  if (!result || result.grid.length === 0) return {};
  return {
    grid: derived(result.grid, "airspace:grid-table", () =>
      h3Collection(result.grid, (c) => ({
        status: c.status,
        zone: c.zone,
        ceiling_agl_m: c.ceiling_agl_m,
        terrain_m: c.terrain_m ?? null,
        obstacle_max_height_m: c.obstacle_max_height_m ?? null,
        agl_m: c.agl_m ?? null,
      })),
    ),
  };
}

interface ZoneProps {
  zone?: "green" | "yellow" | "red";
  name?: string;
  label?: string;
  ring?: string;
  basis?: "rule" | "verify_official_map";
  /** user and pack zones: false when out of the planned window */
  active?: boolean | null;
}

/** Properties of a stretch in the result's `heights` layer. */
interface StretchProps extends HeightSegment {
  kind: "below_min_agl" | "above_ceiling";
}

type AnyFc = FeatureCollection<Geometry | null, Record<string, unknown>>;

function buildAirspaceLayers(analysis: AnalysisInfo, ctx: ModuleLayerContext): ModuleLayerOutput {
  const result = analysis.result as AirspaceResult | null;
  if (!result) return { layers: [], legends: [] };
  const palette = mapPalette();
  const layers = [];
  const legends: LegendSpec[] = [];

  layers.push(
    geoJsonLayer({
      id: "airspace:input",
      data: resultLayer(result.layers, "input"),
      fillColor: [palette.accent[0], palette.accent[1], palette.accent[2], 25],
      lineColor: palette.accent,
      lineWidth: 2,
      pickable: false,
      updateTriggers: [ctx.theme],
    }),
  );

  const zones = resultLayer(result.layers, "zones");
  layers.push(
    ...hatchZoneLayer<ZoneProps>({
      id: "airspace:zones",
      // Zones out of the planned window are listed, not drawn.
      data: derived(zones, "airspace:active-zones", () => ({
        ...zones,
        features: zones.features.filter((f) => (f.properties as ZoneProps | null)?.active !== false),
      })) as unknown as FeatureCollection<Geometry | null, ZoneProps>,
      getZone: (p) => p.zone ?? null,
      hatch: ctx.hatch,
      updateTriggers: [ctx.theme, ctx.hatch],
    }),
  );
  legends.push(
    zoneLegend("airspace:zones", {
      layerId: "airspace:zones",
      note: tr(profileJurisdiction(result.zone_profile) === "IN" ? "airspace.legend.zonesNoteIn" : "airspace.legend.zonesNote"),
    }),
  );

  if (result.grid.length > 0) {
    layers.push(
      h3Layer<FlyabilityCell>({
        id: "airspace:grid",
        data: result.grid,
        getHexagon: (c) => c.h3,
        getFillColor: (c) => toneRgba(toneForFlyability(c.status), c.status === "free" ? 70 : 120),
        getLineColor: () => [palette.border[0], palette.border[1], palette.border[2], 160],
        opacity: 0.8,
        updateTriggers: [ctx.theme],
      }),
    );
    legends.push({
      id: "airspace:grid",
      title: tr("airspace.legend.flyability"),
      kind: "categorical",
      layerId: "airspace:grid",
      items: (["free", "limited", "permission", "restricted"] as const).map((s) => ({
        label: flyabilityLabel(s),
        color: `var(--${toneForFlyability(s) === "ok" ? "ok" : toneForFlyability(s) === "warn" ? "warn" : "danger"})`,
        shape: "hex" as const,
      })),
    });
  }

  // Stretches of a route below the minimum (amber, dashed) and above the ceiling (red, solid).
  const stretches = resultLayer(result.layers, "heights") as unknown as FeatureCollection<Geometry | null, StretchProps>;
  if (stretches.features.length > 0) {
    const belowFeatures = derived(stretches, "airspace:stretches-below", () => stretches.features.filter((f) => f.properties.kind === "below_min_agl"));
    const aboveFeatures = derived(stretches, "airspace:stretches-above", () => stretches.features.filter((f) => f.properties.kind === "above_ceiling"));
    layers.push(
      geoJsonLayer<StretchProps>({
        id: "airspace:heights",
        data: aboveFeatures,
        filled: false,
        lineColor: palette.danger,
        lineWidth: 6,
        updateTriggers: [ctx.theme],
      }),
      geoJsonLayer<StretchProps>({
        id: "airspace:heights/below",
        data: belowFeatures,
        filled: false,
        lineColor: palette.warn,
        lineWidth: 6,
        dashed: true,
        dashArray: [2, 1.5],
        updateTriggers: [ctx.theme],
      }),
    );
    legends.push({
      id: "airspace:heights",
      title: tr("airspace.legend.heights"),
      kind: "categorical",
      layerId: "airspace:heights",
      items: [
        ...(aboveFeatures.length > 0 ? [{ label: tr("airspace.legend.aboveCeiling"), color: "var(--danger)", shape: "line" as const }] : []),
        ...(belowFeatures.length > 0
          ? [
              {
                label: tr("airspace.legend.belowMin", { height: formatHeight(result.min_agl_m ?? DEFAULTS.minAgl, ctx.units) }),
                color: "var(--warn)",
                shape: "dashed-line" as const,
              },
            ]
          : []),
      ],
      note: tr("airspace.legend.heightsNote"),
    });
  }

  const takeoff = resultLayer(result.layers, "takeoff");
  if (takeoff.features.length > 0 && result.takeoff) {
    const t = result.takeoff;
    layers.push(
      geoJsonLayer({
        id: "airspace:takeoff",
        data: takeoff as AnyFc,
        fillColor: palette.accent,
        lineColor: palette.text,
        lineWidth: 2,
        pointRadius: 7,
        updateTriggers: [ctx.theme],
      }),
      textLabelLayer<TakeoffPoint>({
        id: "airspace:takeoff/label",
        data: derived(t, "airspace:takeoff-label", () => [t]),
        getPosition: (d) => [d.lon, d.lat],
        getText: () => tr("airspace.legend.takeoff"),
        pixelOffset: [0, -18],
        size: 11,
        updateTriggers: [ctx.theme],
      }),
    );
    legends.push({
      id: "airspace:takeoff",
      title: tr("airspace.legend.takeoff"),
      kind: "categorical",
      layerId: "airspace:takeoff",
      items: [{ label: tr("airspace.legend.takeoffSource", { source: TAKEOFF_SOURCE_LABEL[t.source] }), color: "var(--accent)", shape: "point" }],
    });
  }

  if (result.obstacles.length > 0) {
    const maxH = Math.max(...result.obstacles.map((o) => o.height_m), 1);
    layers.push(
      pointLayer<ObstacleHit>({
        id: "airspace:obstacles",
        data: result.obstacles,
        getPosition: (o) => [o.lon, o.lat],
        radius: (o) => 4 + 8 * (o.height_m / maxH),
        fillColor: (o) => (o.conflict ? palette.danger : palette.muted),
        lineColor: (o) => (o.conflict ? palette.text : palette.bg),
        lineWidth: (o) => (o.conflict ? 2 : 1),
        updateTriggers: [ctx.theme],
      }),
      textLabelLayer<ObstacleHit>({
        id: "airspace:obstacles/labels",
        data: derived(result.obstacles, "airspace:conflicts", () => result.obstacles.filter((o) => o.conflict)),
        getPosition: (o) => [o.lon, o.lat],
        getText: (o) =>
          tr(o.height_assumed ? "airspace.legend.obstacleLabelAssumed" : "airspace.legend.obstacleLabel", {
            name: o.name ?? o.kind,
            height: formatHeight(o.height_m, ctx.units),
          }),
        pixelOffset: [0, -16],
        size: 11,
        updateTriggers: [ctx.units, ctx.theme],
      }),
    );
    legends.push({
      id: "airspace:obstacles",
      title: tr("airspace.legend.obstacles"),
      kind: "categorical",
      layerId: "airspace:obstacles",
      items: [
        { label: tr("airspace.legend.conflict"), color: "var(--danger)", shape: "point" },
        { label: tr("airspace.legend.clear"), color: "var(--text-muted)", shape: "point" },
      ],
      note: tr(result.obstacles.some((o) => o.height_assumed) ? "airspace.legend.obstaclesNoteAssumed" : "airspace.legend.obstaclesNote"),
    });
  }

  return { layers, legends };
}

function describeAirspacePick(info: PickingInfo): string | null {
  const id = info.layer?.id ?? "";
  const obj = info.object as Record<string, unknown> | null;
  if (!obj) return null;
  const units = currentUnits();
  if (id.startsWith("airspace:obstacles")) {
    const o = obj as unknown as ObstacleHit;
    return tr(o.conflict ? "airspace.pick.obstacleConflict" : "airspace.pick.obstacle", { name: o.name ?? o.kind, height: obstacleHeightText(o, units) });
  }
  if (id.startsWith("airspace:grid")) {
    const c = obj as unknown as FlyabilityCell;
    const status = flyabilityLabel(c.status);
    const ceiling =
      c.ceiling_agl_m === null ? tr("airspace.pick.permissionRequired") : tr("airspace.pick.ceiling", { height: formatHeight(c.ceiling_agl_m, units) });
    return c.agl_m !== null && c.agl_m !== undefined
      ? tr("airspace.pick.cellAgl", { status, ceiling, agl: formatHeight(c.agl_m, units) })
      : tr("airspace.pick.cell", { status, ceiling });
  }
  if (id.startsWith("airspace:heights")) {
    const p = (obj.properties ?? {}) as Partial<StretchProps>;
    if (p.kind === undefined || p.length_m === undefined || p.peak_agl_m === undefined) return null;
    const values = { length: formatLength(p.length_m, units), height: formatHeight(p.peak_agl_m, units) };
    return tr(p.kind === "above_ceiling" ? "airspace.pick.aboveCeiling" : "airspace.pick.belowMin", values);
  }
  if (id.startsWith("airspace:takeoff")) {
    const p = ((obj.properties ?? obj) as Partial<TakeoffPoint>) ?? {};
    return p.elevation_m === null || p.elevation_m === undefined
      ? tr("airspace.pick.takeoffUnknown")
      : tr("airspace.pick.takeoff", { height: formatHeight(p.elevation_m, units) });
  }
  if (id.startsWith("airspace:zones")) {
    const p = (obj.properties ?? {}) as ZoneProps;
    const kind = p.basis === "verify_official_map" ? tr("airspace.verifyOnDigitalSky") : p.zone ? ZONE_LABEL[p.zone] : null;
    return [p.name, p.label ?? p.ring, kind].filter(Boolean).join(" · ");
  }
  return null;
}

export const definition: ModuleDefinition = withBatch(
  {
    ...MODULE_META.airspace,
    Panel: AirspacePanel,
    Results: AirspaceResults,
    layers: LAYERS,
    buildLayers: buildAirspaceLayers,
    describePick: describeAirspacePick,
    derivedLayers: airspaceDerivedLayers,
  },
  <PanelRulesLink />,
);

/** Under batch results: the open panel's rules say which authority to point to. */
function PanelRulesLink() {
  const profile = usePlan((s) => s.zoneProfile);
  const meta = useMeta().data;
  return <DigitalSkyLink jurisdiction={profileJurisdiction(profile, meta)} />;
}

export default definition;
