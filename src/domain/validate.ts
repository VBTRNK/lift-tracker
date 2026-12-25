// Server-side validation of a finished workout (ADR-007, B7). The schema's
// CHECKs cover the row; this covers the `exercises` jsonb, which Postgres
// stores as given.

import { catalogueExercise } from "./catalogue.ts";
import { customIdFits } from "./exercises.ts";
import type { Workout } from "./types.ts";

/** Upper bounds for a set's values; the importer checks them per row. */
export const MAX_LOAD_KG = 1000;
export const MAX_REPS = 1000;
export const MAX_DURATION_SEC = 24 * 60 * 60;
/** Text limits, in characters, as the schema's CHECKs (ADR-012). */
export const MAX_TITLE_LENGTH = 200;
export const MAX_NOTE_LENGTH = 5000;
export const MAX_IMPORT_KEY_LENGTH = 200;
export const MAX_ROUTINE_KEY_LENGTH = 64;

const ROUTINE_KEY_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** Bounded slug accepted by `routine_templates.routine_key` and `workouts.routine_key` (#33). */
export function isValidRoutineKey(value: unknown): value is string {
  return typeof value === "string" && ROUTINE_KEY_PATTERN.test(value);
}

// Stored workouts have `substitute_for`, so undoing #45 leaves this file and the rest of src/domain alone (ADR-014).
const EXERCISE_KEYS = new Set(["exercise_id", "label", "metric_type", "timing", "substitute_for", "sets"]);
const SET_KEYS = new Set(["weight_kg", "reps", "duration_sec", "is_warmup"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isHundredths(value: number): boolean {
  return Math.abs(Math.round(value * 100) - value * 100) < 1e-6;
}

/**
 * Returns every problem found, as `path: message`; an empty list is valid.
 * A workout needs at least one exercise and every exercise at least one set.
 * `bw_plus` may lack a load only on imported rows.
 */
export function validateWorkout(workout: unknown): string[] {
  const problems: string[] = [];
  const fail = (path: string, message: string) => problems.push(`${path}: ${message}`);
  if (!isRecord(workout)) return ["workout: not an object"];

  const { source, routine_key, import_key } = workout;
  if (source === "preset") {
    if (!isValidRoutineKey(routine_key)) fail("routine_key", "1 to 64 letters, digits, hyphens or underscores");
    if (import_key !== null) fail("import_key", "null unless imported");
  } else if (source === "custom") {
    if (routine_key !== null) fail("routine_key", "null for a custom workout");
    if (import_key !== null) fail("import_key", "null unless imported");
  } else if (source === "strong_import") {
    if (routine_key !== null) fail("routine_key", "null for an import");
    if (typeof import_key !== "string" || import_key.trim() === "") fail("import_key", "required for an import");
    else if ([...import_key].length > MAX_IMPORT_KEY_LENGTH) {
      fail("import_key", `at most ${MAX_IMPORT_KEY_LENGTH} characters`);
    }
  } else {
    fail("source", "preset, custom or strong_import");
  }

  if (typeof workout.id !== "string" || workout.id === "") fail("id", "required");
  // Characters are counted as code points, as Postgres counts them.
  if (typeof workout.title !== "string" || workout.title.trim() === "") fail("title", "required");
  else if ([...workout.title].length > MAX_TITLE_LENGTH) fail("title", `at most ${MAX_TITLE_LENGTH} characters`);
  if (workout.note !== null && typeof workout.note !== "string") fail("note", "text or null");
  else if (typeof workout.note === "string" && [...workout.note].length > MAX_NOTE_LENGTH) {
    fail("note", `at most ${MAX_NOTE_LENGTH} characters`);
  }
  const started = typeof workout.started_at === "string" ? Date.parse(workout.started_at) : NaN;
  const ended = typeof workout.ended_at === "string" ? Date.parse(workout.ended_at) : NaN;
  if (Number.isNaN(started)) fail("started_at", "an ISO timestamp");
  if (Number.isNaN(ended)) fail("ended_at", "an ISO timestamp");
  if (!Number.isNaN(started) && !Number.isNaN(ended) && ended < started) {
    fail("ended_at", "not before started_at");
  }

  const exercises = workout.exercises;
  if (!Array.isArray(exercises) || exercises.length === 0) {
    fail("exercises", "at least one exercise");
    return problems;
  }
  exercises.forEach((entry, i) => {
    const at = `exercises[${i}]`;
    if (!isRecord(entry)) return fail(at, "not an object");
    for (const key of Object.keys(entry)) {
      if (!EXERCISE_KEYS.has(key)) fail(`${at}.${key}`, "unknown field");
    }
    if (typeof entry.exercise_id !== "string" || entry.exercise_id === "") {
      fail(`${at}.exercise_id`, "required");
    }
    if (typeof entry.label !== "string" || entry.label.trim() === "") fail(`${at}.label`, "required");
    if ("substitute_for" in entry) {
      const { substitute_for } = entry;
      if (source !== "preset") fail(`${at}.substitute_for`, "only in a preset");
      else if (typeof substitute_for !== "string" || substitute_for === "" || substitute_for === entry.exercise_id) {
        fail(`${at}.substitute_for`, "another exercise's ID");
      }
    }
    const metric = entry.metric_type;
    if (metric !== "weight_reps" && metric !== "bw_plus" && metric !== "duration") {
      return fail(`${at}.metric_type`, "weight_reps, bw_plus or duration");
    }
    if (metric === "duration") {
      if (entry.timing !== "per_side" && entry.timing !== "single") {
        fail(`${at}.timing`, "per_side or single for a timed exercise");
      }
    } else if ("timing" in entry) {
      fail(`${at}.timing`, "only for a timed exercise");
    }
    // One ID, one metric (ADR-014): a catalogue ID keeps the catalogue's,
    // and a custom ID names its own, so no two metrics share a history.
    if (typeof entry.exercise_id === "string") {
      const timing = metric === "duration" ? (entry.timing as "per_side" | "single") : undefined;
      const known = catalogueExercise(entry.exercise_id);
      if (known && (known.metric_type !== metric || (known.metric_type === "duration" && known.timing !== timing))) {
        fail(`${at}.metric_type`, `the catalogue's for ${entry.exercise_id}`);
      } else if (!customIdFits(entry.exercise_id, metric, timing)) {
        fail(`${at}.exercise_id`, "a custom ID made for this metric");
      }
    }
    if (!Array.isArray(entry.sets) || entry.sets.length === 0) {
      return fail(`${at}.sets`, "at least one set");
    }
    entry.sets.forEach((set, j) => {
      const setAt = `${at}.sets[${j}]`;
      if (!isRecord(set)) return fail(setAt, "not an object");
      for (const key of Object.keys(set)) {
        if (!SET_KEYS.has(key)) fail(`${setAt}.${key}`, "unknown field");
      }
      if (typeof set.is_warmup !== "boolean") fail(`${setAt}.is_warmup`, "true or false");
      const { weight_kg, reps, duration_sec } = set;
      const count = (value: unknown, max: number, path: string) => {
        if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > max) {
          fail(path, `a whole number from 1 to ${max}`);
        }
      };
      const empty = (value: unknown, path: string) => {
        if (value !== null) fail(path, `null for ${metric}`);
      };
      if (metric === "duration") {
        empty(weight_kg, `${setAt}.weight_kg`);
        empty(reps, `${setAt}.reps`);
        count(duration_sec, MAX_DURATION_SEC, `${setAt}.duration_sec`);
        return;
      }
      empty(duration_sec, `${setAt}.duration_sec`);
      count(reps, MAX_REPS, `${setAt}.reps`);
      const loadPath = `${setAt}.weight_kg`;
      if (weight_kg === null) {
        if (metric === "weight_reps" || source !== "strong_import") {
          fail(loadPath, "required");
        }
        return;
      }
      if (typeof weight_kg !== "number" || !Number.isFinite(weight_kg)) {
        return fail(loadPath, "a number");
      }
      if (!isHundredths(weight_kg)) fail(loadPath, "at most two decimals");
      const min = metric === "weight_reps" ? 0 : -MAX_LOAD_KG;
      if (weight_kg < min || weight_kg > MAX_LOAD_KG) {
        fail(loadPath, `from ${min} to ${MAX_LOAD_KG}`);
      }
    });
  });
  return problems;
}

/** Narrows after validation. */
export function isValidWorkout(workout: unknown): workout is Workout {
  return validateWorkout(workout).length === 0;
}
