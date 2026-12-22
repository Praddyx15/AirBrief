import type { Metadata } from "next";
import { SiteFooter } from "@/components/layout/site-footer";
import { SiteHeader } from "@/components/layout/site-header";
import { tr } from "@/lib/messages";
import { SettingsView } from "./settings-view";

export const metadata: Metadata = {
  title: tr("pages.settings.title"),
  description: tr("pages.settings.description"),
};

export default function SettingsPage() {
  return (
    <>
      <SiteHeader />
      <main id="main" tabIndex={-1} className="container max-w-3xl space-y-6 py-8 outline-none md:py-10">
        <div className="space-y-1">
          <h1 className="text-balance text-2xl font-semibold tracking-tight">{tr("pages.settings.heading")}</h1>
          <p className="text-sm text-fg-muted">{tr("pages.settings.lead")}</p>
        </div>
        <SettingsView />
      </main>
      <SiteFooter />
    </>
  );
}
