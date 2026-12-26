// Advisory double-progression cues for active logger headers (#41, Decision 6a-A
// & 6b-A, ADR-013). Pure and strictly advisory: never alters prefill, #29 load
// cascade, 1-tap Done, or rest timers.

import { CATALOGUE, countsTowardRecords } from "./catalogue.ts";
import { loadKey, parseCount, parseDecimal, toHundredths } from "./decimal.ts";
import { fieldProblem, isExerciseComplete, type LocalExercise } from "./draft.ts";
import { formatLoadWithUnit } from "./format.ts";
import type { PreviousPerformance } from "./previous.ts";
import type { MetricType } from "./types.ts";
import { MAX_DURATION_SEC, MAX_LOAD_KG } from "./validate.ts";

/** Default increment for load-bearing lifts without a custom catalogue step. */
export const DEFAULT_LOAD_STEP_KG = 2.5;
/** Assisted bodyweight step toward 0 kg (less assistance), clamped at BW. */
export const ASSISTED_BW_STEP_KG = 5;
/** Default increment for timed strength holds. */
export const DEFAULT_DURATION_STEP_SEC = 5;

/**
 * Default progression increment for an exercise: kg for `weight_reps` /
 * `bw_plus` (assisted `bw_plus` with `previousLoadKg < 0` steps by +5 kg
 * toward 0) or seconds for `duration`.
 */
export function progressionStep(
  exerciseId: string,
  metricType: MetricType,
  previousLoadKg?: number,
): number {
  if (metricType === "duration") {
    return CATALOGUE.get(exerciseId)?.progression_step ?? DEFAULT_DURATION_STEP_SEC;
  }
  if (metricType === "bw_plus" && previousLoadKg !== undefined && toHundredths(previousLoadKg) < 0) {
    return ASSISTED_BW_STEP_KG;
  }
  return CATALOGUE.get(exerciseId)?.progression_step ?? DEFAULT_LOAD_STEP_KG;
}

/**
 * Terse advisory header cue when every working set last time hit `>= target.max`
 * (e.g. `"Try 22 kg"`, `"Try BW +2,5 kg"`, `"Try BW"`, `"Try BW −5 kg"`,
 * `"Try +5 s"`), or `null` when silent.
 *
 * Silent when `prefill` is false (first prescribed session of a routine, D2),
 * when `entry` has no matching target, is excluded from records, is already
 * complete, has no qualifying `previous`, or once set 1 already exceeds
 * `previous` (valid load above `previous`'s load, or valid hold above
 * `previous`'s minimum hold).
 */
export function progressionCue(
  prefill: boolean,
  entry: LocalExercise,
  previous: PreviousPerformance | null,
): string | null {
  if (!prefill) return null;
  if (entry.target === null) return null;
  if (!countsTowardRecords(entry.exercise_id)) return null;
  if (!previous || previous.sets.length === 0) return null;
  if (isExerciseComplete(entry)) return null;

  const workingSets = entry.sets.filter((set) => !set.is_warmup);
  const planned = Math.max(1, workingSets.length);
  if (previous.sets.length < planned) return null;
  const firstWorking = workingSets[0];

  if (entry.metric_type === "duration") {
    if (entry.target.unit !== "seconds") return null;
    let minPrevDuration = Infinity;
    for (const set of previous.sets) {
      if (
        typeof set.duration_sec !== "number" ||
        !Number.isFinite(set.duration_sec) ||
        set.duration_sec < entry.target.max
      ) {
        return null;
      }
      if (set.duration_sec < minPrevDuration) minPrevDuration = set.duration_sec;
    }

    if (firstWorking && fieldProblem("duration", "duration", firstWorking.duration) === null) {
      const parsed = parseCount(firstWorking.duration);
      if (parsed.ok && parsed.value !== null && parsed.value > minPrevDuration) {
        return null;
      }
    }

    const step = progressionStep(entry.exercise_id, "duration");
    if (minPrevDuration + step > MAX_DURATION_SEC) return null;
    return `Try +${step} s`;
  }

  if (entry.target.unit !== "reps") return null;
  let sharedLoadKey: string | null = null;
  let prevLoad = 0;
  for (const set of previous.sets) {
    if (
      typeof set.reps !== "number" ||
      !Number.isFinite(set.reps) ||
      set.reps < entry.target.max
    ) {
      return null;
    }
    if (typeof set.weight_kg !== "number" || !Number.isFinite(set.weight_kg)) {
      return null;
    }
    const key = loadKey(set.weight_kg);
    if (sharedLoadKey === null) {
      sharedLoadKey = key;
      prevLoad = toHundredths(set.weight_kg);
    } else if (key !== sharedLoadKey) {
      return null;
    }
  }
  if (sharedLoadKey === null) return null;
  if (entry.metric_type === "weight_reps" && prevLoad < 0) return null;

  if (firstWorking && fieldProblem(entry.metric_type, "weight", firstWorking.weight) === null) {
    const parsed = parseDecimal(firstWorking.weight);
    if (parsed.ok && parsed.value !== null && toHundredths(parsed.value) > prevLoad) {
      return null;
    }
  }

  const step = progressionStep(entry.exercise_id, entry.metric_type, prevLoad);
  const nextLoad =
    entry.metric_type === "bw_plus" && prevLoad < 0
      ? Math.min(0, toHundredths(prevLoad + step))
      : toHundredths(prevLoad + step);
  if (nextLoad > MAX_LOAD_KG) return null;
  return `Try ${formatLoadWithUnit(entry.metric_type, nextLoad)}`;
}
