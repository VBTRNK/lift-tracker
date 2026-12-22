// Exercise history and the lift graph (private plan §4 "Lift graph",
// ADR-015, #15). Like every function in this folder, these take the whole
// finished history (ADR-007).

import { localDate } from "./attendance.ts";
import { CATALOGUE } from "./catalogue.ts";
import { loadKey } from "./decimal.ts";
import { catalogueDefinition, customExercises, type ExerciseDefinition } from "./exercises.ts";
import { compareByStart, setValue, workingSets } from "./history.ts";
import { ROUTINES } from "./routines.ts";
import type { MetricType, RoutineKey, Workout } from "./types.ts";

export type LoggedExercise = ExerciseDefinition & {
  /** Finished workouts that log this exercise. */
  sessions: number;
};

function byLabel(a: { id: string; label: string }, b: { id: string; label: string }): number {
  return a.label.localeCompare(b.label, "en") || (a.id < b.id ? -1 : 1);
}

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
    .sort(byLabel);
}

/** What grouping needs from a routine: the exercise IDs each slot can hold. */
export type RoutineSlots = Readonly<
  Record<RoutineKey, { slots: readonly { exercise_ids: readonly string[] }[] }>
>;

export interface ExerciseGroup {
  label: string;
  options: { id: string; label: string }[];
}

/**
 * The History picker's groups (#21): the logged exercises of Workout A, of
 * Workout B and of both, in slot and variant order, then every other one by
 * name. Each is listed once and empty groups are left out. Exercises that
 * share a label, in any group, also show their unit.
 */
export function groupLoggedExercises(
  exercises: readonly Pick<LoggedExercise, "id" | "label" | "unit_label">[],
  routines: RoutineSlots = ROUTINES,
): ExerciseGroup[] {
  const logged = new Map(exercises.map((entry) => [entry.id, entry]));
  const labelCounts = new Map<string, number>();
  for (const { label } of logged.values()) labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);

  const inRoutine = (key: RoutineKey) => new Set(routines[key].slots.flatMap((slot) => slot.exercise_ids));
  const a = inRoutine("A");
  const b = inRoutine("B");
  const others = [...logged.values()].filter(({ id }) => !a.has(id) && !b.has(id)).sort(byLabel);

  const groups: [label: string, ids: string[]][] = [
    ["Workout A", [...a].filter((id) => !b.has(id))],
    ["Workout B", [...b].filter((id) => !a.has(id))],
    ["Workout A & B", [...a].filter((id) => b.has(id))],
    ["Other", others.map(({ id }) => id)],
  ];
  return groups
    .map(([label, ids]) => ({
      label,
      options: ids.flatMap((id) => {
        const entry = logged.get(id);
        if (!entry) return [];
        const shared = (labelCounts.get(entry.label) ?? 0) > 1;
        return [{ id, label: shared ? `${entry.label} (${entry.unit_label})` : entry.label }];
      }),
    }))
    .filter((group) => group.options.length > 0);
}

function valuedWorkingSets(workout: Workout, exerciseId: string) {
  return workingSets(workout, exerciseId).filter((set) => setValue(set) !== null);
}

/** Epley's estimate of a one-rep max, the same for every set; one rep is the load itself. */
export function estimatedOneRepMax(loadKg: number, reps: number): number {
  return reps === 1 ? loadKg : loadKg * (1 + reps / 30);
}

export interface E1rmPoint {
  workout_id: string;
  started_at: string;
  /** The highest estimate among the workout's working sets, in kg. */
  e1rm: number;
  /** The set behind it, as logged: for a bodyweight lift, the load added. */
  weight_kg: number;
  reps: number;
  /** Body weight counted in for a bodyweight lift; null otherwise. */
  body_kg: number | null;
}

/**
 * One point per finished workout, oldest first: its working set with the
 * highest estimated one-rep max (#15). A set needs reps and a load above
 * zero; a bodyweight lift counts the body weight on the workout's local date
 * plus the load added, and has no points without a weigh-in. A workout
 * without such a set gives no point. Holds have no estimate: see `liftPoints`.
 */
export function e1rmPoints(
  history: readonly Workout[],
  exerciseId: string,
  metric: MetricType,
  bodyWeight: (date: string) => number | null,
): E1rmPoint[] {
  if (metric === "duration") return [];
  const points: E1rmPoint[] = [];
  for (const workout of [...history].sort(compareByStart)) {
    const body = metric === "bw_plus" ? bodyWeight(localDate(workout.started_at)) : null;
    if (metric === "bw_plus" && body === null) continue;
    let best: E1rmPoint | null = null;
    for (const set of workingSets(workout, exerciseId)) {
      if (set.weight_kg === null || set.reps === null || set.reps < 1) continue;
      const load = metric === "bw_plus" ? body! + set.weight_kg : set.weight_kg;
      if (load <= 0) continue;
      const e1rm = estimatedOneRepMax(load, set.reps);
      if (best === null || e1rm > best.e1rm) {
        best = { workout_id: workout.id, started_at: workout.started_at, e1rm, weight_kg: set.weight_kg, reps: set.reps, body_kg: body };
      }
    }
    if (best !== null) points.push(best);
  }
  return points;
}

export interface LiftPoint {
  workout_id: string;
  started_at: string;
  /** Best reps, or seconds for a hold, among the workout's working sets at the load. */
  best: number;
}

/**
 * One point per finished workout, oldest first: the best working-set value at
 * exactly this load (`loadKey`; "none" for holds). A workout without a valued
 * working set at the load gives no point.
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
