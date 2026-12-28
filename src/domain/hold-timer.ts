// Timed holds (#48, #91, ADR-013). Pure functions; the timer lives only on
// screen (never in localStorage). Only taps and an interruption change its
// state: getting ready, the countdown and overtime follow from when the side
// began.

import { parseCount } from "./decimal.ts";
import type { LocalDraft, LocalExercise, LocalSet } from "./draft.ts";
import type { TimingConvention } from "./types.ts";
import { MAX_DURATION_SEC } from "./validate.ts";

/** Lead-in before each side starts, in seconds (W3-15). */
export const HOLD_PREP_SEC = 5;
/** How often the bar steps while a side runs; a whole number of steps makes a second. */
export const HOLD_TICK_MS = 200;

export interface HoldTimer {
  exercise_key: string;
  set_key: string;
  exercise_label: string;
  timing: TimingConvention;
  /** Seconds to count down from (per side when `timing === "per_side"`). */
  duration_sec: number;
  /** UTC milliseconds when this side's hold begins, after its lead-in; null while side 2 waits for its tap. */
  begins_at: number | null;
  /** Whole seconds side 1 of two was held, once stopped: from then on the hold is at side 2. */
  side_1_sec: number | null;
  /** True once leaving the app or locking the screen ended a running side. */
  interrupted: boolean;
}

export type HoldPhase =
  /** Get ready: seconds left of the lead-in. */
  | { status: "prep"; left_sec: number }
  /** Whole seconds left on the bar, and the same with its fraction for the progress line. */
  | { status: "countdown"; left_sec: number; exact_left_sec: number }
  /** Whole seconds past the set time. */
  | { status: "overtime"; over_sec: number }
  /** Side 1 is in; side 2 waits for a tap, without a time limit. */
  | { status: "waiting"; side_1_sec: number }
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
 * rest bar showing, or a hold that isn't over (W3-15).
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

/** Starts a hold at `now` with the lead-in of its first (or only) side. */
export function createHoldTimer(
  params: Pick<HoldTimer, "exercise_key" | "set_key" | "exercise_label" | "timing" | "duration_sec">,
  now: number,
): HoldTimer {
  return {
    ...params,
    begins_at: now + HOLD_PREP_SEC * 1000,
    side_1_sec: null,
    interrupted: false,
  };
}

/**
 * Whole seconds this side was held at `sample`: what the bar's digits show and
 * what `Stop` saves, so the two can't differ when both get the same sample.
 */
export function heldSeconds(hold: HoldTimer, sample: number): number {
  if (hold.begins_at === null) return 0;
  return Math.min(MAX_DURATION_SEC, Math.max(0, Math.floor((sample - hold.begins_at) / 1000)));
}

/** What the bar shows at `sample`. */
export function holdPhase(hold: HoldTimer, sample: number): HoldPhase {
  if (hold.interrupted) return { status: "interrupted" };
  if (hold.begins_at === null) return { status: "waiting", side_1_sec: hold.side_1_sec ?? 0 };
  const exact = (sample - hold.begins_at) / 1000;
  if (exact < 0) return { status: "prep", left_sec: Math.min(HOLD_PREP_SEC, -exact) };
  const held = heldSeconds(hold, sample);
  if (held >= hold.duration_sec) return { status: "overtime", over_sec: held - hold.duration_sec };
  return { status: "countdown", left_sec: hold.duration_sec - held, exact_left_sec: hold.duration_sec - exact };
}

/** Milliseconds from `now` to the bar's next step, in line with this side's whole seconds, so none shows late. */
export function untilHoldTick(begins_at: number, now: number): number {
  const into = (now - begins_at) % HOLD_TICK_MS;
  return HOLD_TICK_MS - (into < 0 ? into + HOLD_TICK_MS : into);
}

/** Side 2 waits for its tap, with side 1's time kept. */
function waitForSecondSide(hold: HoldTimer, side_1_sec: number): HoldTimer {
  return { ...hold, begins_at: null, side_1_sec, interrupted: false };
}

/**
 * `Cancel` and `Close`: saves nothing, whatever the time. From side 2's
 * lead-in it goes back to waiting, so a mistaken tap can't lose side 1.
 * Null means the hold is gone.
 */
export function cancelHold(hold: HoldTimer): HoldTimer | null {
  return hold.begins_at !== null && hold.side_1_sec !== null ? waitForSecondSide(hold, hold.side_1_sec) : null;
}

/**
 * `Stop` at the sample the bar shows. Ends side 1 of two, or the whole hold
 * with the seconds to save: the shorter side, so that a record was held on
 * both. Under a second there is nothing valid to save, so it only cancels.
 */
export function stopHold(
  hold: HoldTimer,
  sample: number,
): { hold: HoldTimer | null; save_sec: null } | { hold: null; save_sec: number } {
  // Not running: a button from an older render, which has nothing to stop.
  if (!isHoldTicking(hold)) return { hold, save_sec: null };
  const held = heldSeconds(hold, sample);
  if (held < 1) return { hold: cancelHold(hold), save_sec: null };
  if (hold.timing === "per_side" && hold.side_1_sec === null) {
    return { hold: waitForSecondSide(hold, held), save_sec: null };
  }
  return { hold: null, save_sec: hold.side_1_sec === null ? held : Math.min(hold.side_1_sec, held) };
}

/** The tap on `Side 2`: its lead-in starts at `now`. */
export function startSecondSide(hold: HoldTimer, now: number): HoldTimer {
  if (hold.side_1_sec === null || hold.begins_at !== null) return hold;
  return { ...hold, begins_at: now + HOLD_PREP_SEC * 1000, interrupted: false };
}

/**
 * Leaving the app or locking the screen. A running side ends without a time;
 * side 1's time stays for a second try at side 2. Waiting isn't running.
 */
export function interruptHold(hold: HoldTimer): HoldTimer {
  if (hold.interrupted || hold.begins_at === null) return hold;
  return { ...hold, begins_at: null, interrupted: true };
}

/** A side is getting ready, counting down or in overtime. */
export function isHoldTicking(hold: HoldTimer): boolean {
  return hold.begins_at !== null && !hold.interrupted;
}

/** The hold still has something to stop or go on with, so no other may start. */
export function isHoldOpen(hold: HoldTimer): boolean {
  return !hold.interrupted || hold.side_1_sec !== null;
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

/** Vibration when a side starts and, longer, when it reaches zero. Nothing on a tap. */
export function holdVibration(status: HoldPhase["status"]): number | number[] | null {
  if (status === "countdown") return 200;
  if (status === "overtime") return [200, 100, 200];
  return null;
}
