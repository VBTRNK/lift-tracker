import { NavLink } from "@/components/nav-link";
import { OpenOffline } from "@/components/offline-mode";
import { buttonQuiet } from "@/components/styles";

/**
 * Immediate navigation feedback when opening the active workout (ADR-009:
 * no inline styles; matches Logger's 412 px frame).
 */
export default function WorkoutLoading() {
  return (
    <main
      aria-busy="true"
      className="mx-auto flex w-full max-w-xl flex-col gap-4 px-2 pt-2 pb-48"
    >
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <NavLink href="/" className={buttonQuiet} pendingLabel="Opening Home…">
          ← Home
        </NavLink>
        <p role="status" className="text-sm font-medium text-neutral-600 dark:text-neutral-400">
          Opening workout…
        </p>
      </header>
      <OpenOffline to="/workout" />
      <div
        aria-hidden="true"
        className="flex flex-col gap-3 rounded-xl border border-neutral-300 p-3 dark:border-neutral-700"
      >
        <div className="h-6 w-44 max-w-full rounded bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
        <div className="h-11 w-full rounded-md bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
        <div className="h-11 w-full rounded-md bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
      </div>
      <div
        aria-hidden="true"
        className="flex flex-col gap-3 rounded-xl border border-neutral-300 p-3 dark:border-neutral-700"
      >
        <div className="h-6 w-40 max-w-full rounded bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
        <div className="h-11 w-full rounded-md bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
        <div className="h-11 w-full rounded-md bg-neutral-200 motion-safe:animate-pulse dark:bg-neutral-800" />
      </div>
    </main>
  );
}
