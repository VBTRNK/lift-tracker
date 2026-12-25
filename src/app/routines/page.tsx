import type { Metadata } from "next";
import { DataUnavailable, NotOwner } from "@/components/access-gate";
import { NavLink } from "@/components/nav-link";
import { PageShell } from "@/components/page-shell";
import { RoutineEditor } from "@/components/routine-editor";
import { buttonSecondary } from "@/components/styles";
import { customExercises, mergeCustomExercises } from "@/domain/exercises";
import { templateCustomExercises } from "@/domain/routines";
import { readAsOwner } from "@/lib/access";
import { loadWorkoutSummaries } from "@/lib/history";
import { loadRoutines } from "@/lib/routines";

export const metadata: Metadata = { title: "Routines · Lift Tracker" };

/**
 * Routine template editor (#33, W4-8, ADR-012): live-only, owner-only.
 * Loads stored routines alongside workout summaries so the exercise picker
 * includes finished custom exercises and template custom exercises (N1).
 */
export default async function RoutinesPage() {
  const read = await readAsOwner(async (supabase) => {
    const [routines, summaries] = await Promise.all([
      loadRoutines(supabase),
      loadWorkoutSummaries(supabase),
    ]);
    return { routines, summaries };
  });
  if (read.state !== "owner") return <NotOwner access={read} />;

  const { routines, summaries } = read.data;
  if (routines.status === "unsupported") {
    return (
      <PageShell sessionId={read.sessionId} activeTab="home">
        <div className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">Routines</h2>
          <p>Routine editing isn&apos;t available right now.</p>
          <NavLink href="/" className={`${buttonSecondary} self-start`} pendingLabel="Opening Home…">
            Back to Home
          </NavLink>
        </div>
      </PageShell>
    );
  }
  if (routines.status === "error" || !summaries.ok) {
    return <DataUnavailable sessionId={read.sessionId} />;
  }

  const validRoutines = routines.items.flatMap((item) => (item.status === "ok" ? [item.routine] : []));
  const customs = mergeCustomExercises(customExercises(summaries.rows), templateCustomExercises(validRoutines));

  return (
    <PageShell sessionId={read.sessionId} activeTab="home">
      <RoutineEditor userId={read.userId} initialItems={routines.items} customs={customs} />
    </PageShell>
  );
}
