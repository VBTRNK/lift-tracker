import { PageShell } from "@/components/page-shell";

/**
 * Immediate navigation feedback when opening `/history/report` (#50, W4-18,
 * ADR-009: no inline styles; matches the 412 px History shell).
 */
export default function MonthlyReportLoading() {
  return (
    <PageShell activeTab="history">
      <div aria-busy="true" className="flex flex-col gap-4">
        <p role="status" className="text-sm text-neutral-600 dark:text-neutral-400">
          Loading…
        </p>
        <div
          aria-hidden="true"
          className="h-11 w-full rounded-lg bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800"
        />
        <div
          aria-hidden="true"
          className="flex flex-col gap-3 rounded-xl border border-neutral-300 p-3 dark:border-neutral-700"
        >
          <div className="h-5 w-24 rounded bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
          <div className="grid grid-cols-2 gap-2">
            <div className="h-14 rounded-lg bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
            <div className="h-14 rounded-lg bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
            <div className="h-14 rounded-lg bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
            <div className="h-14 rounded-lg bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
          </div>
        </div>
        <div
          aria-hidden="true"
          className="flex flex-col gap-3 rounded-xl border border-neutral-300 p-3 dark:border-neutral-700"
        >
          <div className="h-5 w-32 rounded bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
          <div className="h-12 w-full rounded-lg bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
          <div className="h-12 w-full rounded-lg bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
        </div>
      </div>
    </PageShell>
  );
}
