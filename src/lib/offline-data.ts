// Builds what Home and the logger show from the finished workouts, on the
// server: for the live pages, and for the copy the phone keeps (ADR-013).

import { presetPlan } from "../domain/draft.ts";
import { customExercises } from "../domain/exercises.ts";
import { nextPreset } from "../domain/rotation.ts";
import { ROUTINES } from "../domain/routines.ts";
import { loggableExerciseIds, summarize } from "../domain/summaries.ts";
import type { HomeWorkoutSummary, WorkoutSummary } from "../domain/types.ts";
import { SNAPSHOT_VERSION, type LoggerData, type OfflineSnapshot } from "./offline-snapshot.ts";

export function loggerData(workouts: readonly WorkoutSummary[]): LoggerData {
  const customs = customExercises(workouts);
  const ids = [...loggableExerciseIds(), ...customs.map((entry) => entry.id)];
  return { summaries: summarize(workouts, ids), customs };
}

export function buildSnapshot(
  userId: string,
  sessionId: string,
  readAt: number,
  workouts: readonly HomeWorkoutSummary[],
): OfflineSnapshot {
  return {
    version: SNAPSHOT_VERSION,
    readAt,
    userId,
    sessionId,
    plans: { A: presetPlan(ROUTINES.A, workouts), B: presetPlan(ROUTINES.B, workouts) },
    suggested: nextPreset(workouts),
    ...loggerData(workouts),
  };
}
