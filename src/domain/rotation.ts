// Next preset and repeating a custom session (private plan §4 "Primary
// action", "Custom").

import { compareByStart } from "./history.ts";
import type { Draft, HomeWorkoutSummary, RoutineKey, Workout } from "./types.ts";

/**
 * The preset to suggest: the opposite of the latest finished preset. Imported
 * and custom sessions don't change it. `null` when no preset was finished
 * yet: the owner chooses the first.
 */
export function nextPreset(history: readonly HomeWorkoutSummary[]): RoutineKey | null {
  let latest: HomeWorkoutSummary | null = null;
  for (const workout of history) {
    if (workout.source !== "preset") continue;
    if (latest === null || compareByStart(workout, latest) > 0) latest = workout;
  }
  if (latest === null || latest.source !== "preset") return null;
  return latest.routine_key === "A" ? "B" : "A";
}

/**
 * A new, unchecked draft from a finished custom session: its title, exercise
 * order, set counts, warm-up flags and values, under a new ID and start time.
 * The session note and exercises without sets are left out. The original is
 * not touched.
 */
export function repeatCustom(
  original: Workout,
  id: string,
  startedAt: string,
): Draft {
  if (original.source !== "custom") {
    throw new Error("Only a custom session can be repeated");
  }
  return {
    id,
    started_at: startedAt,
    title: original.title,
    note: null,
    source: "custom",
    routine_key: null,
    import_key: null,
    exercises: original.exercises
      .filter((entry) => entry.sets.length > 0)
      .map((entry) => ({
        ...entry,
        sets: entry.sets.map((set) => ({
          weight_kg: set.weight_kg,
          reps: set.reps,
          duration_sec: set.duration_sec,
          is_warmup: set.is_warmup,
          done: false,
        })),
      })),
  };
}
