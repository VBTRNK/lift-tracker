// Timed-hold countdown (#48, ADR-013). Pure functions; the timer lives only on
// screen (never in localStorage) and advances against fixed end instants.

import { parseCount } from "./decimal.ts";
import type { LocalDraft, LocalExercise, LocalSet } from "./draft.ts";
import type { TimingConvention } from "./types.ts";
import { MAX_DURATION_SEC } from "./validate.ts";

/** Lead-in before a hold starts, in seconds (W3-15). */
export const HOLD_PREP_SEC = 5;
/** Pause between side 1 and side 2 on a per-side hold, in seconds (Decision 5A). */
export const HOLD_SWITCH_SEC = 10;

export type HoldStageKind = "prep" | "hold" | "side_1" | "switch" | "side_2";

export interface HoldStage {
  kind: HoldStageKind;
  label: string;
  duration_sec: number;
  /** Fixed end instant in UTC milliseconds. */
  ends_at: number;
}

export interface HoldTimer {
  exercise_key: string;
  set_key: string;
  exercise_label: string;
  timing: TimingConvention;
  /** Seconds held (per side when `timing === "per_side"`). */
  duration_sec: number;
  /** UTC milliseconds when the hold started. */
  started_at: number;
  stages: readonly HoldStage[];
  /** True once leaving the app or locking the screen cancelled this hold. */
  interrupted: boolean;
}

export type HoldPhase =
  | { status: "running"; stage: HoldStage; remaining_sec: number }
  | { status: "done" }
  | { status: "interrupted" };

/**
 * Seconds to run for an unchecked timed row: the row's typed seconds if valid,
 * or the exercise's target minimum when blank. Null when the exercise isn't
 * timed, the text is invalid, or the row is blank without a target (W3-15).
 */
export function holdDuration(entry: LocalExercise, set: LocalSet): number | null {
  if (entry.metric_type !== "duration") return null;
  const parsed = parseCount(set.duration);
  if (!parsed.ok) return null;
  if (parsed.value === null) {
    return entry.target?.unit === "seconds" ? entry.target.min : null;
  }
  if (parsed.value < 1 || parsed.value > MAX_DURATION_SEC) return null;
  return parsed.value;
}

/**
 * Whether `▶` is off for a timed row: checked, locked, invalid/missing seconds,
 * rest bar showing, or another hold actively running (W3-15).
 */
export function isHoldButtonDisabled(
  entry: LocalExercise,
  set: LocalSet,
  state: { locked: boolean; restShowing: boolean; holdRunning: boolean },
): boolean {
  return (
    set.done ||
    state.locked ||
    state.restShowing ||
    state.holdRunning ||
    holdDuration(entry, set) === null
  );
}

/** Builds a hold timer with fixed stage end instants from `now`. */
export function createHoldTimer(
  params: {
    exercise_key: string;
    set_key: string;
    exercise_label: string;
    timing: TimingConvention;
    duration_sec: number;
  },
  now: number,
): HoldTimer {
  const prepEnd = now + HOLD_PREP_SEC * 1000;
  const firstHoldEnd = prepEnd + params.duration_sec * 1000;
  const stages: HoldStage[] =
    params.timing === "per_side"
      ? [
          { kind: "prep", label: "Get ready", duration_sec: HOLD_PREP_SEC, ends_at: prepEnd },
          { kind: "side_1", label: "Side 1", duration_sec: params.duration_sec, ends_at: firstHoldEnd },
          {
            kind: "switch",
            label: "Switch sides",
            duration_sec: HOLD_SWITCH_SEC,
            ends_at: firstHoldEnd + HOLD_SWITCH_SEC * 1000,
          },
          {
            kind: "side_2",
            label: "Side 2",
            duration_sec: params.duration_sec,
            ends_at: firstHoldEnd + (HOLD_SWITCH_SEC + params.duration_sec) * 1000,
          },
        ]
      : [
          { kind: "prep", label: "Get ready", duration_sec: HOLD_PREP_SEC, ends_at: prepEnd },
          { kind: "hold", label: "Hold", duration_sec: params.duration_sec, ends_at: firstHoldEnd },
        ];
  return {
    ...params,
    started_at: now,
    stages,
    interrupted: false,
  };
}

/** Current phase and remaining seconds in the current stage at `now`. */
export function holdPhase(timer: HoldTimer, now: number): HoldPhase {
  if (timer.interrupted) return { status: "interrupted" };
  for (const stage of timer.stages) {
    if (now < stage.ends_at) {
      const remaining_sec = Math.min(stage.duration_sec, Math.max(0, (stage.ends_at - now) / 1000));
      return { status: "running", stage, remaining_sec };
    }
  }
  return { status: "done" };
}

/**
 * Whether `hold` still belongs to a live, unchecked timed row with no rest bar
 * or lock taking over (W3-16). False means the hold ends without filling anything.
 */
export function holdStillValid(hold: HoldTimer, draft: LocalDraft, locked: boolean): boolean {
  if (locked || draft.timer !== null) return false;
  const entry = draft.exercises.find((e) => e.key === hold.exercise_key);
  if (!entry || entry.metric_type !== "duration") return false;
  const set = entry.sets.find((s) => s.key === hold.set_key);
  return set !== undefined && !set.done;
}

/** Vibration cue on each stage change and completion (W3-15); null for initial prep. */
export function holdVibration(cue: HoldStageKind | "done"): number | number[] | null {
  switch (cue) {
    case "prep":
      return null;
    case "hold":
    case "side_1":
    case "side_2":
      return 200;
    case "switch":
      return [150, 100, 150];
    case "done":
      return [200, 100, 200];
  }
}

/** Whether a running stage is an active hold rather than a prep or switch pause. */
export function isActiveHoldStage(kind: HoldStageKind): boolean {
  return kind === "hold" || kind === "side_1" || kind === "side_2";
}
