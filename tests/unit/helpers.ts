// Builders for invented test data. Nothing here comes from a real log.

import type {
  DraftSet,
  ExerciseEntry,
  LoggedSet,
  RoutineKey,
  Workout,
  WorkoutOrigin,
} from "../../src/domain/types.ts";

let counter = 0;

export function nextId(): string {
  counter++;
  return `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`;
}

/** Working sets at one load: `sets(20, 10, 9, 8)`. */
export function sets(weightKg: number | null, ...reps: number[]): LoggedSet[] {
  return reps.map((r) => ({ weight_kg: weightKg, reps: r, duration_sec: null, is_warmup: false }));
}

export function warmup(weightKg: number, reps: number): LoggedSet {
  return { weight_kg: weightKg, reps, duration_sec: null, is_warmup: true };
}

export function hold(seconds: number): LoggedSet {
  return { weight_kg: null, reps: null, duration_sec: seconds, is_warmup: false };
}

export function lift(
  exercise_id: string,
  setList: LoggedSet[],
  metric_type: "weight_reps" | "bw_plus" = "weight_reps",
): ExerciseEntry {
  return { exercise_id, label: exercise_id, metric_type, sets: setList };
}

export function timed(exercise_id: string, setList: LoggedSet[]): ExerciseEntry {
  return { exercise_id, label: exercise_id, metric_type: "duration", timing: "per_side", sets: setList };
}

export function origin(kind: RoutineKey | "custom" | "import", startedAt: string): WorkoutOrigin {
  if (kind === "custom") return { source: "custom", routine_key: null, import_key: null };
  if (kind === "import") {
    return { source: "strong_import", routine_key: null, import_key: `strong:${startedAt}` };
  }
  return { source: "preset", routine_key: kind, import_key: null };
}

export function workout(
  startedAt: string,
  exercises: ExerciseEntry[],
  kind: RoutineKey | "custom" | "import" = "custom",
): Workout {
  const start = new Date(startedAt);
  return {
    id: nextId(),
    started_at: start.toISOString(),
    ended_at: new Date(start.getTime() + 60 * 60 * 1000).toISOString(),
    title: kind === "custom" ? "Test session" : kind === "import" ? "Imported" : `Workout ${kind}`,
    note: null,
    ...origin(kind, start.toISOString()),
    exercises,
  };
}

export function draftSet(
  weightKg: number | null,
  reps: number | null,
  done: boolean,
  isWarmup = false,
): DraftSet {
  return { weight_kg: weightKg, reps, duration_sec: null, is_warmup: isWarmup, done };
}
