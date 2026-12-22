"use client";

/**
 * Airspace results: the "not assessed" caution banner (no data pack covered the area, so
 * aerodrome zones were not checked and the result is never an all-clear), the red-zones notice
 * and the permanent "Verify on Digital Sky" link to the official DGCA airspace map. Under another
 * country's rules (`jurisdiction` other than "IN") the same places point to that country's
 * authority instead: for the US, the FAA UAS Facility Maps and B4UFLY.
 */

import * as React from "react";
import { ExternalLink } from "lucide-react";
import { useTranslations } from "next-intl";
import { useUnits } from "@/lib/store";
import { localizeUnits } from "@/lib/format";
import type { AirspaceResult, Jurisdiction } from "@/lib/types";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

/** DGCA Digital Sky: the authoritative Indian drone airspace map and permission portal. */
export const DIGITAL_SKY_URL = "https://digitalsky.dgca.gov.in";
/** The FAA UAS Facility Maps and B4UFLY, for runs under US rules (Part 107). */
export const FAA_FACILITY_MAPS_URL = "https://www.faa.gov/uas/commercial_operators/uas_facility_maps";
export const B4UFLY_URL = "https://www.faa.gov/uas/getting_started/b4ufly";

function FaaLink({ href, children }: { href: string; children: React.ReactNode }) {
  const t = useTranslations("airspace");
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 font-medium text-accent-text underline underline-offset-4"
    >
      {children}
      <ExternalLink aria-hidden className="size-3.5" />
      <span className="sr-only">{t("opensInNewTab")}</span>
    </a>
  );
}

export function DigitalSkyLink({ jurisdiction = "IN" }: { jurisdiction?: Jurisdiction | null }) {
  const t = useTranslations("airspace");
  if (jurisdiction === "US") {
    return (
      <p className="text-xs text-fg-muted">
        {t.rich("digitalSky.us", {
          maps: (chunks) => <FaaLink href={FAA_FACILITY_MAPS_URL}>{chunks}</FaaLink>,
          b4ufly: (chunks) => <FaaLink href={B4UFLY_URL}>{chunks}</FaaLink>,
        })}
      </p>
    );
  }
  if (jurisdiction !== "IN") {
    return <p className="text-xs text-fg-muted">{t("digitalSky.other")}</p>;
  }
  return (
    <p className="text-xs text-fg-muted">
      {t.rich("digitalSky.in", {
        link: (chunks) => (
          <a
            href={DIGITAL_SKY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-medium text-accent-text underline-offset-4 hover:underline"
          >
            {chunks}
            <ExternalLink aria-hidden className="size-3.5" />
            <span className="sr-only">{t("opensInNewTab")}</span>
          </a>
        ),
      })}
    </p>
  );
}

/**
 * Always shown with the airspace check, in the form and the results: red zones are not open
 * data, so a "free" area here is never proof that no red zone exists.
 */
export function RedZonesBanner({ jurisdiction = "IN" }: { jurisdiction?: Jurisdiction | null }) {
  const t = useTranslations("airspace");
  if (jurisdiction === "US") {
    return (
      <Alert variant="warn" role="note" aria-label={t("redZones.zonesLabel")}>
        <AlertTitle>{t("redZones.usTitle")}</AlertTitle>
        <AlertDescription>
          {t.rich("redZones.us", { b4ufly: (chunks) => <FaaLink href={B4UFLY_URL}>{chunks}</FaaLink> })}
        </AlertDescription>
      </Alert>
    );
  }
  if (jurisdiction !== "IN") {
    return (
      <Alert variant="warn" role="note" aria-label={t("redZones.zonesLabel")}>
        <AlertTitle>{t("redZones.otherTitle")}</AlertTitle>
        <AlertDescription>{t("redZones.other")}</AlertDescription>
      </Alert>
    );
  }
  return (
    <Alert variant="warn" role="note" aria-label={t("redZones.label")}>
      <AlertTitle>{t("redZones.title")}</AlertTitle>
      <AlertDescription>
        {t.rich("redZones.text", {
          link: (chunks) => (
            <a
              href={DIGITAL_SKY_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-accent-text underline underline-offset-4"
            >
              {chunks}
              <ExternalLink aria-hidden className="size-3.5" />
              <span className="sr-only">{t("opensInNewTab")}</span>
            </a>
          ),
        })}
      </AlertDescription>
    </Alert>
  );
}

/** Shown when `assessment_complete` is false (absent in older results: treated as complete). */
export function NotAssessedBanner({ result, jurisdiction = "IN" }: { result: AirspaceResult; jurisdiction?: Jurisdiction | null }) {
  const t = useTranslations("airspace");
  const units = useUnits();
  if (result.assessment_complete !== false) return null;
  const message = result.issues.find((i) => i.code === "not_assessed")?.message;
  const reason = (fallback: string) => (message ? localizeUnits(message, units) : fallback);
  if (jurisdiction === "US") {
    return (
      <Alert variant="warn" role="status">
        <AlertTitle>{t("notAssessed.title")}</AlertTitle>
        <AlertDescription>
          {t.rich("notAssessed.us", {
            reason: reason(t("notAssessed.noPack")),
            maps: (chunks) => <FaaLink href={FAA_FACILITY_MAPS_URL}>{chunks}</FaaLink>,
          })}
        </AlertDescription>
      </Alert>
    );
  }
  if (jurisdiction !== "IN") {
    return (
      <Alert variant="warn" role="status">
        <AlertTitle>{t("notAssessed.title")}</AlertTitle>
        <AlertDescription>{t("notAssessed.other", { reason: reason(t("notAssessed.noPack")) })}</AlertDescription>
      </Alert>
    );
  }
  return (
    <Alert variant="warn" role="status">
      <AlertTitle>{t("notAssessed.title")}</AlertTitle>
      <AlertDescription>
        {t.rich("notAssessed.in", {
          reason: reason(t("notAssessed.noPackAerodromes")),
          link: (chunks) => (
            <a
              href={DIGITAL_SKY_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-accent-text underline underline-offset-4"
            >
              {chunks}
              <ExternalLink aria-hidden className="size-3.5" />
              <span className="sr-only">{t("opensInNewTab")}</span>
            </a>
          ),
        })}
      </AlertDescription>
    </Alert>
  );
}
