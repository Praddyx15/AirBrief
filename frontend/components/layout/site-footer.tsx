import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { tr } from "@/lib/messages";
import { cn } from "@/lib/utils";
import layout from "@/messages/en/layout.json";
import { REPO_URL, RUNBOOK_URL } from "./demo-banner";
import { Wordmark } from "./wordmark";

export const DISCLAIMER = tr("layout.disclaimer");

export const DATA_ATTRIBUTIONS: readonly { label: string; text: string; href: string }[] = [
  { ...layout.attributions.basemap, href: "https://openfreemap.org/" },
  { ...layout.attributions.osm, href: "https://www.openstreetmap.org/copyright" },
  {
    ...layout.attributions.terrain,
    href: "https://spacedata.copernicus.eu/collections/copernicus-digital-elevation-model",
  },
  { ...layout.attributions.population, href: "https://www.worldpop.org/" },
  { ...layout.attributions.magnetic, href: "https://www.ncei.noaa.gov/products/world-magnetic-model" },
  { ...layout.attributions.aerodromes, href: "https://ourairports.com/data/" },
];

const LICENCES_URL = `${REPO_URL}/blob/main/DATA_LICENSES.md`;
const LICENSE_URL = `${REPO_URL}/blob/main/LICENSE`;

export function SiteFooter({ className }: { className?: string }) {
  return (
    <footer className={cn("border-t border-border bg-surface text-sm", className)}>
      <div className="container grid gap-8 py-10 md:grid-cols-[1.2fr_2fr_1fr]">
        <div className="space-y-3">
          <Wordmark />
          <p className="max-w-xs text-fg-muted">{tr("layout.footer.tagline")}</p>
          <p className="flex max-w-xs items-start gap-2 text-fg">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
            <span>{DISCLAIMER}.</span>
          </p>
        </div>

        <div>
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-fg-muted">
            {tr("layout.footer.attributions")}
          </h2>
          <ul className="space-y-1.5">
            {DATA_ATTRIBUTIONS.map((a) => (
              <li key={a.label} className="text-fg-muted">
                <span className="font-medium text-fg">{a.label}: </span>
                <a
                  href={a.href}
                  target="_blank"
                  rel="noreferrer"
                  className="underline underline-offset-4 hover:text-fg"
                >
                  {a.text}
                </a>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-fg-muted">{tr("layout.footer.dataNote")}</p>
        </div>

        <div>
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-fg-muted">{tr("layout.footer.project")}</h2>
          <ul className="space-y-1.5">
            <li>
              <a href={REPO_URL} target="_blank" rel="noreferrer" className="text-accent-text underline-offset-4 hover:underline">
                {tr("layout.footer.source")}
              </a>
            </li>
            <li>
              <a href={RUNBOOK_URL} target="_blank" rel="noreferrer" className="text-accent-text underline-offset-4 hover:underline">
                {tr("layout.runbook")}
              </a>
            </li>
            <li>
              <a href={LICENCES_URL} target="_blank" rel="noreferrer" className="text-accent-text underline-offset-4 hover:underline">
                {tr("layout.footer.dataLicences")}
              </a>
            </li>
            <li>
              <a href={LICENSE_URL} target="_blank" rel="noreferrer" className="text-accent-text underline-offset-4 hover:underline">
                {tr("layout.footer.mitLicence")}
              </a>
            </li>
            <li>
              <Link href="/settings" className="text-accent-text underline-offset-4 hover:underline">
                {tr("layout.settings")}
              </Link>
            </li>
          </ul>
        </div>
      </div>
      <div className="border-t border-border">
        <p className="container py-4 text-xs text-fg-muted">{tr("layout.footer.legal")}</p>
      </div>
    </footer>
  );
}
