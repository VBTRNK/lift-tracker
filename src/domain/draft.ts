// The workout being logged (private plan §4 "Active workout", "Recovery",
// "Finish"; ADR-008, ADR-013). Pure functions: the logger keeps this state in
// owner-scoped localStorage and changes it only through `applyDraftAction`.
// Values are kept as typed text, so a half-typed "7," survives a refresh;
// they become numbers only when compared or finished.

import { loadKey, parseCount, parseDecimal } from "./decimal.ts";
import { catalogueDefinition, unitLabelFor, type ExerciseDefinition } from "./exercises.ts";
import { isSecondsPerSet, recentWorkouts, type RecentWorkout } from "./finish-estimate.ts";
import { formatDecimal, formatLoad } from "./format.ts";
import { compareByStart } from "./history.ts";
import { previousFor, type PreviousPerformance } from "./previous.ts";
import { repeatCustom } from "./rotation.ts";
import {
  DEFAULT_REST_SEC,
  MAX_REST_SEC,
  MIN_REST_SEC,
  REST_STEP_SEC,
  slotExerciseDefinition,
  type Routine,
  type RoutineSlot,
  type Target,
} from "./routines.ts";
import type {
  DraftExercise,
  ExerciseEntry,
  HomeWorkoutSummary,
  LoggedSet,
  RoutineKey,
  TimingConvention,
  Workout,
  WorkoutOrigin,
} from "./types.ts";
import {
  MAX_DURATION_SEC,
  MAX_LOAD_KG,
  MAX_NOTE_LENGTH,
  MAX_REPS,
  validateWorkout,
} from "./validate.ts";

export const DRAFT_VERSION = 1;
export { DEFAULT_REST_SEC, MAX_REST_SEC, MIN_REST_SEC, REST_STEP_SEC };
/** What the timer's +15 s and −15 s buttons move it by. */
export const TIMER_STEP_SEC = 15;

export interface LocalSet {
  /** Stable within the draft, for React keys and undo. */
  key: string;
  is_warmup: boolean;
  done: boolean;
  /** Typed text, "" when blank. Only the fields of the exercise's metric are used. */
  weight: string;
  reps: string;
  duration: string;
  /**
   * True while a checked working set is still missing valid values, so filling
   * them in applies the rest-timer rule once without re-triggering on later
   * edits of an already-complete row (ADR-013). Absent on legacy v1 drafts
   * saved before this flag existed; omitting it conservatively treats a
   * resumed checked invalid row as not awaiting rest.
   */
  rest_pending?: boolean;
}

interface LocalExerciseBase {
  key: string;
  exercise_id: string;
  label: string;
  unit_label: string;
  /** The routine's target, or null for an added exercise. */
  target: Target | null;
  rest_sec: number;
  /** The exercise a one-off Replace put this one in for; presets only (#45, ADR-014). */
  substitute_for?: string;
  sets: LocalSet[];
  /**
   * Row key of the working set currently driving set-1 load cascade (#29,
   * ADR-013). Present only on load-bearing exercises while `load_followers` is
   * non-empty (undefined temporarily when that source row is removed so Undo
   * can restore it or the new first working set can claim it). Absent on
   * legacy v1 drafts.
   */
  load_source?: string;
  /**
   * Row keys of untouched working sets that follow set 1's load until manually
   * edited or cleared (#29, ADR-013). Derived before edits; absent on legacy
   * v1 drafts so ambiguous legacy prefills are conservatively preserved.
   */
  load_followers?: string[];
}

export type LocalExercise =
  | (LocalExerciseBase & { metric_type: "weight_reps" | "bw_plus" })
  | (LocalExerciseBase & { metric_type: "duration"; timing: TimingConvention });

/** One countdown; the deadline is an instant, so a reload recomputes it. */
export interface RestTimer {
  /** UTC milliseconds. */
  ends_at: number;
  /**
   * Progress-bar display maximum in seconds (F15). Initialized from the
   * exercise's rest_sec, raised on active overshoot, reset on post-expiry
   * restart, and retained on decreases.
   */
  duration_sec: number;
  /** The exercise whose set started it, for the pinned bar's label. */
  exercise_label?: string;
}

export type LocalDraft = WorkoutOrigin & {
  version: typeof DRAFT_VERSION;
  id: string;
  /**
   * Counts the draft's stored writes. A tab writes only over the revision it
   * last stored, so a stale tab can't replace a newer draft (ADR-013).
   */
  rev: number;
  started_at: string;
  title: string;
  note: string;
  exercises: LocalExercise[];
  /**
   * False on the first prescribed session of a routine: loads start blank and
   * nothing is adopted from older or imported history (D2).
   */
  prefill: boolean;
  timer: RestTimer | null;
  /** The frozen finish (B9). While set, the draft can't be edited. */
  submission: Workout | null;
  /**
   * Revision of the routine template when this preset draft started (`0` for
   * built-in defaults; omitted on custom drafts, #33 R1-3). Dropped silently
   * if malformed on read so a prompt hint can never make a draft unreadable
   * (R2-N5).
   */
  template_revision?: number;
  /**
   * What one set takes without its rest, from the routine's latest workouts at
   * Start (#47). Absent when they can't tell. Dropped silently if malformed.
   */
  sec_per_set?: number;
  /** Last removal Undo can restore (single durable slot, ADR-013). */
  undo: Removal | null;
  /** The last Replace, while Undo can take it back; never beside `undo` (#45, ADR-013). */
  replaced?: Replacement;
};

/** A draft without its ID, start time, revision or Undo, built on the server for Start. */
export type DraftTemplate = Omit<LocalDraft, "id" | "started_at" | "rev" | "undo" | "replaced">;

export interface Replacement {
  /** The substitute's key. */
  key: string;
  /** The card it replaced, whole. */
  original: LocalExercise;
  /**
   * The draft revision this belongs to. An older version of the app keeps the
   * field but not this in step, so what it changed can't be undone by mistake.
   */
  rev: number;
}

export type Removal =
  | {
      kind: "set";
      exercise_key: string;
      index: number;
      set: LocalSet;
      /** Cascade role the removed set held on its exercise, for Undo recovery (#29). */
      load_role?: "source" | "follower";
      /** Bound `load_source` key at removal time when `load_role === "follower"`. */
      load_source_key?: string;
    }
  | { kind: "exercise"; index: number; exercise: LocalExercise };

export type DraftAction =
  | { type: "set_value"; exercise: string; set: string; field: "weight" | "reps" | "duration"; text: string }
  | { type: "toggle_done"; exercise: string; set: string }
  /** The last `Stop` of a timed hold: its seconds, and the set checked, in one change (#91). */
  | { type: "hold_done"; exercise: string; set: string; seconds: number }
  | { type: "toggle_warmup"; exercise: string; set: string }
  | { type: "add_set"; exercise: string }
  | { type: "remove_set"; exercise: string; set: string }
  /** A catalogue or custom exercise (ADR-014), with one row. */
  | { type: "add_exercise"; exercise: ExerciseDefinition; previous: PreviousPerformance | null; rest_sec?: number }
  /** The rest after this exercise's sets; the running countdown keeps its time. */
  | { type: "set_rest"; exercise: string; rest_sec: number }
  | { type: "remove_exercise"; exercise: string }
  /** One place up (-1) or down (1). */
  | { type: "move_exercise"; exercise: string; by: -1 | 1 }
  /** Another exercise in the same place, while none of its sets is checked. */
  | {
      type: "replace_exercise";
      exercise: string;
      substitute: ExerciseDefinition;
      previous: PreviousPerformance | null;
      rest_sec?: number;
    }
  | { type: "undo" }
  | { type: "dismiss_undo" }
  | { type: "set_note"; text: string }
  /** The running countdown only; the exercise's own rest is `set_rest` (#90). */
  | { type: "timer_adjust"; delta_sec: number }
  | { type: "timer_skip" }
  /** Freezes a finish built with `buildSubmission`. */
  | { type: "submit"; workout: Workout }
  /** Never sent, or refused for good by the server: back to editing, unchanged. */
  | { type: "unlock" };

export interface ActionContext {
  /** UTC milliseconds. */
  now: number;
  newKey: () => string;
}

// ---------------------------------------------------------------------------
// Building a draft

function blankSet(key: string): LocalSet {
  return { key, is_warmup: false, done: false, weight: "", reps: "", duration: "" };
}

/**
 * Prefill for one row from the last performance: position by position, so a
 * session's own mix of loads carries over. A row beyond the last performance
 * takes its last set's load and leaves reps blank (ADR-013).
 */
function prefilledSet(
  key: string,
  metric: LocalExercise["metric_type"],
  previous: PreviousPerformance | null,
  index: number,
): LocalSet {
  const set = blankSet(key);
  if (!previous || previous.sets.length === 0) return set;
  const same: LoggedSet | undefined = previous.sets[index];
  if (metric === "duration") {
    if (same?.duration_sec != null) set.duration = String(same.duration_sec);
    return set;
  }
  const load = (same ?? previous.sets[previous.sets.length - 1]).weight_kg;
  if (load !== null) set.weight = formatDecimal(load);
  if (same?.reps != null) set.reps = String(same.reps);
  return set;
}

/**
 * Initial set-1 load cascade linkage derived before edits (#29, ADR-013):
 * blank sets and uniformly prefilled working sets link later working rows to
 * the first working set; mixed prefilled sequences (e.g. 20 / 20 / 15) stay
 * unlinked as a group, and timed holds never cascade.
 */
function initialLoadCascade(
  metric: LocalExercise["metric_type"],
  sets: readonly LocalSet[],
): { load_source?: string; load_followers?: string[] } {
  if (metric === "duration") return {};
  const working = sets.filter((set) => !set.is_warmup && !set.done);
  if (working.length < 2) return {};
  const [first, ...rest] = working;
  const parsed = working.map((set) => parseDecimal(set.weight));
  if (parsed.some((item) => !item.ok)) return {};
  const values = parsed.map((item) => (item.ok ? item.value : null));
  const firstLoad = values[0];
  const nonBlankKeys = new Set(values.filter((value): value is number => value !== null).map(loadKey));
  const uniformOrBlank = nonBlankKeys.size === 0 || (nonBlankKeys.size === 1 && firstLoad !== null);
  if (!uniformOrBlank) return {};
  return {
    load_source: first.key,
    load_followers: rest.map((set) => set.key),
  };
}

function exerciseFrom(
  key: string,
  entry: ExerciseDefinition,
  rows: number,
  previous: PreviousPerformance | null,
  plan: { target: Target | null; rest_sec: number },
): LocalExercise {
  const base = {
    key,
    exercise_id: entry.id,
    label: entry.label,
    unit_label: entry.unit_label,
    target: plan.target,
    rest_sec: plan.rest_sec,
  };
  const sets = Array.from({ length: rows }, (_, i) =>
    prefilledSet(`${key}s${i}`, entry.metric_type, previous, i),
  );
  const cascade = initialLoadCascade(entry.metric_type, sets);
  return entry.metric_type === "duration"
    ? { ...base, metric_type: "duration", timing: entry.timing, sets }
    : { ...base, metric_type: entry.metric_type, sets, ...cascade };
}

function definition(slot: RoutineSlot, id: string): ExerciseDefinition {
  const entry = slotExerciseDefinition(slot, id);
  if (!entry) throw new Error(`Unknown exercise in routine slot ${slot.slot}: ${id}`);
  return entry;
}

/** A slot with variants to choose from, as Home offers it. */
export interface SlotChoice {
  slot: string;
  label: string;
  options: { id: string; label: string }[];
  /** The variant the latest finished session of this routine used, if any. */
  remembered: string | null;
  /** That session did another exercise in its place, once (#45). */
  substituted?: true;
  /** Nothing is preselected until the first choice. */
  ask_first: boolean;
}

/**
 * What Home needs to start Workout A or B without the history: whether it
 * prefills, each variant's Previous, and the variant choices. Serializable.
 */
export interface PresetPlan {
  routine_key: RoutineKey;
  /**
   * False on the first prescribed session of the routine (no earlier
   * finished workout of it): loads start blank (D2).
   */
  prefill: boolean;
  /** Each variant's last performance of any source; empty without prefill. */
  previous: Record<string, PreviousPerformance | null>;
  choices: SlotChoice[];
  /** The routine's latest workouts, for the estimated finish (#47); absent in older copies on the phone. */
  recent?: RecentWorkout[];
}

/**
 * The variant the latest finished session of `routine` used in this slot. A
 * substitute counts as the exercise it stood in for (ADR-014).
 */
function rememberedVariant(
  history: readonly HomeWorkoutSummary[],
  routine: Routine,
  slot: RoutineSlot,
): Pick<SlotChoice, "remembered" | "substituted"> {
  let latest: HomeWorkoutSummary | null = null;
  let chosen: Pick<SlotChoice, "remembered" | "substituted"> = { remembered: null };
  for (const workout of history) {
    if (workout.source !== "preset" || workout.routine_key !== routine.key) continue;
    const used = workout.exercises.find((entry) =>
      slot.exercise_ids.includes(entry.substitute_for ?? entry.exercise_id),
    );
    if (!used) continue;
    if (latest === null || compareByStart(workout, latest) > 0) {
      latest = workout;
      chosen = used.substitute_for ? { remembered: used.substitute_for, substituted: true } : { remembered: used.exercise_id };
    }
  }
  return chosen;
}

export function presetPlan(routine: Routine, history: readonly HomeWorkoutSummary[]): PresetPlan {
  const prefill = history.some(
    (workout) => workout.source === "preset" && workout.routine_key === routine.key,
  );
  const previous: Record<string, PreviousPerformance | null> = {};
  if (prefill) {
    for (const slot of routine.slots) {
      for (const id of slot.exercise_ids) previous[id] = previousFor(history, id);
    }
  }
  const choices = routine.slots.flatMap((slot): SlotChoice[] =>
    slot.exercise_ids.length > 1
      ? [
          {
            slot: slot.slot,
            label: slot.choice?.label ?? `Slot ${slot.slot}`,
            options: slot.exercise_ids.map((id) => ({ id, label: definition(slot, id).label })),
            ...rememberedVariant(history, routine, slot),
            ask_first: slot.choice?.ask_first === true,
          },
        ]
      : [],
  );
  return { routine_key: routine.key, prefill, previous, choices, recent: recentWorkouts(history, routine.key) };
}

/** The variant each slot starts with: the owner's pick, else the remembered one, else the first. */
export function chosenVariants(plan: PresetPlan, picked: Readonly<Record<string, string>>): Record<string, string | null> {
  const result: Record<string, string | null> = {};
  for (const choice of plan.choices) {
    const pick = picked[choice.slot];
    const valid = (id: string | null | undefined): id is string =>
      typeof id === "string" && choice.options.some((option) => option.id === id);
    result[choice.slot] = valid(pick)
      ? pick
      : valid(choice.remembered)
        ? choice.remembered
        : choice.ask_first
          ? null
          : choice.options[0].id;
  }
  return result;
}

/** The choices that still need the owner: asked on the first session, and not picked. */
export function missingChoices(plan: PresetPlan, picked: Readonly<Record<string, string>>): SlotChoice[] {
  const chosen = chosenVariants(plan, picked);
  return plan.choices.filter((choice) => chosen[choice.slot] === null);
}

/**
 * Workout A or B as a new draft's content. The routine fixes the rows; the
 * first prescribed session starts blank, and later ones prefill from each
 * variant's last performance of any source (B5). Null while a choice the
 * owner must make is missing.
 */
export function templateFromPlan(
  routine: Routine,
  plan: PresetPlan,
  picked: Readonly<Record<string, string>> = {},
  templateRevision?: number,
): DraftTemplate | null {
  if (plan.routine_key !== routine.key) throw new Error("The plan is for another routine");
  const chosen = chosenVariants(plan, picked);
  const ids: string[] = [];
  for (const slot of routine.slots) {
    const id = slot.exercise_ids.length > 1 ? chosen[slot.slot] : slot.exercise_ids[0];
    if (!id) return null;
    ids.push(id);
  }
  const hasRevision =
    typeof templateRevision === "number" && Number.isInteger(templateRevision) && templateRevision >= 0;
  return {
    version: DRAFT_VERSION,
    source: "preset",
    routine_key: routine.key,
    import_key: null,
    title: routine.title,
    note: "",
    prefill: plan.prefill,
    timer: null,
    submission: null,
    ...(hasRevision ? { template_revision: templateRevision } : {}),
    exercises: routine.slots.map((slot, i) => {
      const previous = plan.prefill ? (plan.previous[ids[i]] ?? null) : null;
      return exerciseFrom(`e${i}`, definition(slot, ids[i]), slot.sets, previous, {
        target: slot.target,
        rest_sec: slot.rest_sec,
      });
    }),
  };
}

/** `templateFromPlan` from the history; throws while a required choice is missing. */
export function presetTemplate(
  routine: Routine,
  history: readonly HomeWorkoutSummary[],
  picked: Readonly<Record<string, string>> = {},
): DraftTemplate {
  const template = templateFromPlan(routine, presetPlan(routine, history), picked);
  if (!template) throw new Error(`Choose the variants first: ${routine.key}`);
  return template;
}

/** A custom workout: a title and no exercises yet (§4 "Custom"). */
export function customTemplate(title: string): DraftTemplate {
  return {
    version: DRAFT_VERSION,
    source: "custom",
    routine_key: null,
    import_key: null,
    title: title.trim(),
    note: "",
    // Added exercises prefill from their last performance; D2 is about A and B.
    prefill: true,
    timer: null,
    submission: null,
    exercises: [],
  };
}

/** Logged exercises as draft rows, their values as typed text, all checked or all unchecked. */
function rowsFromLogged(exercises: readonly ExerciseEntry[], done: boolean): LocalExercise[] {
  return exercises.map((entry, i): LocalExercise => {
    const key = `e${i}`;
    const timing = entry.metric_type === "duration" ? entry.timing : undefined;
    const sets: LocalSet[] = entry.sets.map((set, j) => ({
      key: `${key}s${j}`,
      is_warmup: set.is_warmup,
      done,
      weight: set.weight_kg === null ? "" : formatDecimal(set.weight_kg),
      reps: set.reps === null ? "" : String(set.reps),
      duration: set.duration_sec === null ? "" : String(set.duration_sec),
    }));
    const base = {
      key,
      exercise_id: entry.exercise_id,
      label: entry.label,
      unit_label: catalogueDefinition(entry.exercise_id)?.unit_label ?? unitLabelFor(entry.metric_type, timing),
      target: null,
      rest_sec: DEFAULT_REST_SEC,
      ...(entry.substitute_for !== undefined ? { substitute_for: entry.substitute_for } : {}),
      sets,
    };
    if (entry.metric_type === "duration") {
      return { ...base, metric_type: "duration", timing: entry.timing };
    }
    return {
      ...base,
      metric_type: entry.metric_type,
      ...initialLoadCascade(entry.metric_type, sets),
    };
  });
}

/**
 * A finished custom session again (§4 "Custom", S1's `repeatCustom`): its
 * title, exercise order, set counts, warm-up flags and values, every row
 * unchecked and editable. The note and exercises without sets are left out,
 * and the original is not touched. The caller gives it a new ID and start.
 */
export function repeatTemplate(original: Workout): DraftTemplate {
  const copy = repeatCustom(original, original.id, original.started_at);
  return { ...customTemplate(copy.title), exercises: rowsFromLogged(copy.exercises, false) };
}

/**
 * A finished workout on the edit screen (#34): held in memory only, never
 * stored as this device's draft. Its rows are checked, see `applyEditAction`.
 */
export function editDraft(workout: Workout): LocalDraft {
  return {
    ...customTemplate(workout.title),
    source: workout.source,
    routine_key: workout.routine_key,
    import_key: workout.import_key,
    // Added exercises start blank: Previous belongs to the logger.
    prefill: false,
    note: workout.note ?? "",
    exercises: rowsFromLogged(workout.exercises, true),
    id: workout.id,
    started_at: workout.started_at,
    rev: 0,
    undo: null,
  } as LocalDraft;
}

export function createDraft(template: DraftTemplate, id: string, startedAt: string): LocalDraft {
  return { ...structuredClone(template), id, started_at: startedAt, rev: 0, undo: null } as LocalDraft;
}

/** A rest within bounds, on the 15 s grid. */
export function clampRest(seconds: number): number {
  if (!Number.isFinite(seconds)) return DEFAULT_REST_SEC;
  const stepped = Math.round(seconds / REST_STEP_SEC) * REST_STEP_SEC;
  return Math.min(MAX_REST_SEC, Math.max(MIN_REST_SEC, stepped));
}

/** The owner's remembered rest per exercise on this device, over the routine's. */
export function applyRestDefaults(
  template: DraftTemplate,
  defaults: Readonly<Record<string, number>>,
): DraftTemplate {
  return {
    ...template,
    exercises: template.exercises.map((entry) => {
      const rest = defaults[entry.exercise_id];
      return rest === undefined ? entry : { ...entry, rest_sec: clampRest(rest) };
    }),
  };
}

// ---------------------------------------------------------------------------
// Reading a draft

/** The draft's sets as numbers, for live feedback. Text that doesn't parse is blank. */
export function toDraftExercises(draft: LocalDraft): DraftExercise[] {
  return draft.exercises.map((entry) => {
    const sets = entry.sets.map((set) => {
      const timed = entry.metric_type === "duration";
      return {
        weight_kg: timed ? null : numberOrNull(parseDecimal(set.weight)),
        reps: timed ? null : numberOrNull(parseCount(set.reps)),
        duration_sec: timed ? numberOrNull(parseCount(set.duration)) : null,
        is_warmup: set.is_warmup,
        done: set.done,
      };
    });
    return entry.metric_type === "duration"
      ? { exercise_id: entry.exercise_id, label: entry.label, metric_type: "duration", timing: entry.timing, sets }
      : { exercise_id: entry.exercise_id, label: entry.label, metric_type: entry.metric_type, sets };
  });
}

function numberOrNull(parsed: ReturnType<typeof parseDecimal>): number | null {
  return parsed.ok ? parsed.value : null;
}

/** A field whose text isn't a number, shown while typing. */
export function fieldProblem(
  metric: LocalExercise["metric_type"],
  field: "weight" | "reps" | "duration",
  text: string,
): string | null {
  if (field === "weight") {
    const parsed = parseDecimal(text);
    if (!parsed.ok) return "Use a number like 7,5";
    if (parsed.value === null) return null;
    if (metric === "weight_reps" && parsed.value < 0) return "Can't be negative";
    if (Math.abs(parsed.value) > MAX_LOAD_KG) return `At most ${MAX_LOAD_KG} kg`;
    return null;
  }
  const parsed = parseCount(text);
  if (!parsed.ok) return "Whole number";
  const max = field === "duration" ? MAX_DURATION_SEC : MAX_REPS;
  if (parsed.value !== null && parsed.value > max) return `At most ${max}`;
  return null;
}

/** Why a checked row can't be saved, or null when it can. */
export function doneRowProblem(entry: LocalExercise, set: LocalSet): string | null {
  if (entry.metric_type === "duration") {
    const parsed = parseCount(set.duration);
    if (!parsed.ok || parsed.value === null || parsed.value < 1) return "Enter the seconds";
    return fieldProblem("duration", "duration", set.duration);
  }
  const load = parseDecimal(set.weight);
  if (load.ok && load.value === null) {
    return entry.metric_type === "bw_plus" ? "Enter the load, 0 for BW" : "Enter the load";
  }
  const loadProblem = fieldProblem(entry.metric_type, "weight", set.weight);
  if (loadProblem) return loadProblem;
  const reps = parseCount(set.reps);
  if (!reps.ok || reps.value === null || reps.value < 1) return "Enter the reps";
  return fieldProblem(entry.metric_type, "reps", set.reps);
}

const PARTIAL_LOAD_WITH_DIGITS = /^([+-]?)(\d+)[.,]$/;

/**
 * Whether `text` is a mid-entry partial decimal or sign prefix for a load
 * input (`"7,"`, `"7."`, `"+"`, `"+7,"`, `"+7."`; plus `"-"`, `"-7,"`,
 * `"-7."` on `bw_plus`). Never applies to reps or seconds (#55).
 */
export function isPartialLoad(metric: LocalExercise["metric_type"], text: string): boolean {
  if (metric === "duration") return false;
  const trimmed = text.trim();
  if (trimmed === "") return false;
  if (trimmed === "+") return true;
  if (trimmed === "-") return metric === "bw_plus";
  const match = PARTIAL_LOAD_WITH_DIGITS.exec(trimmed);
  if (!match) return false;
  const [, sign, whole] = match;
  if (metric === "weight_reps" && sign === "-") return false;
  const num = Number(whole);
  return Number.isSafeInteger(num) && num <= MAX_LOAD_KG;
}

/** Committed problem on a set's load field (including blank when checked). */
export function loadFieldProblem(entry: LocalExercise, set: LocalSet): string | null {
  if (entry.metric_type === "duration") return null;
  const raw = fieldProblem(entry.metric_type, "weight", set.weight);
  if (raw !== null) return raw;
  if (set.done) {
    const parsed = parseDecimal(set.weight);
    if (parsed.ok && parsed.value === null) {
      return entry.metric_type === "bw_plus" ? "Enter the load, 0 for BW" : "Enter the load";
    }
  }
  return null;
}

/** Committed problem on a set's reps or seconds field (including blank/0 when checked). */
export function countFieldProblem(entry: LocalExercise, set: LocalSet): string | null {
  const timed = entry.metric_type === "duration";
  const field = timed ? "duration" : "reps";
  const text = timed ? set.duration : set.reps;
  const raw = fieldProblem(entry.metric_type, field, text);
  if (raw !== null) return raw;
  if (set.done) {
    const parsed = parseCount(text);
    if (!parsed.ok || parsed.value === null || parsed.value < 1) {
      return timed ? "Enter the seconds" : "Enter the reps";
    }
  }
  return null;
}

export interface SetRowState {
  /** True row status for styling and Done toggle (never turned valid by visual deferral). */
  status: "unchecked" | "valid_done" | "invalid_done";
  /** Whether the load input should show an invalid border (`aria-invalid`). */
  loadInvalid: boolean;
  /** Whether the reps or seconds input should show an invalid border (`aria-invalid`). */
  countInvalid: boolean;
  /** Single visible problem message under the row, or null. */
  problem: string | null;
  /** True when a focused partial load's error border and line are visually suppressed. */
  loadDeferred: boolean;
}

export interface PartialLoadDeferralState {
  locked: boolean;
  focused: boolean;
  revealedByDone: boolean;
  revealedAtFinish: number;
  finishAttempt: number;
}

/**
 * Whether a row's focused load input should visually defer a partial-load
 * error (#55): active while unlocked and focused until blur, Done, or a newer
 * Finish attempt; re-arms when the next load edit resets those markers.
 */
export function shouldDeferPartialLoad(state: PartialLoadDeferralState): boolean {
  return (
    !state.locked &&
    state.focused &&
    !state.revealedByDone &&
    state.revealedAtFinish === state.finishAttempt
  );
}

/**
 * Computes visual validation state for one set row (#55). Partial-load
 * deferral suppresses only the load field's error border and line while
 * focused, leaving true checked validity and any other field's errors intact.
 */
export function setRowState(
  entry: LocalExercise,
  set: LocalSet,
  options: { deferPartialLoad?: boolean } = {},
): SetRowState {
  const loadProblem = loadFieldProblem(entry, set);
  const countProblem = countFieldProblem(entry, set);
  const trueDoneInvalid = set.done && doneRowProblem(entry, set) !== null;
  const status: SetRowState["status"] = !set.done
    ? "unchecked"
    : trueDoneInvalid
      ? "invalid_done"
      : "valid_done";
  const loadDeferred =
    options.deferPartialLoad === true &&
    loadProblem !== null &&
    isPartialLoad(entry.metric_type, set.weight);
  const visibleLoadProblem = loadDeferred ? null : loadProblem;
  return {
    status,
    loadInvalid: visibleLoadProblem !== null,
    countInvalid: countProblem !== null,
    problem: visibleLoadProblem ?? countProblem,
    loadDeferred,
  };
}

/** Every currently present checked set in the draft that cannot be saved (#55). */
export function checkedRowProblems(draft: LocalDraft): FinishProblem[] {
  const problems: FinishProblem[] = [];
  for (const entry of draft.exercises) {
    for (const set of entry.sets) {
      if (!set.done) continue;
      const message = doneRowProblem(entry, set);
      if (message) problems.push({ exercise_key: entry.key, set_key: set.key, message });
    }
  }
  return problems;
}

/**
 * Whether an exercise card is complete (#28): at least one set exists and
 * every set (warm-ups included) is checked with no validation problem.
 * Distinct from the rest timer's unchecked-working-set check (#27).
 */
export function isExerciseComplete(entry: LocalExercise): boolean {
  return entry.sets.length > 0 && entry.sets.every((set) => set.done && doneRowProblem(entry, set) === null);
}

/**
 * The key of the set to do next, marked on the logger: the first open set of
 * the exercise that is begun but not finished (the lowest one, if there are
 * several), else the first open set from the top. A ticked set is never open,
 * also when its values are missing: it has its own warning.
 */
export function nextSet(exercises: readonly LocalExercise[]): string | null {
  const open = (entry: LocalExercise) => entry.sets.find((set) => !set.done);
  const begun = exercises.filter((entry) => open(entry) && entry.sets.some((set) => set.done));
  const entry = begun.at(-1) ?? exercises.find(open);
  return (entry && open(entry)?.key) ?? null;
}

/**
 * Drops view-local collapse keys for exercises that are gone or no longer
 * complete, plus any exercise whose removed set was just restored via Undo
 * (#28, #56). Keeps collapse strictly manual so an exercise never
 * auto-collapses after being edited or restored.
 */
export function reconcileCollapsed(
  collapsed: ReadonlySet<string>,
  draft: LocalDraft,
  reopenKey: string | null = null,
): ReadonlySet<string> {
  if (collapsed.size === 0) return collapsed;
  const next = new Set<string>();
  for (const entry of draft.exercises) {
    if (entry.key === reopenKey) continue;
    if (collapsed.has(entry.key) && isExerciseComplete(entry)) {
      next.add(entry.key);
    }
  }
  return next.size === collapsed.size ? collapsed : next;
}

/** Toggles one exercise's view-local collapsed state; only complete cards can collapse (#28). */
export function toggleCollapsed(collapsed: ReadonlySet<string>, entry: LocalExercise): ReadonlySet<string> {
  if (collapsed.has(entry.key)) {
    const next = new Set(collapsed);
    next.delete(entry.key);
    return next;
  }
  if (!isExerciseComplete(entry)) return collapsed;
  const next = new Set(collapsed);
  next.add(entry.key);
  return next;
}

/** A working set that counts as done: checked, with valid values. */
function isCompleteWorkingSet(entry: LocalExercise, set: LocalSet): boolean {
  return set.done && !set.is_warmup && doneRowProblem(entry, set) === null;
}

/** Whether this exercise still has an unchecked working set left to do (warm-ups excluded). */
function hasRemainingWorkingSets(entry: LocalExercise): boolean {
  return entry.sets.some((set) => !set.is_warmup && !set.done);
}

function withoutRestPending(set: LocalSet): LocalSet {
  if (set.rest_pending === undefined) return set;
  return {
    key: set.key,
    is_warmup: set.is_warmup,
    done: set.done,
    weight: set.weight,
    reps: set.reps,
    duration: set.duration,
  };
}

export interface DraftSummary {
  title: string;
  started_at: string;
  done_sets: number;
  pending: boolean;
}

export function summarizeDraft(draft: LocalDraft): DraftSummary {
  return {
    title: draft.title,
    started_at: draft.started_at,
    done_sets: draft.exercises.reduce(
      (sum, entry) => sum + entry.sets.filter((set) => set.done).length,
      0,
    ),
    pending: draft.submission !== null,
  };
}

/** What a discard removes from the device, in words for any count. */
export function discardedText(doneSets: number): string {
  if (doneSets === 0) return "The workout, with no checked sets, is deleted from this device.";
  return `The workout and its ${doneSets} checked ${doneSets === 1 ? "set" : "sets"} are deleted from this device.`;
}

/** What goes along when an exercise is removed; null when none of its sets is checked. */
export function removedSetsText(entry: LocalExercise): string | null {
  const done = entry.sets.filter((set) => set.done).length;
  if (done === 0) return null;
  return done === 1 ? "Its checked set goes with it." : `Its ${done} checked sets go with it.`;
}

/** The line under Finish: what it saves. */
export function finishHint(doneSets: number): string {
  if (doneSets === 0) return "Check the sets you did to save them.";
  return `Saves ${doneSets} checked ${doneSets === 1 ? "set" : "sets"}.`;
}

/** Seconds left, clamped to zero. */
export function restRemaining(timer: RestTimer, now: number): number {
  return Math.max(0, (timer.ends_at - now) / 1000);
}

/**
 * Elapsed workout seconds, clamped to zero (#25). Freezes at
 * `draft.submission.ended_at` only when a frozen submission exists (never on
 * a stale tab whose submission is null).
 */
export function workoutElapsed(
  draft: Pick<LocalDraft, "started_at" | "submission">,
  now: number,
): number {
  const started = Date.parse(draft.started_at);
  if (Number.isNaN(started)) return 0;
  const end = draft.submission !== null ? Date.parse(draft.submission.ended_at) : now;
  if (!Number.isFinite(end)) return 0;
  return Math.max(0, (end - started) / 1000);
}

// ---------------------------------------------------------------------------
// Finishing

export interface FinishProblem {
  exercise_key: string | null;
  set_key: string | null;
  message: string;
}

export type BuiltSubmission =
  | { ok: true; workout: Workout }
  | { ok: false; problems: FinishProblem[] };

/**
 * The finished workout for this draft: checked sets only, in order, and only
 * exercises with at least one. A checked row with a missing or invalid value
 * blocks the finish, as does a workout with no checked set (§4 "Finish").
 */
export function buildSubmission(draft: LocalDraft, endedAtMs: number): BuiltSubmission {
  const problems = checkedRowProblems(draft);
  if (problems.length > 0) return { ok: false, problems };
  const exercises: ExerciseEntry[] = [];
  for (const entry of draft.exercises) {
    const sets: LoggedSet[] = [];
    for (const set of entry.sets) {
      if (!set.done) continue;
      const timed = entry.metric_type === "duration";
      sets.push({
        weight_kg: timed ? null : numberOrNull(parseDecimal(set.weight)),
        reps: timed ? null : numberOrNull(parseCount(set.reps)),
        duration_sec: timed ? numberOrNull(parseCount(set.duration)) : null,
        is_warmup: set.is_warmup,
      });
    }
    if (sets.length === 0) continue;
    const base = {
      exercise_id: entry.exercise_id,
      label: entry.label,
      ...(entry.substitute_for !== undefined ? { substitute_for: entry.substitute_for } : {}),
      sets,
    };
    exercises.push(
      entry.metric_type === "duration"
        ? { ...base, metric_type: "duration", timing: entry.timing }
        : { ...base, metric_type: entry.metric_type },
    );
  }
  if (exercises.length === 0) {
    return {
      ok: false,
      problems: [{ exercise_key: null, set_key: null, message: "Check at least one set to finish." }],
    };
  }
  const note = draft.note.trim();
  if ([...note].length > MAX_NOTE_LENGTH) {
    return {
      ok: false,
      problems: [{ exercise_key: null, set_key: null, message: `The note is longer than ${MAX_NOTE_LENGTH} characters.` }],
    };
  }
  const started = Date.parse(draft.started_at);
  const workout = {
    id: draft.id,
    started_at: new Date(started).toISOString(),
    // A clock that moved back since the start still gives a valid row.
    ended_at: new Date(Math.max(started, endedAtMs)).toISOString(),
    title: draft.title,
    note: note === "" ? null : note,
    source: draft.source,
    routine_key: draft.routine_key,
    import_key: draft.import_key,
    exercises,
  } as Workout;
  const invalid = validateWorkout(workout);
  if (invalid.length > 0) {
    return {
      ok: false,
      problems: invalid.map((message) => ({ exercise_key: null, set_key: null, message })),
    };
  }
  return { ok: true, workout };
}

// ---------------------------------------------------------------------------
// Changing a draft

function mapExercise(
  draft: LocalDraft,
  key: string,
  change: (entry: LocalExercise) => LocalExercise,
): LocalDraft {
  return {
    ...draft,
    exercises: draft.exercises.map((entry) => (entry.key === key ? change(entry) : entry)),
  };
}

function insertAt<T>(list: readonly T[], index: number, item: T): T[] {
  const at = Math.min(Math.max(index, 0), list.length);
  return [...list.slice(0, at), item, ...list.slice(at)];
}

function withoutReplaced(draft: LocalDraft): LocalDraft {
  if (draft.replaced === undefined) return draft;
  const next = { ...draft };
  delete next.replaced;
  return next;
}

/** `next` as the revision after `previous`, with an Undo of Replace moved along. */
export function nextRevision(previous: LocalDraft, next: LocalDraft): LocalDraft {
  const rev = previous.rev + 1;
  return next.replaced ? { ...next, rev, replaced: { ...next.replaced, rev } } : { ...next, rev };
}

/** Whether Replace is offered: logged work can't be replaced away. */
export function isReplaceable(entry: LocalExercise): boolean {
  return !entry.sets.some((set) => set.done);
}

/** Whether a target still fits: both count reps, or both are holds timed alike. */
function sameCount(a: LocalExercise, b: ExerciseDefinition): boolean {
  if (a.metric_type === "duration") return b.metric_type === "duration" && a.timing === b.timing;
  return b.metric_type !== "duration";
}

/**
 * The substitute's card (#45): the working rows and rest of the one it
 * replaces, its target if it still fits, and its own prefill. In a preset it
 * names the exercise the slot started with, unless it is that one again.
 */
function substituteFor(
  draft: LocalDraft,
  entry: LocalExercise,
  action: Extract<DraftAction, { type: "replace_exercise" }>,
  key: string,
): LocalExercise {
  const { substitute } = action;
  const rows = Math.max(1, entry.sets.filter((set) => !set.is_warmup).length);
  const next = exerciseFrom(key, substitute, rows, draft.prefill ? action.previous : null, {
    target: sameCount(entry, substitute) ? entry.target : null,
    rest_sec: clampRest(action.rest_sec ?? entry.rest_sec),
  });
  const first = entry.substitute_for ?? entry.exercise_id;
  return draft.source === "preset" && first !== substitute.id ? { ...next, substitute_for: first } : next;
}

function firstWorkingSet(entry: LocalExercise): LocalSet | null {
  return entry.sets.find((set) => !set.is_warmup) ?? null;
}

/**
 * Valid complete load for cascade (#29): returns the numeric kg value (0
 * included, negative allowed on `bw_plus`) only when the text is non-blank and
 * has no validation problem. Partial tokens (`"7,"`, `"-"`) and blanks return
 * `null` so followers hold their prior valid load.
 */
function validCompleteLoad(metric: LocalExercise["metric_type"], text: string): number | null {
  if (metric === "duration") return null;
  if (fieldProblem(metric, "weight", text) !== null) return null;
  const parsed = parseDecimal(text);
  return parsed.ok ? parsed.value : null;
}

function withLoadCascade(
  entry: LocalExercise,
  source: string | undefined,
  followers: readonly string[],
): LocalExercise {
  const { load_source: _oldSource, load_followers: _oldFollowers, ...rest } = entry;
  void _oldSource;
  void _oldFollowers;
  if (entry.metric_type === "duration" || followers.length === 0) {
    return rest as LocalExercise;
  }
  const followerSet = new Set(followers);
  const ordered = entry.sets.filter((set) => followerSet.has(set.key)).map((set) => set.key);
  if (ordered.length === 0) return rest as LocalExercise;
  if (source !== undefined) {
    const sourceIndex = entry.sets.findIndex((set) => set.key === source);
    if (sourceIndex >= 0 && ordered.every((key) => entry.sets.findIndex((set) => set.key === key) > sourceIndex)) {
      return { ...rest, load_source: source, load_followers: ordered } as LocalExercise;
    }
  }
  return { ...rest, load_followers: ordered } as LocalExercise;
}

/**
 * Applies set-1 load cascade or follower detachment after a weight edit (#29,
 * ADR-013). While `load_source` names an active working set, that surviving
 * source drives its linked, unchecked, non-warm-up working followers even if
 * an earlier row returns above it via Undo or unmarking a warm-up. When
 * `load_source` is absent or marked warm-up, the first working set may claim
 * it on edit. Valid complete loads update followers live; partial tokens,
 * blanks or invalid text hold followers' prior valid loads; manually editing
 * or clearing a follower detaches it.
 */
function applyLoadCascade(entry: LocalExercise, editedSetKey: string, text: string): LocalExercise {
  if (entry.metric_type === "duration") return entry;
  const existingFollowers = entry.load_followers ?? [];
  if (existingFollowers.length === 0 && entry.load_source === undefined) return entry;

  const storedSourceIndex =
    entry.load_source !== undefined ? entry.sets.findIndex((set) => set.key === entry.load_source) : -1;
  const storedSource = storedSourceIndex >= 0 ? entry.sets[storedSourceIndex] : undefined;
  const storedSourceActive = storedSource !== undefined && !storedSource.is_warmup;
  const firstWorkingIndex = entry.sets.findIndex((set) => !set.is_warmup);
  const sourceIndex = storedSourceActive ? storedSourceIndex : firstWorkingIndex;
  const activeSource = sourceIndex >= 0 ? entry.sets[sourceIndex] : null;
  const canCascade = activeSource !== null && editedSetKey === activeSource.key;

  if (!canCascade) {
    if (!existingFollowers.includes(editedSetKey)) return entry;
    const remaining = existingFollowers.filter((key) => key !== editedSetKey);
    return withLoadCascade(entry, entry.load_source, remaining);
  }

  const followerSet = new Set(existingFollowers);
  followerSet.delete(editedSetKey);
  const activeFollowers = entry.sets
    .slice(sourceIndex + 1)
    .filter((set) => followerSet.has(set.key))
    .map((set) => set.key);

  if (activeFollowers.length === 0) {
    return withLoadCascade(entry, undefined, []);
  }

  const validLoad = validCompleteLoad(entry.metric_type, text);
  if (validLoad === null) {
    return withLoadCascade(entry, editedSetKey, activeFollowers);
  }

  const cascadedText = formatDecimal(validLoad);
  const activeFollowerSet = new Set(activeFollowers);
  const nextSets = entry.sets.map((set, i) => {
    if (i <= sourceIndex || !activeFollowerSet.has(set.key) || set.done || set.is_warmup) return set;
    if (set.weight === cascadedText) return set;
    return { ...set, weight: cascadedText };
  });
  return withLoadCascade({ ...entry, sets: nextSets }, editedSetKey, activeFollowers);
}

/**
 * Updates one set and applies the rest-timer rule whenever the row transitions
 * into a complete working set (ADR-013): start or replace the countdown if
 * unchecked working sets remain on this exercise, or auto-dismiss any showing
 * countdown after the final working set.
 *
 * On edits (`fromEdit`), only a row carrying `rest_pending: true` triggers the
 * rule. Legacy v1 drafts stored without `rest_pending` cannot distinguish a
 * row checked while incomplete from an already-complete row cleared
 * mid-correction, so an absent flag conservatively leaves the timer alone
 * until the row is unchecked and checked again.
 */
function updateSetAndTimer(
  draft: LocalDraft,
  exerciseKey: string,
  setKey: string,
  change: (set: LocalSet) => LocalSet,
  now: number,
  options: { fromEdit?: boolean } = {},
): LocalDraft | null {
  const entry = draft.exercises.find((e) => e.key === exerciseKey);
  const before = entry?.sets.find((s) => s.key === setKey);
  if (!entry || !before) return null;

  const updated = change(before);
  const wasComplete = isCompleteWorkingSet(entry, before);
  const nowComplete = isCompleteWorkingSet(entry, updated);
  const isCheckedWorking = updated.done && !updated.is_warmup;

  let nextSet: LocalSet;
  let shouldApplyTimer = false;

  if (!isCheckedWorking) {
    nextSet = withoutRestPending(updated);
  } else if (options.fromEdit) {
    if (nowComplete && before.rest_pending) {
      nextSet = withoutRestPending(updated);
      shouldApplyTimer = true;
    } else {
      nextSet = updated;
    }
  } else if (nowComplete && !wasComplete) {
    nextSet = withoutRestPending(updated);
    shouldApplyTimer = true;
  } else if (!nowComplete) {
    nextSet = { ...updated, rest_pending: true };
  } else {
    nextSet = withoutRestPending(updated);
  }

  const nextEntry: LocalExercise = {
    ...entry,
    sets: entry.sets.map((s) => (s.key === setKey ? nextSet : s)),
  };
  const nextDraft: LocalDraft = {
    ...draft,
    exercises: draft.exercises.map((e) => (e.key === exerciseKey ? nextEntry : e)),
  };

  if (!shouldApplyTimer) return nextDraft;

  const timer: RestTimer | null = hasRemainingWorkingSets(nextEntry)
    ? {
        ends_at: now + nextEntry.rest_sec * 1000,
        duration_sec: nextEntry.rest_sec,
        exercise_label: nextEntry.label,
      }
    : null;
  return { ...nextDraft, timer };
}

/**
 * Applies one change. While a finish is frozen only `unlock` changes the
 * draft (B9). Transitioning a row into a complete working set (checking a
 * valid working set, filling in a checked incomplete one, or unmarking a
 * checked warm-up) starts or replaces the countdown while unchecked working
 * sets remain on that exercise, and dismisses any showing countdown after the
 * final working set. Warm-ups, unchecking, edits to an already-complete row,
 * moves, Replace and undo leave the countdown alone.
 */
export function applyDraftAction(
  draft: LocalDraft,
  action: DraftAction,
  ctx: ActionContext,
): LocalDraft {
  if (draft.submission !== null) {
    if (action.type === "unlock") return { ...draft, submission: null };
    return draft;
  }
  switch (action.type) {
    case "set_value": {
      const next = updateSetAndTimer(
        draft,
        action.exercise,
        action.set,
        (set) => ({ ...set, [action.field]: action.text }),
        ctx.now,
        { fromEdit: true },
      );
      if (!next) return draft;
      if (action.field !== "weight") return next;
      return mapExercise(next, action.exercise, (entry) =>
        applyLoadCascade(entry, action.set, action.text),
      );
    }
    case "toggle_done": {
      const next = updateSetAndTimer(
        draft,
        action.exercise,
        action.set,
        (set) => ({ ...set, done: !set.done }),
        ctx.now,
      );
      if (!next) return draft;
      // Undo would take the checked set with it.
      return next.replaced?.key === action.exercise ? withoutReplaced(next) : next;
    }
    case "hold_done": {
      const entry = draft.exercises.find((e) => e.key === action.exercise);
      const set = entry?.sets.find((s) => s.key === action.set);
      // Never unchecks a row, and never writes seconds a save would refuse.
      if (entry?.metric_type !== "duration" || !set || set.done) return draft;
      if (!Number.isInteger(action.seconds) || action.seconds < 1 || action.seconds > MAX_DURATION_SEC) return draft;
      const next = updateSetAndTimer(
        draft,
        action.exercise,
        action.set,
        (s) => ({ ...s, duration: String(action.seconds), done: true }),
        ctx.now,
      );
      if (!next) return draft;
      return next.replaced?.key === action.exercise ? withoutReplaced(next) : next;
    }
    case "toggle_warmup": {
      const next = updateSetAndTimer(
        draft,
        action.exercise,
        action.set,
        (set) => ({ ...set, is_warmup: !set.is_warmup }),
        ctx.now,
      );
      return next ?? draft;
    }
    case "add_set":
      if (!draft.exercises.some((e) => e.key === action.exercise)) return draft;
      return mapExercise(draft, action.exercise, (entry) => {
        const last = entry.sets[entry.sets.length - 1];
        const key = ctx.newKey();
        const set: LocalSet = last
          ? { ...withoutRestPending(last), key, done: false, is_warmup: false }
          : blankSet(key);
        const nextSets = [...entry.sets, set];
        if (entry.metric_type === "duration" || !last || last.is_warmup) {
          return { ...entry, sets: nextSets };
        }
        const existingFollowers = entry.load_followers ?? [];
        const firstWorking = firstWorkingSet(entry);
        const lastIsSource =
          firstWorking !== null &&
          last.key === firstWorking.key &&
          (entry.load_source === undefined || entry.load_source === last.key);
        const lastIsFollower = existingFollowers.includes(last.key);
        if (!lastIsSource && !lastIsFollower) {
          return { ...entry, sets: nextSets };
        }
        const nextFollowers = [...existingFollowers, key];
        const nextSource =
          entry.load_source !== undefined
            ? entry.load_source
            : lastIsFollower
              ? undefined
              : firstWorking!.key;
        return withLoadCascade({ ...entry, sets: nextSets }, nextSource, nextFollowers);
      });
    case "remove_set": {
      const entry = draft.exercises.find((e) => e.key === action.exercise);
      const index = entry?.sets.findIndex((s) => s.key === action.set) ?? -1;
      if (!entry || index < 0) return draft;
      const wasSource = entry.load_source === action.set;
      const wasFollower = entry.load_followers?.includes(action.set) === true;
      const removal: Removal = {
        kind: "set",
        exercise_key: entry.key,
        index,
        set: entry.sets[index],
        ...(wasSource
          ? { load_role: "source" as const }
          : wasFollower
            ? {
                load_role: "follower" as const,
                ...(entry.load_source !== undefined ? { load_source_key: entry.load_source } : {}),
              }
            : {}),
      };
      return {
        ...mapExercise(withoutReplaced(draft), entry.key, (e) => {
          const nextSets = e.sets.filter((s) => s.key !== action.set);
          const nextFollowers = (e.load_followers ?? []).filter((key) => key !== action.set);
          const nextSource = e.load_source === action.set ? undefined : e.load_source;
          return withLoadCascade({ ...e, sets: nextSets }, nextSource, nextFollowers);
        }),
        undo: removal,
      };
    }
    case "add_exercise": {
      const previous = draft.prefill ? action.previous : null;
      const entry = exerciseFrom(ctx.newKey(), action.exercise, 1, previous, {
        target: null,
        rest_sec: clampRest(action.rest_sec ?? DEFAULT_REST_SEC),
      });
      return { ...draft, exercises: [...draft.exercises, entry] };
    }
    case "set_rest":
      if (!draft.exercises.some((e) => e.key === action.exercise)) return draft;
      return mapExercise(draft, action.exercise, (entry) => ({ ...entry, rest_sec: clampRest(action.rest_sec) }));
    case "remove_exercise": {
      const index = draft.exercises.findIndex((e) => e.key === action.exercise);
      if (index < 0) return draft;
      return {
        ...withoutReplaced(draft),
        exercises: draft.exercises.filter((e) => e.key !== action.exercise),
        undo: { kind: "exercise", index, exercise: draft.exercises[index] },
      };
    }
    case "move_exercise": {
      const from = draft.exercises.findIndex((e) => e.key === action.exercise);
      const to = from + action.by;
      if (from < 0 || to < 0 || to >= draft.exercises.length) return draft;
      const exercises = [...draft.exercises];
      [exercises[from], exercises[to]] = [exercises[to], exercises[from]];
      return { ...draft, exercises };
    }
    case "replace_exercise": {
      const original = draft.exercises.find((e) => e.key === action.exercise);
      if (!original || !isReplaceable(original) || original.exercise_id === action.substitute.id) return draft;
      const key = ctx.newKey();
      return {
        ...mapExercise(draft, original.key, (entry) => substituteFor(draft, entry, action, key)),
        undo: null,
        replaced: { key, original, rev: draft.rev },
      };
    }
    case "undo": {
      if (draft.replaced) {
        const { key, original } = draft.replaced;
        return mapExercise(withoutReplaced(draft), key, () => original);
      }
      const removal = draft.undo;
      if (!removal) return draft;
      if (removal.kind === "exercise") {
        return {
          ...draft,
          exercises: insertAt(draft.exercises, removal.index, removal.exercise),
          undo: null,
        };
      }
      if (!draft.exercises.some((e) => e.key === removal.exercise_key)) {
        return { ...draft, undo: null };
      }
      return {
        ...mapExercise(draft, removal.exercise_key, (entry) => {
          const at = Math.min(Math.max(removal.index, 0), entry.sets.length);
          const nextSets = insertAt(entry.sets, at, removal.set);
          if (entry.metric_type === "duration") {
            return { ...entry, sets: nextSets };
          }
          const existingFollowers = entry.load_followers ?? [];
          let nextFollowers = existingFollowers;
          let nextSource = entry.load_source;
          if (removal.load_role === "follower") {
            if (nextSource === undefined && removal.load_source_key !== undefined) {
              const savedIndex = nextSets.findIndex((s) => s.key === removal.load_source_key);
              if (savedIndex >= 0 && savedIndex < at) nextSource = removal.load_source_key;
            }
            const sourceIndex = nextSource === undefined ? -1 : nextSets.findIndex((s) => s.key === nextSource);
            if (nextSource === undefined || (sourceIndex >= 0 && at > sourceIndex)) {
              nextFollowers = [...existingFollowers, removal.set.key];
            }
          } else if (removal.load_role === "source" && nextSource === undefined && existingFollowers.length > 0) {
            const allAfter = existingFollowers.every((key) => nextSets.findIndex((s) => s.key === key) > at);
            if (allAfter) nextSource = removal.set.key;
          }
          return withLoadCascade({ ...entry, sets: nextSets }, nextSource, nextFollowers);
        }),
        undo: null,
      };
    }
    case "dismiss_undo":
      if (draft.undo === null && !draft.replaced) return draft;
      return { ...withoutReplaced(draft), undo: null };
    case "set_note":
      return { ...draft, note: action.text };
    case "timer_adjust": {
      if (!draft.timer || !Number.isFinite(action.delta_sec)) return draft;
      // From the time left, never below zero: +15 after the end gives 15 s.
      // Capture the progress display max at adjustment time (F15): raise on
      // overshoot, reset on post-expiry restart, and retain on decreases.
      const wasExpired = draft.timer.ends_at <= ctx.now;
      const left = Math.max(ctx.now, draft.timer.ends_at);
      const ends_at = Math.max(ctx.now, left + action.delta_sec * 1000);
      const remaining = (ends_at - ctx.now) / 1000;
      const duration_sec =
        wasExpired && remaining > 0
          ? remaining
          : Math.max(draft.timer.duration_sec, remaining);
      return { ...draft, timer: { ...draft.timer, ends_at, duration_sec } };
    }
    case "timer_skip":
      return { ...draft, timer: null };
    case "submit":
      if (action.workout.id !== draft.id) return draft;
      return { ...withoutReplaced(draft), timer: null, undo: null, submission: action.workout };
    case "unlock":
      return draft;
  }
}

/**
 * Applies one change on the edit screen (#34). Every row stays checked, so
 * the save skips none, a blank one blocks it, and no load cascades into
 * another row. An exercise keeps at least one row: removing it whole is its
 * own action.
 */
export function applyEditAction(draft: LocalDraft, action: DraftAction, ctx: ActionContext): LocalDraft {
  if (action.type === "remove_set" && draft.exercises.find((e) => e.key === action.exercise)?.sets.length === 1) {
    return draft;
  }
  const next = applyDraftAction(draft, action, ctx);
  if (next === draft) return draft;
  return {
    ...next,
    timer: null,
    exercises: next.exercises.map((entry) =>
      entry.sets.every((set) => set.done)
        ? entry
        : { ...entry, sets: entry.sets.map((set) => (set.done ? set : { ...set, done: true })) },
    ),
  };
}

/** What an edit may change; the rest of the row stays as finished (ADR-012). */
export type WorkoutEdit = Pick<Workout, "title" | "note" | "exercises">;

/** The edit screen's rows as a save, or what is wrong with them. */
export function buildEdit(draft: LocalDraft): { ok: true; edit: WorkoutEdit } | { ok: false; problems: FinishProblem[] } {
  const general = (message: string) => ({
    ok: false as const,
    problems: [{ exercise_key: null, set_key: null, message }],
  });
  const title = draft.title.trim();
  if (title === "") return general("Enter a title.");
  if (draft.exercises.length === 0) return general("Add an exercise.");
  // The end time is only there to pass the shared checks; it isn't sent.
  const built = buildSubmission({ ...draft, title }, Date.parse(draft.started_at));
  if (!built.ok) return built;
  const { note, exercises } = built.workout;
  return { ok: true, edit: { title, note, exercises } };
}

/**
 * Compact set summary for a collapsed exercise row on the edit screen (2g,
 * `edit` and `fix` drawings): e.g. "42,5 × 12, 42,5 × 10", "– × 14, 12 × 13",
 * "BW × 9, BW +2,5 × 8", "W 40 × 8, 60 × 10", "30 s".
 */
export function editSetSummary(entry: LocalExercise): string {
  return entry.sets
    .map((set) => {
      const prefix = set.is_warmup ? "W " : "";
      if (entry.metric_type === "duration") {
        const sec = set.duration.trim();
        return `${prefix}${sec === "" ? "–" : sec} s`;
      }
      const rawWeight = set.weight.trim();
      const parsed = parseDecimal(rawWeight);
      const load =
        rawWeight === ""
          ? "–"
          : parsed.ok && parsed.value !== null
            ? formatLoad(entry.metric_type, parsed.value)
            : rawWeight;
      const reps = set.reps.trim();
      return `${prefix}${load} × ${reps === "" ? "–" : reps}`;
    })
    .join(", ");
}

/**
 * Stable signature of everything editable on `/history/edit` (title, note,
 * exercises and set values/warm-ups) so dirty state tracks real edits and
 * returns to clean when undone or reverted (T3, E1).
 */
export function editStateSignature(
  draft: Pick<LocalDraft, "title" | "note" | "exercises">,
): string {
  return JSON.stringify({
    title: draft.title,
    note: draft.note,
    exercises: draft.exercises.map((entry) => ({
      exercise_id: entry.exercise_id,
      label: entry.label,
      metric_type: entry.metric_type,
      timing: entry.metric_type === "duration" ? entry.timing : null,
      substitute_for: entry.substitute_for ?? null,
      sets: entry.sets.map((set) => ({
        weight: set.weight,
        reps: set.reps,
        duration: set.duration,
        is_warmup: set.is_warmup,
      })),
    })),
  });
}

// ---------------------------------------------------------------------------
// Storage format

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTargetForMetric(value: unknown, metric: LocalExercise["metric_type"]): value is Target {
  if (!isObject(value)) return false;
  const expectedUnit = metric === "duration" ? "seconds" : "reps";
  const maxAllowed = metric === "duration" ? MAX_DURATION_SEC : MAX_REPS;
  return (
    value.unit === expectedUnit &&
    typeof value.min === "number" &&
    Number.isInteger(value.min) &&
    value.min >= 1 &&
    typeof value.max === "number" &&
    Number.isInteger(value.max) &&
    value.max >= value.min &&
    value.max <= maxAllowed
  );
}

function isLocalSet(value: unknown): value is LocalSet {
  return (
    isObject(value) &&
    typeof value.key === "string" &&
    value.key.length > 0 &&
    typeof value.is_warmup === "boolean" &&
    typeof value.done === "boolean" &&
    typeof value.weight === "string" &&
    typeof value.reps === "string" &&
    typeof value.duration === "string" &&
    (value.rest_pending === undefined || typeof value.rest_pending === "boolean")
  );
}

function isValidLoadCascade(
  value: Record<string, unknown>,
  metric: LocalExercise["metric_type"],
  sets: readonly LocalSet[],
): boolean {
  const { load_source, load_followers } = value;
  if (metric === "duration") {
    return load_source === undefined && load_followers === undefined;
  }
  if (load_followers === undefined) {
    return load_source === undefined;
  }
  if (
    !Array.isArray(load_followers) ||
    load_followers.length === 0 ||
    !load_followers.every((key): key is string => typeof key === "string" && key.length > 0)
  ) {
    return false;
  }
  if (!hasUniqueKeys(load_followers)) return false;
  const indexByKey = new Map(sets.map((set, index) => [set.key, index]));
  if (!load_followers.every((key) => indexByKey.has(key))) return false;
  if (load_source === undefined) return true;
  if (typeof load_source !== "string" || load_source.length === 0) return false;
  const sourceIndex = indexByKey.get(load_source);
  if (sourceIndex === undefined) return false;
  return load_followers.every((key) => indexByKey.get(key)! > sourceIndex);
}

function isLocalExercise(value: unknown): value is LocalExercise {
  if (!isObject(value)) return false;
  const metric = value.metric_type;
  const metricOk =
    metric === "weight_reps" ||
    metric === "bw_plus" ||
    (metric === "duration" && (value.timing === "per_side" || value.timing === "single"));
  if (!metricOk) return false;
  const sets = Array.isArray(value.sets) && value.sets.every(isLocalSet) ? value.sets : null;
  if (sets === null) return false;
  return (
    typeof value.key === "string" &&
    value.key.length > 0 &&
    typeof value.exercise_id === "string" &&
    typeof value.label === "string" &&
    typeof value.unit_label === "string" &&
    typeof value.rest_sec === "number" &&
    Number.isFinite(value.rest_sec) &&
    (value.substitute_for === undefined ||
      (typeof value.substitute_for === "string" && value.substitute_for.length > 0)) &&
    (value.target === null || isTargetForMetric(value.target, metric)) &&
    isValidLoadCascade(value, metric, sets)
  );
}

function hasUniqueKeys(keys: readonly string[]): boolean {
  return keys.every((key) => key.length > 0) && new Set(keys).size === keys.length;
}

/** Whether `exercise` can go back among `others` without a second use of any key. */
function hasFreshKeys(exercise: LocalExercise, others: readonly LocalExercise[]): boolean {
  if (others.some((e) => e.key === exercise.key)) return false;
  return hasUniqueKeys([...others, exercise].flatMap((e) => e.sets.map((s) => s.key)));
}

function isValidRemoval(
  value: unknown,
  exercises: readonly LocalExercise[],
  hasSubmission: boolean,
): value is Removal {
  if (hasSubmission || !isObject(value)) return false;
  if (typeof value.index !== "number" || !Number.isInteger(value.index) || value.index < 0) return false;
  if (value.kind === "set") {
    if (typeof value.exercise_key !== "string" || value.exercise_key.length === 0) return false;
    if (!isLocalSet(value.set)) return false;
    const removedSet = value.set;
    const owner = exercises.find((e) => e.key === value.exercise_key);
    if (!owner || value.index > owner.sets.length) return false;
    if (exercises.some((e) => e.sets.some((s) => s.key === removedSet.key))) return false;
    const { load_role, load_source_key } = value;
    if (owner.metric_type === "duration") {
      if (load_role !== undefined || load_source_key !== undefined) return false;
    } else {
      if (load_role !== undefined && load_role !== "source" && load_role !== "follower") return false;
      if (load_source_key !== undefined) {
        if (load_role !== "follower" || typeof load_source_key !== "string" || load_source_key.length === 0) {
          return false;
        }
        const sourceIndex = owner.sets.findIndex((s) => s.key === load_source_key);
        if (sourceIndex < 0 || sourceIndex >= value.index) return false;
      }
    }
    return true;
  }
  if (value.kind === "exercise") {
    if (!isLocalExercise(value.exercise)) return false;
    return value.index <= exercises.length && hasFreshKeys(value.exercise, exercises);
  }
  return false;
}

/** Whether Undo can still take back this Replace. If not, the draft opens without it. */
function isUsableReplacement(value: unknown, draft: LocalDraft): value is Replacement {
  if (!isObject(value) || value.rev !== draft.rev || draft.undo !== null || draft.submission !== null) return false;
  const substitute = draft.exercises.find((e) => e.key === value.key);
  return (
    substitute !== undefined &&
    isReplaceable(substitute) &&
    isLocalExercise(value.original) &&
    hasFreshKeys(value.original, draft.exercises)
  );
}

/** Reads a stored draft; null when the text isn't one this version wrote. */
export function parseStoredDraft(text: string): LocalDraft | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(value) || value.version !== DRAFT_VERSION) return null;
  const timer = value.timer;
  const exercises =
    Array.isArray(value.exercises) && value.exercises.every(isLocalExercise)
      ? value.exercises
      : null;
  if (
    exercises === null ||
    !hasUniqueKeys(exercises.map((e) => e.key)) ||
    !hasUniqueKeys(exercises.flatMap((e) => e.sets.map((s) => s.key)))
  ) {
    return null;
  }
  const ok =
    typeof value.id === "string" &&
    typeof value.started_at === "string" &&
    !Number.isNaN(Date.parse(value.started_at)) &&
    typeof value.title === "string" &&
    typeof value.note === "string" &&
    typeof value.prefill === "boolean" &&
    (value.source === "preset" || value.source === "custom") &&
    (value.rev === undefined || (typeof value.rev === "number" && Number.isInteger(value.rev) && value.rev >= 0)) &&
    (timer === null ||
      (isObject(timer) &&
        typeof timer.ends_at === "number" &&
        Number.isFinite(timer.ends_at) &&
        typeof timer.duration_sec === "number" &&
        Number.isFinite(timer.duration_sec) &&
        timer.duration_sec > 0 &&
        (timer.exercise_label === undefined || typeof timer.exercise_label === "string"))) &&
    (value.submission === null || isObject(value.submission)) &&
    (value.undo === undefined ||
      value.undo === null ||
      isValidRemoval(value.undo, exercises, value.submission !== null));
  if (!ok) return null;
  const draft: LocalDraft = {
    ...(value as unknown as LocalDraft),
    rev: typeof value.rev === "number" ? value.rev : 0,
    undo: value.undo === undefined ? null : (value.undo as Removal | null),
  };
  const rawTemplateRev = value.template_revision;
  if (
    value.source === "preset" &&
    typeof rawTemplateRev === "number" &&
    Number.isInteger(rawTemplateRev) &&
    rawTemplateRev >= 0
  ) {
    draft.template_revision = rawTemplateRev;
  } else {
    delete draft.template_revision;
  }
  if (value.source !== "preset" || !isSecondsPerSet(value.sec_per_set)) delete draft.sec_per_set;
  return isUsableReplacement(value.replaced, draft) ? draft : withoutReplaced(draft);
}
