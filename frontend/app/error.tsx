"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";

/** Route-level error boundary: what happened, how to fix it, and Retry (PLAN §7). */
export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useTranslations("pages");
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main id="main" tabIndex={-1} className="container flex min-h-[60dvh] items-center justify-center py-12 outline-none">
      <div className="w-full max-w-xl space-y-4">
        <h1 className="text-xl font-semibold tracking-tight">{t("error.title")}</h1>
        <ErrorState
          error={error}
          fix={t("error.fix")}
          onRetry={reset}
          actions={
            <Button size="sm" variant="ghost" asChild>
              <Link href="/w">{t("goToWorkspace")}</Link>
            </Button>
          }
        />
        {error.digest ? (
          <p className="num text-xs text-fg-muted">{t("error.reference", { digest: error.digest })}</p>
        ) : null}
      </div>
    </main>
  );
}
