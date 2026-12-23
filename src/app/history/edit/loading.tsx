import { PageShell } from "@/components/page-shell";

/** Immediate navigation feedback when opening the edit screen (ADR-009: no inline styles). */
export default function EditLoading() {
  return (
    <PageShell activeTab="history">
      <div aria-busy="true" className="flex flex-col gap-4">
        <p role="status" className="text-sm text-neutral-600 dark:text-neutral-400">
          Opening workout…
        </p>
        <div aria-hidden="true" className="h-11 w-full rounded-lg bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
        <div aria-hidden="true" className="h-44 w-full rounded-xl bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
      </div>
    </PageShell>
  );
}
