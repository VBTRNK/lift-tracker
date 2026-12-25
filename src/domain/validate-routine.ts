// Strict validation, normalization, and structural equality for stored routine
// templates (#33, W4-5, W4-6). Enforced on both write and read so malformed
// stored rows never break Home, the logger, or History.

import { catalogueExercise } from "./catalogue.ts";
import { customIdFits, MAX_EXERCISE_NAME_LENGTH, unitLabelFor, type ExerciseDefinition } from "./exercises.ts";
import { MAX_REST_SEC, MIN_REST_SEC, REST_STEP_SEC, type Routine, type RoutineSlot, type Target } from "./routines.ts";
import type { MetricType, TimingConvention } from "./types.ts";
import {
  isValidRoutineKey,
  MAX_DURATION_SEC,
  MAX_REPS,
  MAX_TITLE_LENGTH,
} from "./validate.ts";

export const MAX_ROUTINE_TEMPLATES = 20;
export const MAX_ROUTINE_SLOTS = 30;
export const MAX_SLOT_KEY_LENGTH = 64;
export const MAX_SLOT_VARIANTS = 5;
export const MAX_CHOICE_LABEL_LENGTH = 60;
export const MAX_SLOT_SETS = 20;
export const MAX_EXERCISE_ID_LENGTH = 200;
export const MAX_ROUTINE_POSITION = 2_147_483_647;

const ROUTINE_KEYS = new Set(["key", "title", "position", "in_rotation", "slots"]);
const SLOT_KEYS = new Set(["slot", "kind", "exercise_ids", "custom_exercises", "choice", "sets", "target", "rest_sec"]);
const CHOICE_KEYS = new Set(["label", "ask_first"]);
const TARGET_KEYS = new Set(["min", "max", "unit"]);
const CUSTOM_DEF_KEYS = new Set(["id", "label", "unit_label", "metric_type", "timing"]);
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateCustomDefinition(
  id: string,
  value: unknown,
  path: string,
  fail: (p: string, msg: string) => void,
): MetricType | null {
  if (!isRecord(value)) {
    fail(path, "not an object");
    return null;
  }
  for (const key of Object.keys(value)) {
    if (!CUSTOM_DEF_KEYS.has(key)) fail(`${path}.${key}`, "unknown field");
  }
  if (value.id !== id) fail(`${path}.id`, `must match ${id}`);
  if (typeof value.label !== "string" || value.label.trim() === "") {
    fail(`${path}.label`, "required");
  } else if (value.label.trim() !== value.label) {
    fail(`${path}.label`, "no leading or trailing spaces");
  } else if ([...value.label].length > MAX_EXERCISE_NAME_LENGTH) {
    fail(`${path}.label`, `at most ${MAX_EXERCISE_NAME_LENGTH} characters`);
  }
  const metric = value.metric_type;
  if (metric !== "weight_reps" && metric !== "bw_plus" && metric !== "duration") {
    fail(`${path}.metric_type`, "weight_reps, bw_plus or duration");
    return null;
  }
  let timing: TimingConvention | undefined;
  if (metric === "duration") {
    if (value.timing !== "per_side" && value.timing !== "single") {
      fail(`${path}.timing`, "per_side or single for a timed exercise");
    } else {
      timing = value.timing;
    }
  } else if ("timing" in value && value.timing !== undefined) {
    fail(`${path}.timing`, "only for a timed exercise");
  }
  if (metric !== "duration" || timing !== undefined) {
    const expectedUnit = unitLabelFor(metric, timing);
    if (value.unit_label !== expectedUnit) {
      fail(`${path}.unit_label`, `must be ${expectedUnit}`);
    }
    if (!customIdFits(id, metric, timing)) {
      fail(`${path}.id`, "a custom ID made for this metric");
    }
  }
  return metric;
}

/**
 * Returns every problem found in `routine`, as `path: message`; an empty list
 * means valid. Enforced on both server writes and database reads (W4-5).
 */
export function validateRoutine(routine: unknown): string[] {
  const problems: string[] = [];
  const fail = (path: string, message: string) => problems.push(`${path}: ${message}`);
  if (!isRecord(routine)) return ["routine: not an object"];

  for (const key of Object.keys(routine)) {
    if (!ROUTINE_KEYS.has(key)) fail(key, "unknown field");
  }

  if (!isValidRoutineKey(routine.key)) {
    fail("key", "1 to 64 letters, digits, hyphens or underscores");
  }
  if (typeof routine.title !== "string" || routine.title.trim() === "") {
    fail("title", "required");
  } else if ([...routine.title].length > MAX_TITLE_LENGTH) {
    fail("title", `at most ${MAX_TITLE_LENGTH} characters`);
  }
  if (
    typeof routine.position !== "number" ||
    !Number.isInteger(routine.position) ||
    routine.position < 0 ||
    routine.position > MAX_ROUTINE_POSITION
  ) {
    fail("position", "a non-negative whole number");
  }
  if (typeof routine.in_rotation !== "boolean") {
    fail("in_rotation", "true or false");
  }

  const slots = routine.slots;
  if (!Array.isArray(slots) || slots.length < 1 || slots.length > MAX_ROUTINE_SLOTS) {
    fail("slots", `1 to ${MAX_ROUTINE_SLOTS} exercises`);
    return problems;
  }

  const seenSlots = new Set<string>();
  const seenExercises = new Set<string>();

  slots.forEach((rawSlot, i) => {
    const at = `slots[${i}]`;
    if (!isRecord(rawSlot)) {
      fail(at, "not an object");
      return;
    }
    for (const key of Object.keys(rawSlot)) {
      if (!SLOT_KEYS.has(key)) fail(`${at}.${key}`, "unknown field");
    }

    if (typeof rawSlot.slot !== "string" || rawSlot.slot.trim() === "") {
      fail(`${at}.slot`, "required");
    } else if (rawSlot.slot.trim() !== rawSlot.slot || CONTROL_CHARS.test(rawSlot.slot)) {
      fail(`${at}.slot`, "invalid slot key");
    } else if ([...rawSlot.slot].length > MAX_SLOT_KEY_LENGTH) {
      fail(`${at}.slot`, `at most ${MAX_SLOT_KEY_LENGTH} characters`);
    } else if (seenSlots.has(rawSlot.slot)) {
      fail(`${at}.slot`, "duplicate slot key");
    } else {
      seenSlots.add(rawSlot.slot);
    }

    if (rawSlot.kind !== "main" && rawSlot.kind !== "finisher" && rawSlot.kind !== "optional") {
      fail(`${at}.kind`, "main, finisher or optional");
    }

    const ids = rawSlot.exercise_ids;
    const rawCustoms = rawSlot.custom_exercises;
    if (rawCustoms !== undefined && !isRecord(rawCustoms)) {
      fail(`${at}.custom_exercises`, "not an object");
    }
    const customsRecord = isRecord(rawCustoms) ? rawCustoms : null;
    const expectedCustomIds = new Set<string>();
    const variantMetrics: MetricType[] = [];
    let allVariantsResolved = true;

    if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_SLOT_VARIANTS) {
      fail(`${at}.exercise_ids`, `1 to ${MAX_SLOT_VARIANTS} exercises`);
      allVariantsResolved = false;
    } else {
      const slotIds = new Set<string>();
      ids.forEach((id, j) => {
        const idAt = `${at}.exercise_ids[${j}]`;
        if (
          typeof id !== "string" ||
          id.trim() === "" ||
          id.trim() !== id ||
          CONTROL_CHARS.test(id) ||
          [...id].length > MAX_EXERCISE_ID_LENGTH
        ) {
          fail(idAt, "a valid exercise ID");
          allVariantsResolved = false;
          return;
        }
        if (slotIds.has(id)) {
          fail(idAt, "duplicate exercise in slot");
          allVariantsResolved = false;
          return;
        }
        slotIds.add(id);
        if (seenExercises.has(id)) {
          fail(idAt, "exercise already appears in another slot");
        }
        seenExercises.add(id);

        const known = catalogueExercise(id);
        if (known) {
          if (known.historical) {
            fail(idAt, "historical exercises can't be added to a routine");
            allVariantsResolved = false;
          } else {
            variantMetrics.push(known.metric_type);
          }
          if (customsRecord && Object.hasOwn(customsRecord, id)) {
            fail(`${at}.custom_exercises.${id}`, "catalogue exercises must not be embedded");
          }
        } else {
          expectedCustomIds.add(id);
          if (!customsRecord || !Object.hasOwn(customsRecord, id)) {
            fail(`${at}.custom_exercises.${id}`, "definition required for non-catalogue exercise");
            allVariantsResolved = false;
          } else {
            const metric = validateCustomDefinition(id, customsRecord[id], `${at}.custom_exercises.${id}`, fail);
            if (metric) variantMetrics.push(metric);
            else allVariantsResolved = false;
          }
        }
      });

      if (customsRecord) {
        const customKeys = Object.keys(customsRecord);
        if (customKeys.length === 0) {
          fail(`${at}.custom_exercises`, "omit when empty");
        }
        for (const key of customKeys) {
          if (!expectedCustomIds.has(key) && !catalogueExercise(key)) {
            fail(`${at}.custom_exercises.${key}`, "not listed in exercise_ids");
          }
        }
      }
    }

    const variantCount = Array.isArray(ids) ? ids.length : 0;
    if (variantCount > 1) {
      if (!isRecord(rawSlot.choice)) {
        fail(`${at}.choice`, "required when a slot has variants");
      } else {
        for (const key of Object.keys(rawSlot.choice)) {
          if (!CHOICE_KEYS.has(key)) fail(`${at}.choice.${key}`, "unknown field");
        }
        const label = rawSlot.choice.label;
        if (typeof label !== "string" || label.trim() === "") {
          fail(`${at}.choice.label`, "required");
        } else if ([...label.trim()].length > MAX_CHOICE_LABEL_LENGTH) {
          fail(`${at}.choice.label`, `at most ${MAX_CHOICE_LABEL_LENGTH} characters`);
        }
        if ("ask_first" in rawSlot.choice && rawSlot.choice.ask_first !== undefined && rawSlot.choice.ask_first !== true) {
          fail(`${at}.choice.ask_first`, "true or omitted");
        }
      }
    } else if (rawSlot.choice !== undefined) {
      fail(`${at}.choice`, "only allowed when a slot has variants");
    }

    if (
      typeof rawSlot.sets !== "number" ||
      !Number.isInteger(rawSlot.sets) ||
      rawSlot.sets < 1 ||
      rawSlot.sets > MAX_SLOT_SETS
    ) {
      fail(`${at}.sets`, `a whole number from 1 to ${MAX_SLOT_SETS}`);
    }

    if (
      typeof rawSlot.rest_sec !== "number" ||
      !Number.isInteger(rawSlot.rest_sec) ||
      rawSlot.rest_sec < MIN_REST_SEC ||
      rawSlot.rest_sec > MAX_REST_SEC ||
      rawSlot.rest_sec % REST_STEP_SEC !== 0
    ) {
      fail(`${at}.rest_sec`, `a multiple of ${REST_STEP_SEC} from ${MIN_REST_SEC} to ${MAX_REST_SEC}`);
    }

    const target = rawSlot.target;
    if (target !== null) {
      if (!isRecord(target)) {
        fail(`${at}.target`, "an object or null");
      } else {
        for (const key of Object.keys(target)) {
          if (!TARGET_KEYS.has(key)) fail(`${at}.target.${key}`, "unknown field");
        }
        const { min, max, unit } = target;
        const unitOk = unit === "reps" || unit === "seconds";
        if (!unitOk) fail(`${at}.target.unit`, "reps or seconds");
        if (typeof min !== "number" || !Number.isInteger(min) || min < 1) {
          fail(`${at}.target.min`, "a whole number at least 1");
        }
        if (typeof max !== "number" || !Number.isInteger(max) || max < 1) {
          fail(`${at}.target.max`, "a whole number at least 1");
        } else if (typeof min === "number" && Number.isInteger(min) && max < min) {
          fail(`${at}.target.max`, "at least min");
        }
        if (unitOk) {
          const cap = unit === "seconds" ? MAX_DURATION_SEC : MAX_REPS;
          if (typeof max === "number" && Number.isInteger(max) && max > cap) {
            fail(`${at}.target.max`, `at most ${cap}`);
          }
          if (allVariantsResolved && variantMetrics.length > 0) {
            const allDuration = variantMetrics.every((m) => m === "duration");
            const allReps = variantMetrics.every((m) => m !== "duration");
            if (unit === "seconds" && !allDuration) {
              fail(`${at}.target.unit`, "seconds only when every variant is a timed hold");
            } else if (unit === "reps" && !allReps) {
              fail(`${at}.target.unit`, "reps only when every variant counts reps");
            }
          }
        }
      }
    }
  });

  return problems;
}

export function isValidRoutine(routine: unknown): routine is Routine {
  return validateRoutine(routine).length === 0;
}

function normalizeDefinition(def: ExerciseDefinition): ExerciseDefinition {
  const label = def.label.trim();
  return def.metric_type === "duration"
    ? {
        id: def.id,
        label,
        unit_label: unitLabelFor("duration", def.timing),
        metric_type: "duration",
        timing: def.timing,
      }
    : {
        id: def.id,
        label,
        unit_label: unitLabelFor(def.metric_type),
        metric_type: def.metric_type,
      };
}

function normalizeSlot(slot: RoutineSlot): RoutineSlot {
  const exercise_ids = [...slot.exercise_ids] as [string, ...string[]];
  const nonCatalogue = exercise_ids.filter((id) => !catalogueExercise(id));
  const custom_exercises =
    nonCatalogue.length > 0 && slot.custom_exercises
      ? Object.fromEntries(
          nonCatalogue
            .filter((id) => slot.custom_exercises && Object.hasOwn(slot.custom_exercises, id))
            .map((id) => [id, normalizeDefinition(slot.custom_exercises![id])]),
        )
      : undefined;
  const choice =
    exercise_ids.length > 1 && slot.choice
      ? {
          label: slot.choice.label.trim(),
          ...(slot.choice.ask_first ? { ask_first: true as const } : {}),
        }
      : undefined;
  const target: Target | null = slot.target
    ? { min: slot.target.min, max: slot.target.max, unit: slot.target.unit }
    : null;
  return {
    slot: slot.slot,
    kind: slot.kind,
    exercise_ids,
    ...(custom_exercises && Object.keys(custom_exercises).length > 0 ? { custom_exercises } : {}),
    ...(choice ? { choice } : {}),
    sets: slot.sets,
    target,
    rest_sec: slot.rest_sec,
  };
}

/** Canonical, clean copy of a routine suitable for storage and comparison. */
export function normalizeRoutine(routine: Routine): Routine {
  return {
    key: routine.key,
    title: routine.title.trim(),
    position: routine.position,
    in_rotation: routine.in_rotation,
    slots: routine.slots.map(normalizeSlot),
  };
}

function sameDefinition(a: ExerciseDefinition, b: ExerciseDefinition): boolean {
  if (a.id !== b.id || a.label !== b.label || a.unit_label !== b.unit_label || a.metric_type !== b.metric_type) {
    return false;
  }
  return a.metric_type === "duration" && b.metric_type === "duration" ? a.timing === b.timing : true;
}

function sameTarget(a: Target | null, b: Target | null): boolean {
  if (a === null || b === null) return a === b;
  return a.min === b.min && a.max === b.max && a.unit === b.unit;
}

function sameChoice(a: RoutineSlot["choice"], b: RoutineSlot["choice"]): boolean {
  if (!a || !b) return !a && !b;
  return a.label === b.label && Boolean(a.ask_first) === Boolean(b.ask_first);
}

function sameSlot(a: RoutineSlot, b: RoutineSlot): boolean {
  if (
    a.slot !== b.slot ||
    a.kind !== b.kind ||
    a.sets !== b.sets ||
    a.rest_sec !== b.rest_sec ||
    a.exercise_ids.length !== b.exercise_ids.length ||
    !sameChoice(a.choice, b.choice) ||
    !sameTarget(a.target, b.target)
  ) {
    return false;
  }
  for (let i = 0; i < a.exercise_ids.length; i++) {
    if (a.exercise_ids[i] !== b.exercise_ids[i]) return false;
  }
  const ac = a.custom_exercises;
  const bc = b.custom_exercises;
  const aKeys = ac ? Object.keys(ac).sort() : [];
  const bKeys = bc ? Object.keys(bc).sort() : [];
  if (aKeys.length !== bKeys.length) return false;
  for (let i = 0; i < aKeys.length; i++) {
    if (aKeys[i] !== bKeys[i]) return false;
    if (!sameDefinition(ac![aKeys[i]], bc![bKeys[i]])) return false;
  }
  return true;
}

/**
 * Structural equality between two routines, independent of Postgres jsonb key
 * ordering, so lost-response retries match cleanly (W4-6).
 */
export function compareRoutines(a: Routine, b: Routine): boolean {
  const x = normalizeRoutine(a);
  const y = normalizeRoutine(b);
  if (
    x.key !== y.key ||
    x.title !== y.title ||
    x.position !== y.position ||
    x.in_rotation !== y.in_rotation ||
    x.slots.length !== y.slots.length
  ) {
    return false;
  }
  for (let i = 0; i < x.slots.length; i++) {
    if (!sameSlot(x.slots[i], y.slots[i])) return false;
  }
  return true;
}
