import type { ReactNode } from "react";
import { OpenOffline } from "@/components/offline-mode";
import type { PrimaryTab } from "@/components/page-frame";
import { PageShell } from "@/components/page-shell";

/** Grey bars where a page's lines will stand. */
export function LoadingLines({ rows }: { rows: number }) {
  return (
    <div aria-hidden="true" className="flex flex-col border-t-3 border-ink motion-safe:animate-pulse">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="grid h-[54px] grid-cols-[4rem_minmax(0,1fr)] items-center gap-4 border-b border-line">
          <div className="h-5 bg-fill" />
          <div className={`h-5 bg-fill ${i % 2 === 0 ? "w-3/4" : "w-1/2"}`} />
        </div>
      ))}
    </div>
  );
}

/** Immediate feedback while a page loads, in the page's own frame (ADR-009: no inline styles). */
export function PageLoading({
  title,
  today,
  activeTab,
  sub = false,
  back,
  backNode,
  status = "Loading…",
  openOffline = false,
}: {
  title?: string;
  today?: null;
  activeTab: PrimaryTab;
  sub?: boolean;
  back?: { href: string; pending: string };
  backNode?: ReactNode;
  status?: string;
  /** Home also opens from the phone's copy. */
  openOffline?: boolean;
}) {
  return (
    <PageShell title={title} today={today} activeTab={activeTab} sub={sub} back={back} backNode={backNode}>
      <div aria-busy="true" className="flex flex-col gap-4">
        <p role="status" className="text-meta text-muted">
          {status}
        </p>
        {openOffline ? <OpenOffline to="/" /> : null}
        <LoadingLines rows={6} />
      </div>
    </PageShell>
  );
}
