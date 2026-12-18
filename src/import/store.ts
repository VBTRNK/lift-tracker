// Where imported workouts go. S1 has only the in-memory store for dry runs;
// the write path (S6) implements the same interface against Supabase.

import { compareFinishPayloads } from "../domain/finish-equality.ts";
import { loadKey } from "../domain/decimal.ts";
import type { Workout } from "../domain/types.ts";

export interface WorkoutStore {
  /** Stored imports among these keys, by `import_key`. */
  findByImportKeys(keys: readonly string[]): Promise<Map<string, Workout>>;
  insert(workouts: readonly Workout[]): Promise<void>;
}

export class MemoryWorkoutStore implements WorkoutStore {
  readonly rows: Workout[] = [];

  async findByImportKeys(keys: readonly string[]): Promise<Map<string, Workout>> {
    const wanted = new Set(keys);
    return new Map(
      this.rows
        .filter((row) => row.import_key !== null && wanted.has(row.import_key))
        .map((row) => [row.import_key as string, row]),
    );
  }

  async insert(workouts: readonly Workout[]): Promise<void> {
    for (const workout of workouts) {
      const clash = this.rows.find(
        (row) => row.id === workout.id || (workout.import_key !== null && row.import_key === workout.import_key),
      );
      // The database's primary key and unique index would refuse it too.
      if (clash) throw new Error("Duplicate workout ID or import key");
      this.rows.push(structuredClone(workout));
    }
  }
}

export interface ImportOutcome {
  inserted: number;
  /** Already stored with the same content: skipped. */
  unchanged: number;
  /** Already stored with different content: skipped and reported, never replaced. */
  mismatched: number;
}

/**
 * Inserts workouts whose import key isn't stored yet. A rerun skips stored
 * ones and counts those whose content differs; it never replaces a row.
 */
export async function importWorkouts(
  store: WorkoutStore,
  workouts: readonly Workout[],
): Promise<ImportOutcome> {
  const keys = workouts.map((workout) => workout.import_key as string);
  if (new Set(keys).size !== keys.length) throw new Error("Duplicate import keys in one batch");
  const existing = await store.findByImportKeys(keys);
  const outcome: ImportOutcome = { inserted: 0, unchanged: 0, mismatched: 0 };
  const fresh: Workout[] = [];
  for (const workout of workouts) {
    const stored = existing.get(workout.import_key as string);
    if (!stored) fresh.push(workout);
    else if (compareFinishPayloads(workout, stored, { ignoreId: true }).equal) outcome.unchanged++;
    else outcome.mismatched++;
  }
  await store.insert(fresh);
  outcome.inserted = fresh.length;
  return outcome;
}

export interface StoreTotals {
  workouts: number;
  /** Every stored set. */
  setRows: number;
  /** Sets with reps. */
  repRows: number;
  /** Sets with seconds. */
  timedRows: number;
  warmupRows: number;
  /** Exercises in a workout whose working sets use more than one load. */
  mixedLoadSessions: number;
}

export function totals(workouts: readonly Workout[]): StoreTotals {
  const result: StoreTotals = {
    workouts: workouts.length,
    setRows: 0,
    repRows: 0,
    timedRows: 0,
    warmupRows: 0,
    mixedLoadSessions: 0,
  };
  for (const workout of workouts) {
    const loads = new Map<string, Set<string>>();
    for (const entry of workout.exercises) {
      for (const set of entry.sets) {
        result.setRows++;
        if (set.reps !== null) result.repRows++;
        if (set.duration_sec !== null) result.timedRows++;
        if (set.is_warmup) result.warmupRows++;
        if (entry.metric_type === "duration" || set.is_warmup) continue;
        const seen = loads.get(entry.exercise_id) ?? new Set<string>();
        seen.add(loadKey(set.weight_kg));
        loads.set(entry.exercise_id, seen);
      }
    }
    for (const seen of loads.values()) if (seen.size > 1) result.mixedLoadSessions++;
  }
  return result;
}
