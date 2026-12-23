import { OpenOffline } from "@/components/offline-mode";
import { PageShell } from "@/components/page-shell";

/**
 * Immediate navigation feedback when switching to Home (ADR-009: no inline
 * styles; matches Home's 412 px shell so the layout doesn't jump).
 */
export default function Loading() {
  return (
    <PageShell activeTab="home">
      <div aria-busy="true" className="flex flex-col gap-4">
        <p role="status" className="text-sm text-neutral-600 dark:text-neutral-400">
          Loading…
        </p>
        <OpenOffline to="/" />
        <div
          aria-hidden="true"
          className="flex flex-col gap-3 rounded-xl border border-neutral-300 p-3 dark:border-neutral-700"
        >
          <div className="h-6 w-36 rounded bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
          <div className="h-12 w-full rounded-lg bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
        </div>
        <div
          aria-hidden="true"
          className="flex flex-col gap-3 rounded-xl border border-neutral-300 p-3 dark:border-neutral-700"
        >
          <div className="h-6 w-28 rounded bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
          <div className="h-11 w-full rounded-lg bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
        </div>
      </div>
    </PageShell>
  );
}
