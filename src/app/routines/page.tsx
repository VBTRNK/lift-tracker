import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DataUnavailable, NotOwner } from "@/components/access-gate";
import { NavLink } from "@/components/nav-link";
import { PageShell } from "@/components/page-shell";
import { RoutineEditor } from "@/components/routine-editor";
import { buttonSecondary } from "@/components/styles";
import { customExercises, mergeCustomExercises } from "@/domain/exercises";
import { templateCustomExercises } from "@/domain/routines";
import { MAX_ROUTINE_TEMPLATES } from "@/domain/validate-routine";
import { readAsOwner } from "@/lib/access";
import { loadWorkoutSummaries } from "@/lib/history";
import { loadRoutines } from "@/lib/routines";

export const metadata: Metadata = { title: "Routine · Lift Tracker" };

/**
 * Routine template editor (#33, #85 S5b, ADR-012, ADR-014): live-only,
 * owner-only. `/routines?key=A` edits one readable routine, `/routines?key=new`
 * creates a new routine (below the 20-routine limit); `/routines` alone or any
 * unknown/unreadable key redirects to `/settings`.
 */
export default async function RoutinesPage({
  searchParams,
}: {
  searchParams: Promise<{ key?: string | string[] }>;
}) {
  const [read, params] = await Promise.all([
    readAsOwner(async (supabase) => {
      const [routines, summaries] = await Promise.all([
        loadRoutines(supabase),
        loadWorkoutSummaries(supabase),
      ]);
      return { routines, summaries };
    }),
    searchParams,
  ]);
  if (read.state !== "owner") return <NotOwner access={read} />;

  const { routines, summaries } = read.data;
  if (routines.status === "unsupported") {
    return (
      <PageShell
        sessionId={read.sessionId}
        activeTab="home"
        title="Routine"
        sub
        back={{ href: "/settings", pending: "Opening Settings…" }}
      >
        <div className="flex flex-col gap-3">
          <p>Routine editing isn&apos;t available right now.</p>
          <NavLink href="/settings" className={`${buttonSecondary} self-start`} pendingLabel="Opening Settings…">
            Back to Settings
          </NavLink>
        </div>
      </PageShell>
    );
  }
  if (routines.status === "error" || !summaries.ok) {
    return <DataUnavailable sessionId={read.sessionId} />;
  }

  const key = typeof params.key === "string" ? params.key : "";
  const isNew = key === "new";
  if (isNew) {
    if (routines.items.length >= MAX_ROUTINE_TEMPLATES) redirect("/settings");
  } else {
    const matched = routines.items.find((item) => item.status === "ok" && item.routine.key === key);
    if (!matched) redirect("/settings");
  }

  const validRoutines = routines.items.flatMap((item) => (item.status === "ok" ? [item.routine] : []));
  const customs = mergeCustomExercises(customExercises(summaries.rows), templateCustomExercises(validRoutines));

  return (
    <PageShell sessionId={read.sessionId} activeTab="home" title="Routine" sub hideHeader>
      <RoutineEditor
        mode={isNew ? "new" : "edit"}
        routineKey={isNew ? undefined : key}
        userId={read.userId}
        initialItems={routines.items}
        customs={customs}
      />
    </PageShell>
  );
}
