// Exercise history and the lift graph (private plan §4 "Lift graph",
// ADR-015). Like every function in this folder, these take the whole
// finished history (ADR-007).

import { CATALOGUE } from "./catalogue.ts";
import { loadKey, toHundredths } from "./decimal.ts";
import { catalogueDefinition, customExercises, type ExerciseDefinition } from "./exercises.ts";
import { compareByStart, setValue, workingSets } from "./history.ts";
import type { Workout } from "./types.ts";

export type LoggedExercise = ExerciseDefinition & {
  /** Finished workouts that log this exercise. */
  sessions: number;
};

/**
 * Every exercise that appears in finished history, catalogued ones by their
 * catalogue label and the rest as last logged, sorted by name.
 */
export function loggedExercises(history: readonly Workout[]): LoggedExercise[] {
  const sessions = new Map<string, number>();
  for (const workout of history) {
    for (const id of new Set(workout.exercises.map((entry) => entry.exercise_id))) {
      sessions.set(id, (sessions.get(id) ?? 0) + 1);
    }
  }
  const definitions: ExerciseDefinition[] = [
    ...[...CATALOGUE.keys()].filter((id) => sessions.has(id)).map((id) => catalogueDefinition(id)!),
    ...customExercises(history),
  ];
  return definitions
    .map((definition) => ({ ...definition, sessions: sessions.get(definition.id) ?? 0 }))
    .sort((a, b) => a.label.localeCompare(b.label, "en") || (a.id < b.id ? -1 : 1));
}

export interface LoadOption {
  /** `loadKey` of the load: hundredths of a kg, or "none" for a missing load. */
  key: string;
  weight_kg: number | null;
  /** Finished workouts with at least one valued working set at this load. */
  sessions: number;
}

function valuedWorkingSets(workout: Workout, exerciseId: string) {
  return workingSets(workout, exerciseId).filter((set) => setValue(set) !== null);
}

/** The loads an exercise was worked at, lightest first, a missing load first of all. */
export function liftLoads(history: readonly Workout[], exerciseId: string): LoadOption[] {
  const loads = new Map<string, LoadOption>();
  for (const workout of history) {
    const keys = new Set<string>();
    for (const set of valuedWorkingSets(workout, exerciseId)) {
      const key = loadKey(set.weight_kg);
      keys.add(key);
      if (!loads.has(key)) {
        loads.set(key, { key, weight_kg: set.weight_kg === null ? null : toHundredths(set.weight_kg), sessions: 0 });
      }
    }
    for (const key of keys) loads.get(key)!.sessions++;
  }
  return [...loads.values()].sort((a, b) => {
    if (a.weight_kg === null) return b.weight_kg === null ? 0 : -1;
    if (b.weight_kg === null) return 1;
    return a.weight_kg - b.weight_kg;
  });
}

/**
 * The most recent comparable load: in the latest workout with a valued
 * working set of this exercise, the load with the most such sets, a tie going
 * to the load used last. Null when the exercise has none.
 */
export function defaultLoadKey(history: readonly Workout[], exerciseId: string): string | null {
  const newestFirst = [...history].sort(compareByStart).reverse();
  for (const workout of newestFirst) {
    const sets = valuedWorkingSets(workout, exerciseId);
    if (sets.length === 0) continue;
    const counts = new Map<string, number>();
    for (const set of sets) {
      const key = loadKey(set.weight_kg);
      // Re-inserting moves the key to the end, so the last one used wins a tie.
      const count = (counts.get(key) ?? 0) + 1;
      counts.delete(key);
      counts.set(key, count);
    }
    let best: string | null = null;
    let bestCount = 0;
    for (const [key, count] of counts) {
      if (count >= bestCount) {
        best = key;
        bestCount = count;
      }
    }
    return best;
  }
  return null;
}

export interface LiftPoint {
  workout_id: string;
  started_at: string;
  /** Best reps, or seconds for a hold, among the workout's working sets at the load. */
  best: number;
}

/**
 * One point per finished workout, oldest first: the best working-set value at
 * exactly this load. A workout without a valued working set at the load gives
 * no point.
 */
export function liftPoints(history: readonly Workout[], exerciseId: string, key: string): LiftPoint[] {
  const points: LiftPoint[] = [];
  for (const workout of [...history].sort(compareByStart)) {
    let best: number | null = null;
    for (const set of valuedWorkingSets(workout, exerciseId)) {
      if (loadKey(set.weight_kg) !== key) continue;
      const value = setValue(set)!;
      best = best === null ? value : Math.max(best, value);
    }
    if (best !== null) points.push({ workout_id: workout.id, started_at: workout.started_at, best });
  }
  return points;
}

/** The finished workouts that log this exercise, newest first. */
export function workoutsWith(history: readonly Workout[], exerciseId: string): Workout[] {
  return history
    .filter((workout) => workout.exercises.some((entry) => entry.exercise_id === exerciseId))
    .sort(compareByStart)
    .reverse();
}
