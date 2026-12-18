// Reads a Strong CSV export into finished workouts (private plan §7,
// ADR-010). Pure: no file or network access, so tests run it on invented
// data. Problems are reported by category and line number, never by content.

import { catalogueExercise } from "../domain/catalogue.ts";
import { normalizeZero, toHundredths } from "../domain/decimal.ts";
import type {
  ExerciseEntry,
  LoggedSet,
  MetricType,
  TimingConvention,
  Workout,
} from "../domain/types.ts";
import {
  MAX_DURATION_SEC,
  MAX_LOAD_KG,
  MAX_REPS,
  validateWorkout,
} from "../domain/validate.ts";
import { parseCsv, type CsvRow } from "./csv.ts";

/** Header names the export must have. */
export const HEADERS = {
  date: "Date",
  timezone: "Timezone",
  workoutName: "Workout Name",
  duration: "Workout Duration (s)",
  exerciseName: "Exercise Name",
  setOrder: "Set Order",
  weight: "Weight (kg)",
  reps: "Reps",
  seconds: "Seconds",
} as const;

/** Read when present. */
export const OPTIONAL_HEADERS = {
  setNotes: "Notes",
  workoutNotes: "Workout Notes",
} as const;

interface LabelMapping {
  exercise_id: string;
  /** Strong exports assistance as a load; store it as a negative load. */
  assistance?: true;
}

/**
 * Exact Strong labels to catalogue IDs. The §7 rows are settled: `Pull Up`,
 * `Chest Dip (Assisted)`, `Chest Dip` (D5) and the two DB overhead presses.
 * The rest are Strong's built-in names, to be confirmed against a fresh
 * export: a label not listed here is reported and imported under a derived
 * `strong:` ID, never guessed onto a catalogue ID.
 */
export const STRONG_LABELS: Readonly<Record<string, LabelMapping>> = {
  "Pull Up": { exercise_id: "pull_up" },
  "Chest Dip (Assisted)": { exercise_id: "chest_dip_bw", assistance: true },
  "Chest Dip": { exercise_id: "chest_dip_unconfirmed" },
  "Seated Overhead Press (Dumbbell)": { exercise_id: "seated_db_overhead_press" },
  "Overhead Press (Dumbbell)": { exercise_id: "db_overhead_press" },
  "Incline Bench Press (Dumbbell)": { exercise_id: "incline_db_press" },
  "Seated Leg Curl (Machine)": { exercise_id: "seated_leg_curl" },
  "Lateral Raise (Dumbbell)": { exercise_id: "db_lateral_raise" },
  "Triceps Extension (Machine)": { exercise_id: "triceps_extension" },
  "Seated Calf Raise (Machine)": { exercise_id: "seated_calf_raise" },
  "Seated Row (Machine)": { exercise_id: "seated_machine_row" },
  "Leg Press": { exercise_id: "leg_press" },
  "Bicep Curl (Dumbbell)": { exercise_id: "db_bicep_curl" },
  "Standing Calf Raise (Machine)": { exercise_id: "standing_calf_raise" },
  "Calf Press on Leg Press": { exercise_id: "leg_press_calf_raise" },
  "Decline Crunch": { exercise_id: "weighted_decline_crunch" },
  "Running (Treadmill)": { exercise_id: "treadmill" },
  "Walking (Treadmill)": { exercise_id: "treadmill" },
};

export type ProblemCategory =
  | "bad date or timezone"
  | "bad workout duration"
  | "bad number"
  | "unknown set order"
  | "missing load"
  | "negative load on a weighted exercise"
  | "no reps"
  | "no seconds"
  | "reps on a timed exercise"
  | "value out of range"
  | "inconsistent workout fields"
  | "workout title too long"
  | "workout note too long"
  | "invalid workout";

/** What each problem does to the import. */
export const PROBLEM_EFFECT: Readonly<Record<ProblemCategory, string>> = {
  "bad date or timezone": "row skipped",
  "bad workout duration": "workout skipped",
  "bad number": "row skipped",
  "unknown set order": "row skipped",
  "missing load": "row skipped",
  "negative load on a weighted exercise": "row skipped",
  "no reps": "row skipped",
  "no seconds": "row skipped",
  "reps on a timed exercise": "row skipped",
  "value out of range": "row skipped",
  "inconsistent workout fields": "imported with the first row's values",
  "workout title too long": "workout skipped",
  "workout note too long": "workout skipped",
  "invalid workout": "workout skipped",
};

export interface Problem {
  category: ProblemCategory;
  line: number;
}

export interface StrongParseResult {
  workouts: Workout[];
  problems: Problem[];
  rows: number;
  /** Labels without a mapping, with their set rows. */
  unmapped: Map<string, number>;
  /** Set notes are not stored; counted so nothing is dropped silently. */
  setNotesDropped: number;
  /** Loads with more than two decimals, rounded to hundredths. */
  loadsRounded: number;
}

interface Variant {
  exercise_id: string;
  label: string;
  metric_type: MetricType;
  timing?: TimingConvention;
  assistance: boolean;
}

interface SourceRow {
  line: number;
  start: number;
  offset: string;
  workoutName: string;
  duration: string;
  workoutNotes: string;
  label: string;
  setOrder: string;
  weight: string;
  reps: string;
  seconds: string;
  setNotes: string;
}

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/;
const OFFSET = /^(?:UTC|GMT)?\s*([+-])(\d{1,2})(?::?(\d{2}))?$/;

/** A local `Date` plus a numeric UTC offset, as UTC milliseconds. */
export function parseStart(date: string, timezone: string): number | null {
  const local = LOCAL.exec(date.trim());
  const offset = OFFSET.exec(timezone.trim());
  if (!local || !offset) return null;
  const [y, mo, d, h, mi, s] = local.slice(1).map((part) => Number(part ?? 0));
  const minutes = (offset[1] === "-" ? -1 : 1) * (Number(offset[2]) * 60 + Number(offset[3] ?? 0));
  if (Number(offset[3] ?? 0) > 59 || minutes < -14 * 60 || minutes > 14 * 60) return null;
  const utc = Date.UTC(y, mo - 1, d, h, mi, s);
  const check = new Date(utc);
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) {
    return null;
  }
  return utc - minutes * 60_000;
}

/** The import key: unique per owner, from the UTC start instant. */
export function importKey(start: number): string {
  return `strong:${new Date(start).toISOString()}`;
}

function slug(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

function number(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : undefined;
}

export function parseStrongCsv(
  text: string,
  newId: () => string = () => crypto.randomUUID(),
): StrongParseResult {
  const [header, ...records] = parseCsv(text);
  if (!header) throw new Error("The file is empty");
  const column = new Map(header.fields.map((name, index) => [name.trim(), index]));
  const missing = Object.values(HEADERS).filter((name) => !column.has(name));
  if (missing.length > 0) {
    throw new Error(`Missing columns: ${missing.join(", ")}`);
  }
  const read = (row: CsvRow, name: string) => {
    const index = column.get(name);
    return index === undefined ? "" : (row.fields[index] ?? "");
  };

  const problems: Problem[] = [];
  const problem = (category: ProblemCategory, line: number) => problems.push({ category, line });
  const result: StrongParseResult = {
    workouts: [],
    problems,
    rows: records.length,
    unmapped: new Map(),
    setNotesDropped: 0,
    loadsRounded: 0,
  };

  // Group rows by start instant, in file order.
  const groups = new Map<number, SourceRow[]>();
  for (const row of records) {
    const start = parseStart(read(row, HEADERS.date), read(row, HEADERS.timezone));
    if (start === null) {
      problem("bad date or timezone", row.line);
      continue;
    }
    const source: SourceRow = {
      line: row.line,
      start,
      offset: read(row, HEADERS.timezone).trim(),
      workoutName: read(row, HEADERS.workoutName).trim(),
      duration: read(row, HEADERS.duration).trim(),
      workoutNotes: read(row, OPTIONAL_HEADERS.workoutNotes).trim(),
      label: read(row, HEADERS.exerciseName).trim(),
      setOrder: read(row, HEADERS.setOrder).trim(),
      weight: read(row, HEADERS.weight),
      reps: read(row, HEADERS.reps),
      seconds: read(row, HEADERS.seconds),
      setNotes: read(row, OPTIONAL_HEADERS.setNotes).trim(),
    };
    const group = groups.get(start);
    if (group) group.push(source);
    else groups.set(start, [source]);
  }

  const variants = inferVariants([...groups.values()].flat(), result.unmapped);

  for (const [start, rows] of [...groups.entries()].sort((a, b) => a[0] - b[0])) {
    const first = rows[0];
    const note = rows.find((row) => row.workoutNotes !== "")?.workoutNotes ?? null;
    const inconsistent = rows.find(
      (row) =>
        row.workoutName !== first.workoutName ||
        row.duration !== first.duration ||
        row.offset !== first.offset ||
        (row.workoutNotes !== "" && row.workoutNotes !== note),
    );
    if (inconsistent) problem("inconsistent workout fields", inconsistent.line);
    const duration = number(first.duration);
    if (duration === undefined || (duration !== null && (duration < 0 || !Number.isInteger(duration)))) {
      problem("bad workout duration", first.line);
      continue;
    }

    // Exercise instances: a run of rows with one label, in file order.
    const instances: SourceRow[][] = [];
    for (const row of rows) {
      const last = instances[instances.length - 1];
      if (last && last[0].label === row.label) last.push(row);
      else instances.push([row]);
    }

    const exercises: ExerciseEntry[] = [];
    for (const instance of instances) {
      const variant = variants.get(instance[0].label)!;
      const sets = orderSets(instance, problem)
        .map((row) => toSet(row, variant, result, problem))
        .filter((set): set is LoggedSet => set !== null);
      if (sets.length === 0) continue;
      exercises.push(
        variant.metric_type === "duration"
          ? {
              exercise_id: variant.exercise_id,
              label: variant.label,
              metric_type: "duration",
              timing: variant.timing ?? "single",
              sets,
            }
          : {
              exercise_id: variant.exercise_id,
              label: variant.label,
              metric_type: variant.metric_type,
              sets,
            },
      );
    }
    if (exercises.length === 0) continue;

    const workout: Workout = {
      id: newId(),
      started_at: new Date(start).toISOString(),
      ended_at: new Date(start + (duration ?? 0) * 1000).toISOString(),
      title: first.workoutName || "Strong workout",
      note,
      source: "strong_import",
      routine_key: null,
      import_key: importKey(start),
      exercises,
    };
    const invalid = validateWorkout(workout);
    if (invalid.length > 0) {
      // Name the field when it's one a real export can break; never its value.
      const field = (name: string) => invalid.some((p) => p.startsWith(`${name}:`));
      problem(
        field("title") ? "workout title too long" : field("note") ? "workout note too long" : "invalid workout",
        first.line,
      );
      continue;
    }
    result.workouts.push(workout);
  }
  return result;
}

/** Each label's variant: mapped to the catalogue, or derived from its rows. */
function inferVariants(rows: SourceRow[], unmapped: Map<string, number>): Map<string, Variant> {
  const byLabel = new Map<string, SourceRow[]>();
  for (const row of rows) {
    const list = byLabel.get(row.label);
    if (list) list.push(row);
    else byLabel.set(row.label, [row]);
  }
  const variants = new Map<string, Variant>();
  for (const [label, labelRows] of byLabel) {
    const mapping = STRONG_LABELS[label];
    const entry = mapping ? catalogueExercise(mapping.exercise_id) : undefined;
    if (mapping && entry) {
      variants.set(label, {
        exercise_id: entry.id,
        label: entry.label,
        metric_type: entry.metric_type,
        timing: entry.metric_type === "duration" ? entry.timing : undefined,
        assistance: mapping.assistance === true,
      });
      continue;
    }
    unmapped.set(label, labelRows.length);
    const base = `strong:${slug(label) || "unnamed"}`;
    let exerciseId = base;
    const used = new Set([...variants.values()].map((variant) => variant.exercise_id));
    for (let n = 2; used.has(exerciseId); n++) exerciseId = `${base}_${n}`;
    const timedOnly = labelRows.every((row) => (number(row.seconds) ?? 0) > 0 && !(number(row.reps) ?? 0));
    const loads = labelRows.map((row) => number(row.weight));
    const bodyweight = loads.some((load) => load === null || (load ?? 0) < 0);
    variants.set(label, {
      exercise_id: exerciseId,
      label: label || "Unnamed exercise",
      metric_type: timedOnly ? "duration" : bodyweight ? "bw_plus" : "weight_reps",
      timing: timedOnly ? "single" : undefined,
      assistance: false,
    });
  }
  return variants;
}

/**
 * Sorts an instance's rows by their set number. A tagged row (`W` for a
 * warm-up, or another letter) keeps its place after the numbered row before
 * it in the file, or goes first.
 */
function orderSets(
  rows: SourceRow[],
  problem: (category: ProblemCategory, line: number) => void,
): (SourceRow & { warmup: boolean })[] {
  let previous = 0;
  const keyed = rows.flatMap((row) => {
    const order = row.setOrder;
    if (/^\d+$/.test(order)) {
      previous = Number(order);
      return [{ row: { ...row, warmup: false }, key: previous }];
    }
    if (/^[WDF]$/i.test(order)) {
      return [{ row: { ...row, warmup: order.toUpperCase() === "W" }, key: previous + 0.5 }];
    }
    problem("unknown set order", row.line);
    return [];
  });
  return keyed.sort((a, b) => a.key - b.key).map(({ row }) => row);
}

function toSet(
  row: SourceRow & { warmup: boolean },
  variant: Variant,
  result: StrongParseResult,
  problem: (category: ProblemCategory, line: number) => void,
): LoggedSet | null {
  const weight = number(row.weight);
  const reps = number(row.reps);
  const seconds = number(row.seconds);
  if (weight === undefined || reps === undefined || seconds === undefined) {
    problem("bad number", row.line);
    return null;
  }
  if ((reps !== null && !Number.isInteger(reps)) || (seconds !== null && !Number.isInteger(seconds))) {
    problem("bad number", row.line);
    return null;
  }
  if (row.setNotes !== "") result.setNotesDropped++;

  if (variant.metric_type === "duration") {
    if (seconds === null || seconds <= 0) {
      problem("no seconds", row.line);
      return null;
    }
    if (reps !== null && reps !== 0) {
      problem("reps on a timed exercise", row.line);
      return null;
    }
    if (seconds > MAX_DURATION_SEC) {
      problem("value out of range", row.line);
      return null;
    }
    return { weight_kg: null, reps: null, duration_sec: seconds, is_warmup: row.warmup };
  }

  if (reps === null || reps <= 0) {
    problem("no reps", row.line);
    return null;
  }
  if (reps > MAX_REPS || (weight !== null && Math.abs(weight) > MAX_LOAD_KG)) {
    problem("value out of range", row.line);
    return null;
  }
  let load: number | null = null;
  if (weight !== null) {
    load = toHundredths(weight);
    if (Math.abs(load - weight) > 1e-9) result.loadsRounded++;
    if (variant.assistance) load = normalizeZero(-Math.abs(load));
  }
  if (variant.metric_type === "weight_reps") {
    if (load === null) {
      problem("missing load", row.line);
      return null;
    }
    if (load < 0) {
      problem("negative load on a weighted exercise", row.line);
      return null;
    }
  }
  return { weight_kg: load, reps, duration_sec: null, is_warmup: row.warmup };
}
