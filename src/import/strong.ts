// Reads a Strong CSV export into finished workouts (private plan §7,
// ADR-010). Pure: no file or network access, so tests run it on invented
// data. Problems are reported by category and line number, never by content.

import { catalogueExercise } from "../domain/catalogue.ts";
import { normalizeZero, toHundredths } from "../domain/decimal.ts";
import { STRONG_LABELS } from "../domain/strong-labels.ts";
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
import { ImportInputError, parseCsv, type CsvRow } from "./csv.ts";

/** Header names the export must have: Strong's own, matched by name. */
export const HEADERS = {
  date: "Date",
  timezone: "Timezone",
  workoutName: "Workout",
  duration: "Workout Duration (s)",
  exerciseName: "Exercise",
  setOrder: "Set",
  weight: "Weight (kg)",
  reps: "Reps",
  seconds: "Duration (s)",
} as const;

/**
 * Read when present. The export's other columns (`Group`, `RPE`,
 * `Rest Timer (s)`) have no place in the schema and are ignored.
 */
export const OPTIONAL_HEADERS = {
  exerciseNotes: "Exercise Notes",
  workoutNotes: "Workout Notes",
  distance: "Distance (m)",
} as const;

// The label map lives in the domain, so the logger can match Strong's
// spellings when the owner names a new exercise (ADR-014).
export { STRONG_LABELS };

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
  /** Each workout's first CSV line, so a report can point at it without its date. */
  firstLines: number[];
  problems: Problem[];
  rows: number;
  /** Labels without a mapping, with their set rows. */
  unmapped: Map<string, number>;
  /**
   * Each unmapped label's first CSV line. Labels are free text, so a report
   * points at them by line instead of printing them.
   */
  unmappedLines: Map<string, number>;
  /** Exercise notes are not stored; every source row with one is counted, so nothing is dropped silently. */
  exerciseNotesDropped: number;
  /** Distances are not stored; every source row with one other than zero is counted, unparsable ones included. */
  distancesDropped: number;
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
  /** The numeric offset in minutes, so equal offsets match whatever their spelling. */
  offsetMinutes: number;
  workoutName: string;
  duration: string;
  workoutNotes: string;
  label: string;
  setOrder: string;
  weight: string;
  reps: string;
  seconds: string;
}

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/;
const OFFSET = /^(?:UTC|GMT)?\s*([+-])(\d{1,2})(?::?(\d{2}))?$/;
// Strong writes `Area/City (+hh:mm) [abbr]`, the abbreviation sometimes left out.
const ZONE = /^[^()[\]]+\(([^()]+)\)(?:\s*\[[^\]]*\])?$/;

/**
 * The numeric UTC offset in `Timezone`, in minutes: from `Area/City (+hh:mm)`
 * with or without `[abbr]`, or a bare `+hh:mm`. The zone name is never
 * resolved, so every spelling of one offset reads the same.
 */
export function parseOffset(timezone: string): number | null {
  const zone = ZONE.exec(timezone.trim());
  const offset = OFFSET.exec((zone ? zone[1] : timezone).trim());
  if (!offset) return null;
  const minutes = (offset[1] === "-" ? -1 : 1) * (Number(offset[2]) * 60 + Number(offset[3] ?? 0));
  if (Number(offset[3] ?? 0) > 59 || minutes < -14 * 60 || minutes > 14 * 60) return null;
  return minutes;
}

/** A local `Date` plus the numeric UTC offset in `Timezone`, as UTC milliseconds. */
export function parseStart(date: string, timezone: string): number | null {
  const local = LOCAL.exec(date.trim());
  const minutes = parseOffset(timezone);
  if (!local || minutes === null) return null;
  const [y, mo, d, h, mi, s] = local.slice(1).map((part) => Number(part ?? 0));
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
  if (!header) throw new ImportInputError("The file is empty");
  const column = new Map(header.fields.map((name, index) => [name.trim(), index]));
  const missing = Object.values(HEADERS).filter((name) => !column.has(name));
  if (missing.length > 0) {
    throw new ImportInputError(`Missing columns: ${missing.join(", ")}`);
  }
  const read = (row: CsvRow, name: string) => {
    const index = column.get(name);
    return index === undefined ? "" : (row.fields[index] ?? "");
  };

  const problems: Problem[] = [];
  const problem = (category: ProblemCategory, line: number) => problems.push({ category, line });
  const result: StrongParseResult = {
    workouts: [],
    firstLines: [],
    problems,
    rows: records.length,
    unmapped: new Map(),
    unmappedLines: new Map(),
    exerciseNotesDropped: 0,
    distancesDropped: 0,
    loadsRounded: 0,
  };

  // Group rows by start instant, in file order.
  const groups = new Map<number, SourceRow[]>();
  for (const row of records) {
    // Counted on every source row, whatever else is wrong with it: neither
    // column is stored, and neither can block the import.
    if (read(row, OPTIONAL_HEADERS.exerciseNotes).trim() !== "") result.exerciseNotesDropped++;
    const distance = read(row, OPTIONAL_HEADERS.distance).trim();
    if (distance !== "" && Number(distance) !== 0) result.distancesDropped++;

    const start = parseStart(read(row, HEADERS.date), read(row, HEADERS.timezone));
    const offsetMinutes = parseOffset(read(row, HEADERS.timezone));
    if (start === null || offsetMinutes === null) {
      problem("bad date or timezone", row.line);
      continue;
    }
    const source: SourceRow = {
      line: row.line,
      start,
      offsetMinutes,
      workoutName: read(row, HEADERS.workoutName).trim(),
      duration: read(row, HEADERS.duration).trim(),
      workoutNotes: read(row, OPTIONAL_HEADERS.workoutNotes).trim(),
      label: read(row, HEADERS.exerciseName).trim(),
      setOrder: read(row, HEADERS.setOrder).trim(),
      weight: read(row, HEADERS.weight),
      reps: read(row, HEADERS.reps),
      seconds: read(row, HEADERS.seconds),
    };
    const group = groups.get(start);
    if (group) group.push(source);
    else groups.set(start, [source]);
  }

  const variants = inferVariants([...groups.values()].flat(), result);

  for (const [start, rows] of [...groups.entries()].sort((a, b) => a[0] - b[0])) {
    const first = rows[0];
    const note = rows.find((row) => row.workoutNotes !== "")?.workoutNotes ?? null;
    const inconsistent = rows.find(
      (row) =>
        row.workoutName !== first.workoutName ||
        row.duration !== first.duration ||
        row.offsetMinutes !== first.offsetMinutes ||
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
    result.firstLines.push(first.line);
  }
  return result;
}

/** Each label's variant: mapped to the catalogue, or derived from its rows. */
function inferVariants(
  rows: SourceRow[],
  { unmapped, unmappedLines }: Pick<StrongParseResult, "unmapped" | "unmappedLines">,
): Map<string, Variant> {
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
    unmappedLines.set(label, Math.min(...labelRows.map((row) => row.line)));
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
