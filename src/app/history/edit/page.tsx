import type { Metadata } from "next";
import { DataUnavailable, NotOwner } from "@/components/access-gate";
import { EditWorkout } from "@/components/edit-workout";
import { NavLink } from "@/components/nav-link";
import { PageShell } from "@/components/page-shell";
import { buttonSecondary } from "@/components/styles";
import { localDate } from "@/domain/attendance";
import { customExercises, mergeCustomExercises } from "@/domain/exercises";
import { templateCustomExercises } from "@/domain/routines";
import { readAsOwner } from "@/lib/access";
import { loadEditable } from "@/lib/edit";
import { loadWorkoutSummaries } from "@/lib/history";
import { historyHref } from "@/lib/history-navigation";
import { loadRoutinesBestEffort } from "@/lib/routines";

export const metadata: Metadata = { title: "Edit workout · Lift Tracker" };

/** Edits one finished workout (#34, #85 S5c, ADR-008). The picker needs the custom exercises of the whole history. */
export default async function EditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { workout: id } = await searchParams;
  const read = await readAsOwner(async (supabase) => {
    const [target, summaries, routines] = await Promise.all([
      loadEditable(supabase, typeof id === "string" ? id : ""),
      loadWorkoutSummaries(supabase),
      loadRoutinesBestEffort(supabase),
    ]);
    return { target, summaries, routines };
  });
  if (read.state !== "owner") return <NotOwner access={read} />;

  const { target, summaries, routines } = read.data;
  if (target.status === "error" || !summaries.ok) return <DataUnavailable sessionId={read.sessionId} />;

  if (target.status === "found" && target.workout.source !== "strong_import") {
    return (
      <PageShell sessionId={read.sessionId} activeTab="history" title="Edit workout" sub hideHeader>
        <EditWorkout
          userId={read.userId}
          workout={target.workout}
          revision={target.revision}
          today={localDate(new Date())}
          customs={mergeCustomExercises(customExercises(summaries.rows), templateCustomExercises(routines))}
        />
      </PageShell>
    );
  }

  return (
    <PageShell
      sessionId={read.sessionId}
      activeTab="history"
      title="Edit workout"
      sub
      back={{ href: historyHref(), pending: "Opening History…" }}
    >
      <div className="flex flex-col gap-3">
        <p>
          {target.status === "missing"
            ? "That workout wasn't found."
            : target.status === "found"
              ? "Imported workouts can't be edited."
              : "Editing isn't available right now."}
        </p>
        <NavLink href={historyHref()} className={`${buttonSecondary} self-start`} pendingLabel="Opening History…">
          Back to History
        </NavLink>
      </div>
    </PageShell>
  );
}
