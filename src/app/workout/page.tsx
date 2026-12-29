import type { Metadata } from "next";
import { DataUnavailable, NotOwner } from "@/components/access-gate";
import { Logger } from "@/components/logger/logger";
import { SessionGate } from "@/components/session-gate";
import { WorkoutReturn } from "@/components/workout-notification";
import { readAsOwner } from "@/lib/access";
import { loadWorkoutSummaries } from "@/lib/history";
import { loggerData } from "@/lib/offline-data";
import { loadRoutinesBestEffort } from "@/lib/routines";

export const metadata: Metadata = { title: "Workout · Lift Tracker" };

/**
 * The logger. The draft is on the device; the server sends only each
 * loggable exercise's Previous and records, computed from the whole history,
 * and the custom exercises found in finished workouts and stored templates
 * (ADR-014, #33). Template read failures are isolated and never block logging.
 */
export default async function WorkoutPage() {
  const read = await readAsOwner(async (supabase) => {
    const [summaries, routines] = await Promise.all([
      loadWorkoutSummaries(supabase),
      loadRoutinesBestEffort(supabase),
    ]);
    return { summaries, routines };
  });
  if (read.state !== "owner") return <NotOwner access={read} />;
  if (!read.data.summaries.ok) return <DataUnavailable sessionId={read.sessionId} />;

  return (
    <SessionGate sessionId={read.sessionId} frame="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 pt-4 pb-16">
      <WorkoutReturn here />
      <Logger userId={read.userId} {...loggerData(read.data.summaries.rows, read.data.routines)} />
    </SessionGate>
  );
}
