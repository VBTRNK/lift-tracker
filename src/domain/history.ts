// Shared helpers over the full workout history. Every function in this folder
// takes the whole history and assumes no pagination: the server pages the
// table until it is complete before calling them (ADR-007).

import type { LoggedSet, Workout } from "./types.ts";

/** Instant of an ISO timestamp in UTC milliseconds. */
export function instant(iso: string): number {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) throw new Error(`Not an ISO timestamp: ${iso}`);
  return ms;
}

/** Oldest first, by start instant, then by ID so ties are stable. */
export function compareByStart(
  a: Pick<Workout, "started_at" | "id">,
  b: Pick<Workout, "started_at" | "id">,
): number {
  return (
    instant(a.started_at) - instant(b.started_at) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/** Sorts workouts oldest first and keeps the first occurrence of each distinct ID. */
export function deduplicateWorkouts<T extends Pick<Workout, "id" | "started_at">>(
  workouts: readonly T[],
): T[] {
  const ordered = [...workouts].sort(compareByStart);
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const workout of ordered) {
    if (seen.has(workout.id)) continue;
    seen.add(workout.id);
    unique.push(workout);
  }
  return unique;
}

/**
 * The working sets of one exercise in one workout, in the exercise's overall
 * working order: repeated instances continue the numbering in display order,
 * and warm-ups are left out.
 */
export function workingSets(
  workout: Pick<Workout, "exercises">,
  exerciseId: string,
): LoggedSet[] {
  return workout.exercises
    .filter((entry) => entry.exercise_id === exerciseId)
    .flatMap((entry) => entry.sets.filter((set) => !set.is_warmup));
}

/** The value a set is compared by: seconds for holds, reps otherwise. */
export function setValue(set: LoggedSet): number | null {
  return set.duration_sec ?? set.reps;
}
