// What the logger needs to know about an exercise, catalogued or custom
// (private plan §4 "Custom", ADR-014). A custom exercise has no table: its
// definition lives in the finished workouts that use it, so the picker is
// rebuilt from the catalogue plus those workouts on any device.

import { CATALOGUE, catalogueExercise, type CatalogueExercise } from "./catalogue.ts";
import type { LocalExercise } from "./draft.ts";
import { compareByStart } from "./history.ts";
import { STRONG_LABELS } from "./strong-labels.ts";
import type { MetricType, TimingConvention, WorkoutSummary } from "./types.ts";

export type ExerciseDefinition =
  | { id: string; label: string; unit_label: string; metric_type: "weight_reps" | "bw_plus" }
  | { id: string; label: string; unit_label: string; metric_type: "duration"; timing: TimingConvention };

/** Longest name a new custom exercise may have, in characters. */
export const MAX_EXERCISE_NAME_LENGTH = 80;
/** Every custom exercise ID starts with this; catalogue IDs never do. */
export const CUSTOM_ID_PREFIX = "custom:";

export function unitLabelFor(metric: MetricType, timing?: TimingConvention): string {
  if (metric === "duration") return timing === "per_side" ? "s per side" : "s";
  return metric === "bw_plus" ? "kg added" : "kg";
}

function make(
  id: string,
  label: string,
  metric: MetricType,
  timing: TimingConvention | undefined,
  unitLabel = unitLabelFor(metric, timing),
): ExerciseDefinition {
  return metric === "duration"
    ? { id, label, unit_label: unitLabel, metric_type: "duration", timing: timing ?? "single" }
    : { id, label, unit_label: unitLabel, metric_type: metric };
}

/** A catalogue entry as a definition; undefined when the ID isn't catalogued. */
export function catalogueDefinition(id: string): ExerciseDefinition | undefined {
  const entry = catalogueExercise(id);
  if (!entry) return undefined;
  return make(entry.id, entry.label, entry.metric_type, entry.metric_type === "duration" ? entry.timing : undefined, entry.unit_label);
}

/**
 * Exercises outside the catalogue that finished workouts use (custom ones,
 * and imported ones the catalogue doesn't map), each as it was last logged,
 * sorted by name.
 */
export function customExercises(history: readonly WorkoutSummary[]): ExerciseDefinition[] {
  const latest = new Map<string, { workout: WorkoutSummary; definition: ExerciseDefinition }>();
  for (const workout of history) {
    for (const entry of workout.exercises) {
      if (CATALOGUE.has(entry.exercise_id)) continue;
      const seen = latest.get(entry.exercise_id);
      if (seen && compareByStart(workout, seen.workout) < 0) continue;
      latest.set(entry.exercise_id, {
        workout,
        definition: make(entry.exercise_id, entry.label, entry.metric_type, entry.metric_type === "duration" ? entry.timing : undefined),
      });
    }
  }
  return [...latest.values()]
    .map(({ definition }) => definition)
    .sort((a, b) => a.label.localeCompare(b.label, "en") || (a.id < b.id ? -1 : 1));
}

/** Every catalogue exercise the owner can still log. */
export const LOGGABLE_CATALOGUE: readonly ExerciseDefinition[] = [...CATALOGUE.values()].flatMap((entry) => {
  const definition = entry.historical ? undefined : catalogueDefinition(entry.id);
  return definition ? [definition] : [];
});

/**
 * Merges two custom-exercise lists (such as finished workouts and routine
 * templates), preserving `primary` definitions when an ID appears in both,
 * excluding catalogue IDs, and sorting by label then ID (#33, ADR-014).
 */
export function mergeCustomExercises(
  primary: readonly ExerciseDefinition[],
  secondary: readonly ExerciseDefinition[],
): ExerciseDefinition[] {
  const byId = new Map<string, ExerciseDefinition>();
  for (const entry of primary) {
    if (!CATALOGUE.has(entry.id)) byId.set(entry.id, entry);
  }
  for (const entry of secondary) {
    if (!CATALOGUE.has(entry.id) && !byId.has(entry.id)) byId.set(entry.id, entry);
  }
  return [...byId.values()].sort((a, b) => a.label.localeCompare(b.label, "en") || (a.id < b.id ? -1 : 1));
}

/** `customs` plus the exercises outside the catalogue that the open workout adds to them, by name. */
export function withOpenExercises(
  customs: readonly ExerciseDefinition[],
  open: readonly LocalExercise[],
): ExerciseDefinition[] {
  const byId = new Map(customs.map((entry) => [entry.id, entry]));
  for (const entry of open) {
    if (CATALOGUE.has(entry.exercise_id) || byId.has(entry.exercise_id)) continue;
    byId.set(
      entry.exercise_id,
      make(entry.exercise_id, entry.label, entry.metric_type, entry.metric_type === "duration" ? entry.timing : undefined, entry.unit_label),
    );
  }
  return [...byId.values()].sort((a, b) => a.label.localeCompare(b.label, "en"));
}

/**
 * A name reduced to its letters and digits, as both custom IDs and name
 * matching use it: "Pull Up", "pull-up", "Pull-up" and "Pullup" are all
 * "pullup". Separators are dropped, not replaced, so leaving one out
 * can't start a second history (ADR-014).
 */
export function nameKey(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

/** The metric part of a custom ID. */
const KINDS = {
  reps: { metric: "weight_reps" },
  bw: { metric: "bw_plus" },
  hold: { metric: "duration", timing: "single" },
  hold_side: { metric: "duration", timing: "per_side" },
} as const satisfies Record<string, { metric: MetricType; timing?: TimingConvention }>;

type CustomKind = keyof typeof KINDS;

function kindOf(metric: MetricType, timing: TimingConvention | undefined): CustomKind {
  if (metric === "duration") return timing === "per_side" ? "hold_side" : "hold";
  return metric === "bw_plus" ? "bw" : "reps";
}

const CUSTOM_ID = /^custom:(reps|bw|hold|hold_side):[a-z0-9]+$/;

/**
 * The stable ID a new custom exercise gets from its name and metric:
 * "Hip thrust" as load × reps is "custom:reps:hipthrust". The metric is
 * part of the ID, so two devices that name the same exercise with
 * different metrics keep two histories (ADR-014). "" when the name has no
 * letter or digit.
 */
export function customExerciseId(name: string, metric: MetricType, timing?: TimingConvention): string {
  const key = nameKey(name);
  return key === "" ? "" : `${CUSTOM_ID_PREFIX}${kindOf(metric, timing)}:${key}`;
}

/**
 * Whether an ID in the custom namespace fits the exercise's metric. IDs
 * outside it (catalogue and imported ones) aren't checked here.
 */
export function customIdFits(id: string, metric: MetricType, timing: TimingConvention | undefined): boolean {
  if (!id.startsWith(CUSTOM_ID_PREFIX)) return true;
  const match = CUSTOM_ID.exec(id);
  if (!match) return false;
  const kind = KINDS[match[1] as CustomKind];
  return kind.metric === metric && ("timing" in kind ? kind.timing === timing : timing === undefined);
}

export type NewExercise =
  | { ok: true; definition: ExerciseDefinition }
  /**
   * The name is taken: by one exercise (offer it), several (the owner picks
   * one), or none they can log (an import-only entry).
   */
  | { ok: false; matches: ExerciseDefinition[]; message: string };

/** The exercises in `known` that a name means: same name key, or a Strong spelling of one. */
export function exercisesNamed(name: string, known: readonly ExerciseDefinition[]): ExerciseDefinition[] {
  const key = nameKey(name);
  if (key === "") return [];
  const aliased = new Set(
    Object.entries(STRONG_LABELS)
      .filter(([label]) => nameKey(label) === key)
      .map(([, mapping]) => mapping.exercise_id),
  );
  return known.filter((entry) => nameKey(entry.label) === key || aliased.has(entry.id));
}

/** A catalogue entry kept for imported history only that this name means. */
function historicalNamed(name: string): CatalogueExercise | undefined {
  const key = nameKey(name);
  const aliased = new Set(
    Object.entries(STRONG_LABELS)
      .filter(([label]) => nameKey(label) === key)
      .map(([, mapping]) => mapping.exercise_id),
  );
  return [...CATALOGUE.values()].find(
    (entry) => entry.historical && (nameKey(entry.label) === key || aliased.has(entry.id)),
  );
}

function describe(entry: ExerciseDefinition): string {
  return `${entry.label} (${entry.unit_label})`;
}

/**
 * A new custom exercise from a name and a metric. A name that means an
 * exercise the owner can already log, after ignoring case, spaces and
 * punctuation, or by Strong's spelling, returns that exercise with its own
 * ID instead of a second one.
 */
export function newCustomExercise(
  name: string,
  metric: MetricType,
  timing: TimingConvention | undefined,
  known: readonly ExerciseDefinition[],
): NewExercise {
  const label = name.trim().replace(/\s+/g, " ");
  if (label === "") return { ok: false, matches: [], message: "Give the exercise a name." };
  if ([...label].length > MAX_EXERCISE_NAME_LENGTH) {
    return { ok: false, matches: [], message: `At most ${MAX_EXERCISE_NAME_LENGTH} characters.` };
  }
  const id = customExerciseId(label, metric, timing);
  if (id === "") return { ok: false, matches: [], message: "Use at least one letter or digit in the name." };
  const matches = [...new Map([...exercisesNamed(label, known), ...known.filter((entry) => entry.id === id)].map((entry) => [entry.id, entry])).values()];
  if (matches.length === 1) {
    return { ok: false, matches, message: `${matches[0].label} is already in the list. Use that one, or another name.` };
  }
  if (matches.length > 1) {
    return {
      ok: false,
      matches,
      message: `Already in the list: ${matches.map(describe).join(", ")}. Pick the one you mean, or use another name.`,
    };
  }
  const historical = historicalNamed(label);
  if (historical) {
    return {
      ok: false,
      matches: [],
      message: `${historical.label} only holds imported history. Pick a variant from the list, or use another name.`,
    };
  }
  return { ok: true, definition: make(id, label, metric, metric === "duration" ? (timing ?? "single") : undefined) };
}
