import type { Metadata } from "next";
import Link from "next/link";
import { MapPinOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { SiteFooter } from "@/components/layout/site-footer";
import { SiteHeader } from "@/components/layout/site-header";
import { tr } from "@/lib/messages";

export const metadata: Metadata = {
  title: tr("pages.notFound.title"),
  robots: { index: false, follow: true },
};

export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main id="main" tabIndex={-1} className="container flex min-h-[60dvh] items-center justify-center py-12 outline-none">
        <EmptyState
          icon={<MapPinOff />}
          headingLevel="h1"
          title={tr("pages.notFound.title")}
          description={tr("pages.notFound.description")}
          action={
            <>
              <Button asChild>
                <Link href="/w">{tr("pages.goToWorkspace")}</Link>
              </Button>
              <Button variant="ghost" asChild>
                <Link href="/">{tr("pages.notFound.home")}</Link>
              </Button>
            </>
          }
        />
      </main>
      <SiteFooter />
    </>
  );
}
