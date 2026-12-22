import type { Metadata } from "next";
import { Suspense } from "react";
import { WorkspaceClient } from "@/components/workspace/workspace-client";
import { WorkspaceSkeleton } from "@/components/workspace/workspace-skeleton";
import { tr } from "@/lib/messages";

export const metadata: Metadata = {
  title: tr("pages.workspaceView.title"),
  description: tr("pages.workspaceView.description"),
};

/**
 * `/w/view?d=&f=&m=&a=&t=`. The workspace is client-only (`WorkspaceClient`, next/dynamic with
 * `ssr: false`) and reads the query string (`useSearchParams`), so it also sits inside
 * <Suspense> (required for the static export). `<main id="main">` is rendered by the workspace.
 */
export default function WorkspacePage() {
  return (
    <Suspense fallback={<WorkspaceSkeleton />}>
      <WorkspaceClient />
    </Suspense>
  );
}
