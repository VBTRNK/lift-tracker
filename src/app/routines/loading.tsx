import { PageShell } from "@/components/page-shell";

/** Immediate navigation feedback when opening `/routines` (ADR-009: no inline styles). */
export default function RoutinesLoading() {
  return (
    <PageShell activeTab="home">
      <div aria-busy="true" className="flex flex-col gap-4">
        <p role="status" className="text-sm text-neutral-600 dark:text-neutral-400">
          Opening routines…
        </p>
        <div aria-hidden="true" className="h-16 w-full rounded-xl bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
        <div aria-hidden="true" className="h-16 w-full rounded-xl bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
      </div>
    </PageShell>
  );
}
