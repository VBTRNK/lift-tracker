// The estimated finish of a workout (#47, ADR-013): "Finish ~18:40". What one
// set takes comes from the latest workouts of the same routine, once at Start;
// the draft keeps that number, so the logger needs no history. Pure.

import type { DraftTemplate, LocalDraft, LocalExercise } from "./draft.ts";
import { compareByStart } from "./history.ts";
import { DEFAULT_REST_SEC } from "./routines.ts";
import type { HomeWorkoutSummary, RoutineKey } from "./types.ts";

/** How many of a routine's latest workouts count. */
const RECENT_WORKOUTS = 5;
/** More than this for one set is a broken number, not a slow set. */
const MAX_SEC_PER_SET = 86_400;

/** A finished workout of a routine, as far as its timing goes. */
export interface RecentWorkout {
  /** From start to end. */
  seconds: number;
  /** Every set done, warm-ups included. */
  sets: number;
  /** By exercise ID, how many rests its sets had between them. */
  rests: Record<string, number>;
}

/** Rests between an exercise's working sets: none after the last one, none after a warm-up. */
function restsBetween(workingSets: number): number {
  return Math.max(0, workingSets - 1);
}

/** The latest workouts of one routine, newest first. Imports belong to none. */
export function recentWorkouts(history: readonly HomeWorkoutSummary[], routine: RoutineKey): RecentWorkout[] {
  return history
    .filter((workout) => workout.source === "preset" && workout.routine_key === routine)
    .sort((a, b) => compareByStart(b, a))
    .slice(0, RECENT_WORKOUTS)
    .map((workout) => {
      const rests: Record<string, number> = {};
      let sets = 0;
      for (const entry of workout.exercises) {
        sets += entry.sets.length;
        const between = restsBetween(entry.sets.filter((set) => !set.is_warmup).length);
        rests[entry.exercise_id] = (rests[entry.exercise_id] ?? 0) + between;
      }
      return { seconds: (Date.parse(workout.ended_at) - Date.parse(workout.started_at)) / 1000, sets, rests };
    });
}

export function isSecondsPerSet(value: unknown): value is number {
  return typeof value === "number" && value > 0 && value <= MAX_SEC_PER_SET;
}

/** A whole number from `least` up; anything else from the phone's copy is broken. */
function isCount(value: unknown, least: number): value is number {
  return Number.isSafeInteger(value) && (value as number) >= least;
}

/** Whether every part of it can be counted with. The offline copy is opened without checking this. */
function isRecentWorkout(value: unknown): value is RecentWorkout {
  if (typeof value !== "object" || value === null) return false;
  const { seconds, sets, rests } = value as Record<string, unknown>;
  return (
    typeof seconds === "number" &&
    Number.isFinite(seconds) &&
    seconds > 0 &&
    isCount(sets, 1) &&
    typeof rests === "object" &&
    rests !== null &&
    !Array.isArray(rests) &&
    Object.values(rests).every((count) => isCount(count, 0))
  );
}

/** One workout's seconds per set without its planned rests; null if it can't tell. */
function paceOf({ seconds, sets, rests }: RecentWorkout, restSec: ReadonlyMap<string, number>): number | null {
  let work = seconds;
  for (const [id, count] of Object.entries(rests)) work -= count * (restSec.get(id) ?? DEFAULT_REST_SEC);
  const pace = work / sets;
  return isSecondsPerSet(pace) ? pace : null;
}

/**
 * The median seconds per set over `recent`, walking and setting up included.
 * Finished workouts don't keep their rests, so those of the workout being
 * started stand in. Null without a usable workout. `recent` can come from the
 * phone's copy, so it may be missing, and a broken workout in it is skipped.
 */
export function secondsPerSet(
  recent: unknown,
  exercises: readonly Pick<LocalExercise, "exercise_id" | "rest_sec">[],
): number | null {
  if (!Array.isArray(recent)) return null;
  const restSec = new Map(exercises.map((entry) => [entry.exercise_id, entry.rest_sec]));
  const paces = recent
    .filter(isRecentWorkout)
    .map((workout) => paceOf(workout, restSec))
    .filter((pace) => pace !== null)
    .sort((a, b) => a - b);
  if (paces.length === 0) return null;
  const middle = paces.length >> 1;
  return paces.length % 2 === 1 ? paces[middle] : (paces[middle - 1] + paces[middle]) / 2;
}

/** `template` with its seconds per set, if `recent` gives one. After `applyRestDefaults`: it uses the rests. */
export function withSecondsPerSet(template: DraftTemplate, recent: unknown): DraftTemplate {
  const pace = secondsPerSet(recent, template.exercises);
  return pace === null ? template : { ...template, sec_per_set: pace };
}

/**
 * When the workout will be done, in UTC milliseconds and never before `now`:
 * the open sets, the rests still to start between them, and what is left of
 * the running one. Null without a number for a set, with no set open, or once
 * the finish is frozen.
 */
export function estimatedFinish(
  draft: Pick<LocalDraft, "exercises" | "timer" | "submission" | "sec_per_set">,
  now: number,
): number | null {
  if (draft.sec_per_set === undefined || draft.submission !== null) return null;
  let sets = 0;
  let restSec = 0;
  for (const entry of draft.exercises) {
    const open = entry.sets.filter((set) => !set.done);
    sets += open.length;
    restSec += restsBetween(open.filter((set) => !set.is_warmup).length) * entry.rest_sec;
  }
  if (sets === 0) return null;
  const running = draft.timer ? Math.max(0, draft.timer.ends_at - now) : 0;
  return now + running + (sets * draft.sec_per_set + restSec) * 1000;
}
