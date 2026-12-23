import type { Metadata } from "next";
import { DataUnavailable, NotOwner } from "@/components/access-gate";
import { Logger } from "@/components/logger/logger";
import { SessionGate } from "@/components/session-gate";
import { customExercises } from "@/domain/exercises";
import { loggableExerciseIds, summarize } from "@/domain/summaries";
import { readAsOwner } from "@/lib/access";
import { loadWorkoutSummaries } from "@/lib/history";

export const metadata: Metadata = { title: "Workout · Lift Tracker" };

/**
 * The logger. The draft is on the device; the server sends only each
 * loggable exercise's Previous and records, computed from the whole history,
 * and the custom exercises found in it (ADR-014).
 */
export default async function WorkoutPage() {
  const read = await readAsOwner((supabase) => loadWorkoutSummaries(supabase));
  if (read.state !== "owner") return <NotOwner access={read} />;
  if (!read.data.ok) return <DataUnavailable sessionId={read.sessionId} />;

  const customs = customExercises(read.data.rows);
  const ids = [...loggableExerciseIds(), ...customs.map((entry) => entry.id)];
  return (
    <SessionGate sessionId={read.sessionId} frame="mx-auto flex w-full max-w-xl flex-col gap-4 px-3 pt-4 pb-16">
      <Logger userId={read.userId} summaries={summarize(read.data.rows, ids)} customs={customs} />
    </SessionGate>
  );
}
