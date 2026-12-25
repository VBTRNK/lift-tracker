// Builds what Home and the logger show from the finished workouts and stored
// routine templates, on the server: for the live pages, and for the copy the
// phone keeps (ADR-013, #33).

import { presetPlan, type PresetPlan } from "../domain/draft.ts";
import { customExercises, mergeCustomExercises } from "../domain/exercises.ts";
import { nextPreset } from "../domain/rotation.ts";
import {
  DEFAULT_ROUTINE_LIST,
  sortRoutines,
  templateCustomExercises,
  type Routine,
} from "../domain/routines.ts";
import { loggableExerciseIds, summarize } from "../domain/summaries.ts";
import type { HomeWorkoutSummary, WorkoutSummary } from "../domain/types.ts";
import { SNAPSHOT_VERSION, type LoggerData, type OfflineSnapshot } from "./offline-snapshot.ts";

export function loggerData(
  workouts: readonly WorkoutSummary[],
  routines: readonly Routine[] = DEFAULT_ROUTINE_LIST,
): LoggerData {
  const customs = mergeCustomExercises(customExercises(workouts), templateCustomExercises(routines));
  const ids = [...loggableExerciseIds(), ...customs.map((entry) => entry.id)];
  return { summaries: summarize(workouts, ids), customs };
}

export function buildSnapshot(
  userId: string,
  sessionId: string,
  readAt: number,
  workouts: readonly HomeWorkoutSummary[],
  routines: readonly Routine[] = DEFAULT_ROUTINE_LIST,
  revisions?: Readonly<Record<string, number>>,
): OfflineSnapshot {
  const ordered = sortRoutines(routines);
  const resolvedRevisions: Record<string, number> = {};
  const plans: Record<string, PresetPlan> = {};
  for (const routine of ordered) {
    resolvedRevisions[routine.key] = revisions?.[routine.key] ?? 0;
    plans[routine.key] = presetPlan(routine, workouts);
  }
  return {
    version: SNAPSHOT_VERSION,
    readAt,
    userId,
    sessionId,
    routines: ordered,
    revisions: resolvedRevisions,
    plans,
    suggested: nextPreset(workouts, ordered),
    ...loggerData(workouts, ordered),
  };
}
