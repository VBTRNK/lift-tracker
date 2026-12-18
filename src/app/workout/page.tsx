import type { Metadata } from "next";
import { DataUnavailable, NotOwner } from "@/components/access-gate";
import { Logger } from "@/components/logger/logger";
import { customExercises } from "@/domain/exercises";
import { loggableExerciseIds, summarize } from "@/domain/summaries";
import { getAccess } from "@/lib/access";
import { loadHistory } from "@/lib/history";

export const metadata: Metadata = { title: "Workout · Lift Tracker" };

/**
 * The logger. The draft is on the device; the server sends only each
 * loggable exercise's Previous and records, computed from the whole history,
 * and the custom exercises found in it (ADR-014).
 */
export default async function WorkoutPage() {
  const access = await getAccess();
  if (access.state !== "owner") return <NotOwner access={access} />;

  const history = await loadHistory(access.supabase);
  if (!history.ok) return <DataUnavailable />;

  const customs = customExercises(history.workouts);
  const ids = [...loggableExerciseIds(), ...customs.map((entry) => entry.id)];
  return <Logger userId={access.userId} summaries={summarize(history.workouts, ids)} customs={customs} />;
}
