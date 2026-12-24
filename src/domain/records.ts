// Position and exercise records, and live feedback (private plan §5
// "Records", "Live feedback"). Records are always derived from finished
// history; nothing stores counters or PR flags.

import { countsTowardRecords } from "./catalogue.ts";
import { loadKey, toHundredths } from "./decimal.ts";
import { instant, setValue, workingSets } from "./history.ts";
import type { DraftExercise, WorkoutSummary } from "./types.ts";
import { MAX_DURATION_SEC, MAX_LOAD_KG, MAX_REPS } from "./validate.ts";

/** Bests at one exact load: reps, or seconds for holds. */
export interface LoadRecord {
  /** The load at hundredth-kg precision; `null` is a missing load. */
  weight_kg: number | null;
  /** Exercise record: the best across every position at this load. */
  best: number;
  /** Position records: index 0 is working position 1. */
  by_position: (number | null)[];
}

export interface ExerciseRecords {
  exercise_id: string;
  /** One entry per distinct load, in the order the loads first appeared. */
  loads: LoadRecord[];
}

/**
 * Records for one variant over finished history. A working set's position is
 * its place in the exercise's overall working order in that workout, so a
 * load change doesn't restart the numbering. Loads only compare when equal at
 * hundredths; `null`, 0 (BW), positive and negative loads are all distinct.
 */
export function recordsFor(
  history: readonly WorkoutSummary[],
  exerciseId: string,
  before?: string,
): ExerciseRecords {
  const records: ExerciseRecords = { exercise_id: exerciseId, loads: [] };
  const limit = before === undefined ? Infinity : instant(before);
  for (const workout of history) {
    if (instant(workout.started_at) < limit) addToRecords(records, workout);
  }
  return records;
}

/** Counts one more finished workout in an exercise's records. */
export function addToRecords(records: ExerciseRecords, workout: Pick<WorkoutSummary, "exercises">): void {
  if (!countsTowardRecords(records.exercise_id)) return;
  workingSets(workout, records.exercise_id).forEach((set, index) => {
    const value = setValue(set);
    if (value === null) return;
    let record = recordAt(records, set.weight_kg);
    if (!record) {
      record = {
        weight_kg: set.weight_kg === null ? null : toHundredths(set.weight_kg),
        best: value,
        by_position: [],
      };
      records.loads.push(record);
    }
    record.best = Math.max(record.best, value);
    while (record.by_position.length <= index) record.by_position.push(null);
    const current = record.by_position[index];
    record.by_position[index] = current === null ? value : Math.max(current, value);
  });
}

function recordAt(
  records: ExerciseRecords,
  weightKg: number | null,
): LoadRecord | undefined {
  const key = loadKey(weightKg);
  return records.loads.find((load) => loadKey(load.weight_kg) === key);
}

/** The exercise record at this load, for the header's labelled best. */
export function exerciseBest(
  records: ExerciseRecords,
  weightKg: number | null,
): number | null {
  return recordAt(records, weightKg)?.best ?? null;
}

/** The record for this working position (1-based) at this load. */
export function positionBest(
  records: ExerciseRecords,
  position: number,
  weightKg: number | null,
): number | null {
  return recordAt(records, weightKg)?.by_position[position - 1] ?? null;
}

export type RecordStatus =
  /** No earlier set at this load: a first attempt, not a record. */
  | "first_at_load"
  /** The load was done before, but never at this position. */
  | "first_at_position"
  /** Beats the best at this load across all positions. */
  | "exercise_record"
  /** Beats this position's best at this load, not the exercise's. */
  | "position_record"
  /** Equal to or below the reference. A tie is not a record. */
  | "none";

export interface SetFeedback {
  /** Working position, 1-based, counting only the completed sets above it. */
  position: number;
  /**
   * True while the set doesn't count yet (not done, or done with a blank or
   * zero value): the position it would take.
   */
  prospective: boolean;
  /** Null while a lift's load is blank: blank is never a comparable load. */
  position_best: number | null;
  exercise_best: number | null;
  /** Only for a completed set; otherwise null. */
  status: RecordStatus | null;
}

function isHundredths(value: number): boolean {
  return Math.abs(Math.round(value * 100) - value * 100) < 1e-6;
}

function isValidLoad(metric: DraftExercise["metric_type"], weightKg: number | null): weightKg is number {
  if (weightKg === null || !Number.isFinite(weightKg) || !isHundredths(weightKg)) return false;
  if (metric === "weight_reps" && weightKg < 0) return false;
  return Math.abs(weightKg) <= MAX_LOAD_KG;
}

function isValidValue(metric: DraftExercise["metric_type"], value: number | null): value is number {
  if (value === null || !Number.isInteger(value) || value < 1) return false;
  const max = metric === "duration" ? MAX_DURATION_SEC : MAX_REPS;
  return value <= max;
}

/**
 * Feedback for every set of a draft against earlier finished sessions only.
 * Positions follow the valid completed working sets in display order,
 * continuing across repeated instances of a variant, and are recomputed on
 * every call, so editing, skipping or unchecking a set renumbers the rest. A
 * set is completed when it is done and has a valid in-range value and, on a
 * lift, a valid in-range load. A blank or invalid load on a lift is not
 * compared with anything, not even imported sets with a missing load. Warm-ups
 * and exercises outside the records get `null`.
 */
export function liveFeedback(
  exercises: readonly DraftExercise[],
  records: ReadonlyMap<string, ExerciseRecords>,
): (SetFeedback | null)[][] {
  const doneSoFar = new Map<string, number>();
  return exercises.map((entry) => {
    const id = entry.exercise_id;
    const counted = countsTowardRecords(id);
    const book = records.get(id) ?? { exercise_id: id, loads: [] };
    const timed = entry.metric_type === "duration";
    return entry.sets.map((set) => {
      if (set.is_warmup || !counted) return null;
      const comparable = timed || isValidLoad(entry.metric_type, set.weight_kg);
      const value = setValue(set);
      const complete = set.done && comparable && isValidValue(entry.metric_type, value);
      const done = doneSoFar.get(id) ?? 0;
      const position = done + 1;
      if (complete) doneSoFar.set(id, position);
      const position_best = comparable ? positionBest(book, position, set.weight_kg) : null;
      const exercise_best = comparable ? exerciseBest(book, set.weight_kg) : null;
      let status: RecordStatus | null = null;
      if (complete) {
        if (exercise_best === null) status = "first_at_load";
        else if (value > exercise_best) status = "exercise_record";
        else if (position_best === null) status = "first_at_position";
        else if (value > position_best) status = "position_record";
        else status = "none";
      }
      return {
        position,
        prospective: !complete,
        position_best,
        exercise_best,
        status,
      };
    });
  });
}
