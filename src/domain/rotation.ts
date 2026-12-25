// Next preset and repeating a custom session (private plan §4 "Primary
// action", "Custom").

import { compareByStart } from "./history.ts";
import { DEFAULT_ROUTINE_LIST, sortRoutines, type Routine } from "./routines.ts";
import type { Draft, HomeWorkoutSummary, RoutineKey, Workout } from "./types.ts";

/**
 * The preset to suggest: the routine after the latest finished rotating preset
 * in `(position, key)` order (wrapping around). Non-rotating templates,
 * deleted templates, custom sessions and Strong imports never disrupt the
 * rotation. `null` when no rotating routine exists or none was finished yet:
 * the owner chooses the first (ADR-014, #33).
 */
export function nextPreset(
  history: readonly HomeWorkoutSummary[],
  routines: readonly Routine[] = DEFAULT_ROUTINE_LIST,
): RoutineKey | null {
  const rotating = sortRoutines(routines.filter((routine) => routine.in_rotation));
  if (rotating.length === 0) return null;
  const indexByKey = new Map(rotating.map((routine, index) => [routine.key, index]));
  let latest: HomeWorkoutSummary | null = null;
  for (const workout of history) {
    if (workout.source !== "preset" || !indexByKey.has(workout.routine_key)) continue;
    if (latest === null || compareByStart(workout, latest) > 0) latest = workout;
  }
  if (latest === null || latest.source !== "preset") return null;
  const index = indexByKey.get(latest.routine_key)!;
  return rotating[(index + 1) % rotating.length].key;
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
