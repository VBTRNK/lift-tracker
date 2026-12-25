// Exercise history and the lift graph (private plan §4 "Lift graph",
// ADR-015, #15, #20). Like every function in this folder, these take the whole
// finished history (ADR-007).

import { CATALOGUE } from "./catalogue.ts";
import { loadKey, toHundredths } from "./decimal.ts";
import { catalogueDefinition, customExercises, type ExerciseDefinition } from "./exercises.ts";
import { compareByStart, setValue, workingSets } from "./history.ts";
import { DEFAULT_ROUTINE_LIST } from "./routines.ts";
import type { LoggedSet, Workout } from "./types.ts";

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

/** What grouping needs from a routine: its title and the exercise IDs each slot can hold. */
export interface RoutineSlotSource {
  title: string;
  slots: readonly { exercise_ids: readonly string[] }[];
}

export interface ExerciseGroup {
  label: string;
  options: { id: string; label: string }[];
}

/**
 * The History picker's groups (#21, #33): one `<optgroup>` per routine in
 * `(position, key)` order for exercises unique to that routine, one shared
 * group (`"Workout A & B"` when the owner has only the default two titles,
 * else `"Shared across routines"`) for exercises appearing in >= 2 routines,
 * then `"Other"` by name. Each logged exercise is listed once and empty groups
 * are left out. Exercises that share a label, in any group, also show their
 * unit.
 */
export function groupLoggedExercises(
  exercises: readonly Pick<LoggedExercise, "id" | "label" | "unit_label">[],
  routines: readonly RoutineSlotSource[] = DEFAULT_ROUTINE_LIST,
): ExerciseGroup[] {
  const logged = new Map(exercises.map((entry) => [entry.id, entry]));
  const labelCounts = new Map<string, number>();
  for (const { label } of logged.values()) labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);

  const perRoutine = routines.map((routine) => ({
    title: routine.title,
    ids: [...new Set(routine.slots.flatMap((slot) => slot.exercise_ids))],
  }));
  const countById = new Map<string, number>();
  for (const routine of perRoutine) {
    for (const id of routine.ids) countById.set(id, (countById.get(id) ?? 0) + 1);
  }

  const sharedIds: string[] = [];
  const seenShared = new Set<string>();
  for (const routine of perRoutine) {
    for (const id of routine.ids) {
      if ((countById.get(id) ?? 0) >= 2 && !seenShared.has(id)) {
        seenShared.add(id);
        sharedIds.push(id);
      }
    }
  }
  const sharedLabel =
    perRoutine.length === 2 && perRoutine[0].title === "Workout A" && perRoutine[1].title === "Workout B"
      ? "Workout A & B"
      : "Shared across routines";
  const others = [...logged.values()].filter(({ id }) => !countById.has(id)).sort(byLabel);

  const groups: [label: string, ids: string[]][] = [
    ...perRoutine.map((routine): [string, string[]] => [
      routine.title,
      routine.ids.filter((id) => countById.get(id) === 1),
    ]),
    [sharedLabel, sharedIds],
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

/** The working set behind a workout's point. */
export interface SetPoint {
  workout_id: string;
  started_at: string;
  /** Its load at hundredths; for a bodyweight lift, the load added. */
  weight_kg: number;
  reps: number;
  /** The set itself, so the dated log marks exactly this one. */
  set: LoggedSet;
}

/**
 * One point per finished workout, oldest first: the best of its working sets
 * with reps and an `eligible` load, over repeated instances of the exercise.
 * The first of equal sets wins. A workout without such a set gives no point.
 */
function bestSets(
  history: readonly Workout[],
  exerciseId: string,
  eligible: (weightKg: number) => boolean,
  beats: (a: SetPoint, b: SetPoint) => boolean,
): SetPoint[] {
  const points: SetPoint[] = [];
  for (const workout of [...history].sort(compareByStart)) {
    let best: SetPoint | null = null;
    for (const set of workingSets(workout, exerciseId)) {
      if (set.weight_kg === null || set.reps === null || set.reps < 1) continue;
      const weight_kg = toHundredths(set.weight_kg);
      if (!eligible(weight_kg)) continue;
      const point = { workout_id: workout.id, started_at: workout.started_at, weight_kg, reps: set.reps, set };
      if (best === null || beats(point, best)) best = point;
    }
    if (best !== null) points.push(best);
  }
  return points;
}

export interface E1rmPoint extends SetPoint {
  /** The highest estimate among the workout's working sets, in kg. */
  e1rm: number;
}

/**
 * For a lift logged as load and reps: each workout's working set with the
 * highest estimated one-rep max (#15). A set needs reps and a load above zero.
 */
export function e1rmPoints(history: readonly Workout[], exerciseId: string): E1rmPoint[] {
  const e1rm = (point: SetPoint) => estimatedOneRepMax(point.weight_kg, point.reps);
  return bestSets(history, exerciseId, (kg) => kg > 0, (a, b) => e1rm(a) > e1rm(b)).map((point) => ({
    ...point,
    e1rm: e1rm(point),
  }));
}

/** A bodyweight lift's two graphs: sets at BW exactly, and sets with load added. */
export type BodyweightSeries = "bw" | "weighted";

/** More load added wins, then more reps. At BW the load is always 0, so reps decide. */
export function beatsBodyweightSet(a: SetPoint, b: SetPoint): boolean {
  return a.weight_kg > b.weight_kg || (a.weight_kg === b.weight_kg && a.reps > b.reps);
}

/**
 * For a bodyweight lift: each workout's best working set at BW, or with load
 * added (#20). Body weight plays no part. Assisted sets and sets without a
 * recorded load are in neither.
 */
export function bodyweightPoints(
  history: readonly Workout[],
  exerciseId: string,
  series: BodyweightSeries,
): SetPoint[] {
  const eligible = (kg: number) => (series === "bw" ? kg === 0 : kg > 0);
  return bestSets(history, exerciseId, eligible, beatsBodyweightSet);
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
