import { PageShell } from "@/components/page-shell";

/**
 * Immediate navigation feedback when switching to History (ADR-009: no inline
 * styles; matches `/history`'s 412 px shell so the layout doesn't jump).
 */
export default function HistoryLoading() {
  return (
    <PageShell activeTab="history">
      <div aria-busy="true" className="flex flex-col gap-6">
        <p role="status" className="text-sm text-neutral-600 dark:text-neutral-400">
          Loading…
        </p>
        <div
          aria-hidden="true"
          className="flex flex-col gap-3 rounded-xl border border-neutral-300 p-3 dark:border-neutral-700"
        >
          <div className="h-6 w-28 rounded bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
          <div className="h-28 w-full rounded-lg bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
        </div>
        <div
          aria-hidden="true"
          className="flex flex-col gap-3 rounded-xl border border-neutral-300 p-3 dark:border-neutral-700"
        >
          <div className="h-6 w-32 rounded bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
          <div className="h-44 w-full rounded-lg bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
        </div>
        <div
          aria-hidden="true"
          className="flex flex-col gap-3 rounded-xl border border-neutral-300 p-3 dark:border-neutral-700"
        >
          <div className="h-6 w-24 rounded bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
          <div className="h-11 w-full rounded-lg bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
          <div className="h-12 w-full rounded-lg bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
        </div>
      </div>
    </PageShell>
  );
}
