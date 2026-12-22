import { Suspense } from "react";
import type { Metadata } from "next";
import { SiteHeader } from "@/components/layout/site-header";
import { SkeletonText } from "@/components/ui/skeleton";
import { tr } from "@/lib/messages";
import { ReportView } from "./report-view";

export const metadata: Metadata = {
  title: tr("pages.report.title"),
  description: tr("pages.report.description"),
};

function ReportFallback() {
  return (
    <div aria-busy="true" className="space-y-6">
      <span className="sr-only" role="status">
        {tr("pages.report.loading")}
      </span>
      <SkeletonText lines={2} className="max-w-md" />
      <SkeletonText lines={6} />
    </div>
  );
}

export default function ReportPage() {
  return (
    <>
      <SiteHeader />
      <main id="main" tabIndex={-1} className="container max-w-5xl py-6 outline-none md:py-8 print:max-w-none print:p-0">
        <Suspense fallback={<ReportFallback />}>
          <ReportView />
        </Suspense>
      </main>
    </>
  );
}
