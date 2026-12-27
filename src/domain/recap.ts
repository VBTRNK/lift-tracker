// What a finished workout achieved (#44, ADR-015): its working sets, its new
// PRs and, for a preset, the change per exercise since the previous session of
// the same routine. Derived on read, like the records (ADR-007). Home's saved
// banner and History use the same result.

import { countsTowardRecords } from "./catalogue.ts";
import { loadKey, toHundredths } from "./decimal.ts";
import { formatDecimal, formatDuration } from "./format.ts";
import { compareByStart, instant, setValue, workingSets } from "./history.ts";
import { addToRecords, liveFeedback, type ExerciseRecords } from "./records.ts";
import type { ExerciseEntry, HomeWorkoutSummary, LoggedSet, RoutineKey } from "./types.ts";

export type ExerciseChange =
  | { kind: "reps"; by: number }
  | { kind: "seconds"; by: number; per_side: boolean }
  | { kind: "load"; by: number };

/** An exercise's place in the workout, counted from 1, now and last time. */
export interface LaterPlace {
  place: number;
  was: number;
}

export interface Recap {
  working_sets: number;
  /** New PRs: per exercise and load, the one best set that beat every earlier workout. */
  prs: ReadonlySet<LoggedSet>;
  /** Keyed by the exercise's first entry; exercises without a fair comparison are left out. */
  changes: ReadonlyMap<ExerciseEntry, ExerciseChange>;
  /** The changes whose exercise came later than last time (#77), under the same keys. */
  later: ReadonlyMap<ExerciseEntry, LaterPlace>;
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/** The timing of all of an exercise's entries; null when they aren't holds of one timing. */
function timingOf(entries: readonly ExerciseEntry[]): "per_side" | "single" | null {
  const [first] = entries;
  if (first?.metric_type !== "duration") return null;
  return entries.every((entry) => entry.metric_type === "duration" && entry.timing === first.timing)
    ? first.timing
    : null;
}

/** The change in one exercise between two sessions; null when they don't compare. */
function changeBetween(
  id: string,
  before: readonly ExerciseEntry[],
  now: readonly ExerciseEntry[],
): ExerciseChange | null {
  if (!countsTowardRecords(id)) return null;
  const [old, sets] = [before, now].map((exercises) => workingSets({ exercises: [...exercises] }, id));
  if (sets.length === 0 || old.length !== sets.length) return null;
  const metric = now[0].metric_type;
  if ([...before, ...now].some((entry) => entry.metric_type !== metric)) return null;

  const values = sets.map(setValue);
  const oldValues = old.map(setValue);
  const known = (list: (number | null)[]): list is number[] => list.every((value) => value !== null);
  if (!known(values) || !known(oldValues)) return null;
  const more = sum(values) - sum(oldValues);

  if (metric === "duration") {
    const timing = timingOf(now);
    if (timing === null || timing !== timingOf(before) || more === 0) return null;
    return { kind: "seconds", by: more, per_side: timing === "per_side" };
  }

  const loads = sets.map((set) => set.weight_kg);
  const oldLoads = old.map((set) => set.weight_kg);
  if (!known(loads) || !known(oldLoads)) return null;
  if (loads.every((load, i) => loadKey(load) === loadKey(oldLoads[i]))) {
    return more === 0 ? null : { kind: "reps", by: more };
  }
  // More load says something only at the same reps, and less assistance isn't more load.
  if (values.some((value, i) => value !== oldValues[i])) return null;
  if ([...loads, ...oldLoads].some((load) => load < 0)) return null;
  const by = toHundredths(loads[0] - oldLoads[0]);
  return loads.every((load, i) => toHundredths(load - oldLoads[i]) === by) ? { kind: "load", by } : null;
}

/** Where an exercise first comes in a workout, counted from 1. */
function placeOf(id: string, workout: HomeWorkoutSummary): number {
  return workout.exercises.findIndex((entry) => entry.exercise_id === id) + 1;
}

/** The sets that get the star, by the logger's own PR rules (`liveFeedback`). */
function prSets(workout: HomeWorkoutSummary, records: ReadonlyMap<string, ExerciseRecords>): Set<LoggedSet> {
  const feedback = liveFeedback(
    workout.exercises.map((entry) => ({ ...entry, sets: entry.sets.map((set) => ({ ...set, done: true })) })),
    records,
  );
  const best = new Map<string, LoggedSet>();
  workout.exercises.forEach((entry, i) =>
    entry.sets.forEach((set, j) => {
      if (feedback[i][j]?.status !== "exercise_record") return;
      const key = `${loadKey(set.weight_kg)} ${entry.exercise_id}`;
      const current = best.get(key);
      if (!current || (setValue(set) ?? 0) > (setValue(current) ?? 0)) best.set(key, set);
    }),
  );
  return new Set(best.values());
}

/**
 * The recap of every workout by ID, in one pass from the oldest on. Each is
 * scored against strictly earlier workouts only, so workouts with one start
 * time are all scored before any of them counts, and later ones change nothing.
 */
export function recaps(history: readonly HomeWorkoutSummary[]): Map<string, Recap> {
  const ordered = [...history].sort(compareByStart);
  const records = new Map<string, ExerciseRecords>();
  const lastOf = new Map<RoutineKey, HomeWorkoutSummary>();
  const result = new Map<string, Recap>();

  for (let from = 0, to = 0; from < ordered.length; from = to) {
    const start = instant(ordered[from].started_at);
    while (to < ordered.length && instant(ordered[to].started_at) === start) to++;
    const together = ordered.slice(from, to);

    for (const workout of together) {
      const previous = workout.source === "preset" ? lastOf.get(workout.routine_key) : undefined;
      const changes = new Map<ExerciseEntry, ExerciseChange>();
      const later = new Map<ExerciseEntry, LaterPlace>();
      for (const id of new Set(previous ? workout.exercises.map((entry) => entry.exercise_id) : [])) {
        const [before, now] = [previous!, workout].map((one) =>
          one.exercises.filter((entry) => entry.exercise_id === id),
        );
        const change = changeBetween(id, before, now);
        if (!change) continue;
        changes.set(now[0], change);
        const [was, place] = [placeOf(id, previous!), placeOf(id, workout)];
        if (place > was) later.set(now[0], { place, was });
      }
      result.set(workout.id, {
        working_sets: sum(workout.exercises.map((entry) => entry.sets.filter((set) => !set.is_warmup).length)),
        prs: prSets(workout, records),
        changes,
        later,
      });
    }

    for (const workout of together) {
      if (workout.source === "preset") lastOf.set(workout.routine_key, workout);
      for (const id of new Set(workout.exercises.map((entry) => entry.exercise_id))) {
        let book = records.get(id);
        if (!book) records.set(id, (book = { exercise_id: id, loads: [] }));
        addToRecords(book, workout);
      }
    }
  }
  return result;
}

export function setsText(count: number): string {
  return `${count} ${count === 1 ? "set" : "sets"}`;
}

export interface SavedRecap {
  id: string;
  /** As it was saved. */
  title: string;
  /** "55m, 17 sets, 2 PRs". */
  text: string;
}

/** What Home's banner says of a workout just saved; null when it isn't in the history. */
export function savedRecap(
  history: readonly HomeWorkoutSummary[],
  id: string,
): SavedRecap | null {
  const workout = history.find((one) => one.id === id);
  const recap = workout && recaps(history).get(id);
  if (!recap) return null;
  const prs = recap.prs.size;
  const parts = [
    formatDuration(workout.started_at, workout.ended_at, workout.source),
    setsText(recap.working_sets),
    prs === 0 ? null : `${prs} ${prs === 1 ? "PR" : "PRs"}`,
  ];
  return { id, title: workout.title, text: parts.filter((part) => part !== null).join(", ") };
}

/** "+2 reps", "−1 rep", "+5 s", "+5 s/side", "+2,5 kg". */
export function formatChange(change: ExerciseChange): string {
  const size = Math.abs(change.by);
  const amount = `${change.by < 0 ? "−" : "+"}${formatDecimal(size)}`;
  if (change.kind === "reps") return `${amount} ${size === 1 ? "rep" : "reps"}`;
  if (change.kind === "seconds") return `${amount} ${change.per_side ? "s/side" : "s"}`;
  return `${amount} kg`;
}

function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${(teen ? undefined : ["th", "st", "nd", "rd"][n % 10]) ?? "th"}`;
}

/** "4th, was 1st": context for a change, never its cause. */
export function formatLater({ place, was }: LaterPlace): string {
  return `${ordinal(place)}, was ${ordinal(was)}`;
}
