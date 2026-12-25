// Pure export formatters and request parsing (#37, W4-1, W4-2).
// Relative imports only so Node unit tests run directly (ADR-011).

import { addDays, attendance, countPeriods, localDate, TIME_ZONE } from "./attendance.ts";
import { countsTowardRecords, exerciseLabel } from "./catalogue.ts";
import {
  formatClock,
  formatDecimal,
  formatDuration,
  formatLoadWithUnit,
  formatSet,
  formatTarget,
} from "./format.ts";
import { compareByStart } from "./history.ts";
import {
  beatsBodyweightSet,
  bodyweightPoints,
  e1rmPoints,
  liftPoints,
  loggedExercises,
  type LoggedExercise,
} from "./lift-graph.ts";
import { recaps } from "./recap.ts";
import { recordsFor } from "./records.ts";
import { DEFAULT_ROUTINE_LIST, sortRoutines, type Routine } from "./routines.ts";
import type { BodyMetric, ExerciseEntry, LoggedSet, Workout } from "./types.ts";
import { normalizeRoutine } from "./validate-routine.ts";
import { rollingAverage, roundWeight } from "./weight.ts";

export type ExportRange = "30d" | "90d" | "all";

export const EXPORT_RANGES: readonly { id: ExportRange; label: string }[] = [
  { id: "30d", label: "30D" },
  { id: "90d", label: "90D" },
  { id: "all", label: "All" },
];

export type ExportFormat = "markdown" | "json";

export type ExportRequest =
  | { format: "markdown"; range: ExportRange }
  | { format: "json" };

/**
 * Validates an export request at runtime before touching Supabase (R2-N7).
 * Rejects unknown formats, invalid ranges, and ranged JSON backup requests.
 */
export function parseExportRequest(input: unknown): ExportRequest | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  if (record.format === "json") {
    return record.range === undefined ? { format: "json" } : null;
  }
  if (record.format === "markdown") {
    if (record.range === "30d" || record.range === "90d" || record.range === "all") {
      return { format: "markdown", range: record.range };
    }
    return null;
  }
  return null;
}

/** Download filename anchored to the owner's Europe/Amsterdam calendar date. */
export function exportFilename(format: ExportFormat, now: Date): string {
  const today = localDate(now);
  return format === "markdown"
    ? `lift-tracker-digest-${today}.md`
    : `lift-tracker-backup-${today}.json`;
}

export interface JsonBackup {
  schema_version: 1;
  exported_at: string;
  time_zone: typeof TIME_ZONE;
  routines: Routine[];
  workouts: Workout[];
  body_metrics: BodyMetric[];
}

function projectSet(set: LoggedSet): LoggedSet {
  return {
    weight_kg: set.weight_kg,
    reps: set.reps,
    duration_sec: set.duration_sec,
    is_warmup: set.is_warmup,
  };
}

function projectExercise(entry: ExerciseEntry): ExerciseEntry {
  const base = {
    exercise_id: entry.exercise_id,
    label: entry.label,
    ...(entry.substitute_for !== undefined ? { substitute_for: entry.substitute_for } : {}),
    sets: entry.sets.map(projectSet),
  };
  return entry.metric_type === "duration"
    ? { ...base, metric_type: "duration", timing: entry.timing }
    : { ...base, metric_type: entry.metric_type };
}

function projectWorkout(workout: Workout): Workout {
  const common = {
    id: workout.id,
    started_at: workout.started_at,
    ended_at: workout.ended_at,
    title: workout.title,
    note: workout.note,
    exercises: workout.exercises.map(projectExercise),
  };
  if (workout.source === "preset") {
    return { ...common, source: "preset", routine_key: workout.routine_key, import_key: null };
  }
  if (workout.source === "strong_import") {
    return { ...common, source: "strong_import", routine_key: null, import_key: workout.import_key };
  }
  return { ...common, source: "custom", routine_key: null, import_key: null };
}

function projectBodyMetric(metric: BodyMetric): BodyMetric {
  return {
    logged_date: metric.logged_date,
    weight_kg: metric.weight_kg,
    waist_cm: metric.waist_cm,
  };
}

function deduplicateWorkouts(workouts: readonly Workout[]): Workout[] {
  const ordered = [...workouts].sort(compareByStart);
  const seen = new Set<string>();
  const unique: Workout[] = [];
  for (const workout of ordered) {
    if (seen.has(workout.id)) continue;
    seen.add(workout.id);
    unique.push(workout);
  }
  return unique;
}

function sortMetrics(metrics: readonly BodyMetric[]): BodyMetric[] {
  return [...metrics].sort((a, b) =>
    a.logged_date < b.logged_date ? -1 : a.logged_date > b.logged_date ? 1 : 0,
  );
}

/**
 * Full lossless JSON backup of all routines, workouts and body metrics (W4-2,
 * R1-4, #33). Never filtered by range; explicitly projects training fields and
 * omits database/concurrency metadata (`owner_id`, `workouts.revision`,
 * `body_metrics.id`, `routine_templates.revision`, and
 * `routine_templates.updated_at`).
 */
export function buildJsonBackup(
  workouts: readonly Workout[],
  bodyMetrics: readonly BodyMetric[],
  now: Date,
  routines: readonly Routine[] = DEFAULT_ROUTINE_LIST,
): JsonBackup {
  return {
    schema_version: 1,
    exported_at: now.toISOString(),
    time_zone: TIME_ZONE,
    routines: sortRoutines(routines).map(normalizeRoutine),
    workouts: deduplicateWorkouts(workouts).map(projectWorkout),
    body_metrics: sortMetrics(bodyMetrics).map(projectBodyMetric),
  };
}

export function formatJsonBackup(
  workouts: readonly Workout[],
  bodyMetrics: readonly BodyMetric[],
  now: Date,
  routines: readonly Routine[] = DEFAULT_ROUTINE_LIST,
): string {
  return `${JSON.stringify(buildJsonBackup(workouts, bodyMetrics, now, routines), null, 2)}\n`;
}

function formatSignedDelta(delta: number, unit: string): string {
  const rounded = roundWeight(delta);
  if (rounded === 0) return `0 ${unit}`;
  const sign = rounded > 0 ? "+" : "−";
  return `${sign}${formatDecimal(Math.abs(rounded))} ${unit}`;
}

function formatKgOneDecimal(value: number): string {
  return `${formatDecimal(roundWeight(value))} kg`;
}

function digestBounds(
  range: ExportRange,
  today: string,
  workouts: readonly Workout[],
  metrics: readonly BodyMetric[],
): { from: string | null; to: string } {
  if (range === "30d") return { from: addDays(today, -29), to: today };
  if (range === "90d") return { from: addDays(today, -89), to: today };
  let earliest: string | null = null;
  for (const workout of workouts) {
    const date = localDate(workout.started_at);
    if (earliest === null || date < earliest) earliest = date;
  }
  for (const metric of metrics) {
    if (earliest === null || metric.logged_date < earliest) earliest = metric.logged_date;
  }
  if (earliest === null) return { from: null, to: today };
  return { from: earliest > today ? today : earliest, to: today };
}

function rangeDescription(range: ExportRange, from: string | null, to: string): string {
  if (range === "30d") return `Last 30 days (${from} to ${to})`;
  if (range === "90d") return `Last 90 days (${from} to ${to})`;
  return from === null ? "All history (no entries)" : `All history (${from} to ${to})`;
}

function formatRoutinesSection(routines: readonly Routine[]): string[] {
  const lines = ["## Routines"];
  for (const routine of sortRoutines(routines)) {
    const rotationNote = routine.in_rotation ? "" : " (not in rotation)";
    lines.push("", `### ${routine.title}${rotationNote}`);
    for (const slot of routine.slots) {
      const names = slot.exercise_ids
        .map((id) => exerciseLabel(id, slot.custom_exercises?.[id]?.label ?? id))
        .join(" / ");
      const kind = slot.kind === "main" ? "" : ` (${slot.kind})`;
      const target = formatTarget(slot.target);
      const prescription = target ? `${slot.sets} × ${target}` : `${slot.sets} ${slot.sets === 1 ? "set" : "sets"}`;
      lines.push(`- ${names}${kind}: ${prescription}, rest ${formatClock(slot.rest_sec)}`);
    }
  }
  return lines;
}

function formatAttendanceSection(
  workoutsInWindow: readonly Workout[],
  workoutsAsOf: readonly Workout[],
  range: ExportRange,
  from: string | null,
  to: string,
  now: Date,
): string[] {
  const lines = ["## Attendance", ""];
  if (workoutsInWindow.length === 0) {
    lines.push("No workouts in this range.");
    return lines;
  }
  const weeks = attendance(workoutsInWindow, "week", now);
  const months = attendance(workoutsInWindow, "month", now);
  const activeWeeks = weeks.filter((period) => period.count > 0).length;
  const activeMonths = months.filter((period) => period.count > 0).length;
  // For fixed ranges (30d/90d), denominators cover the printed range rather
  // than starting late at the first logged workout (R1-2).
  const totalWeeks = range === "all" || from === null ? weeks.length : countPeriods(from, to, "week");
  const totalMonths = range === "all" || from === null ? months.length : countPeriods(from, to, "month");
  const allTimeNote =
    range !== "all" && workoutsAsOf.length !== workoutsInWindow.length
      ? ` (${workoutsAsOf.length} all-time)`
      : "";
  // When All history starts at an earlier weigh-in than the first workout,
  // note the first workout date so the attendance span isn't ambiguous (R2-N1).
  const firstWorkoutDate = localDate(workoutsInWindow[0].started_at);
  const sinceNote = range === "all" && from !== null && firstWorkoutDate > from ? ` (since ${firstWorkoutDate})` : "";
  lines.push(`- Sessions: ${workoutsInWindow.length}${allTimeNote}`);
  lines.push(`- Active weeks: ${activeWeeks} / ${totalWeeks}${sinceNote}`);
  lines.push(`- Active months: ${activeMonths} / ${totalMonths}${sinceNote}`);
  return lines;
}

function formatBodyMetricsSection(
  allMetrics: readonly BodyMetric[],
  metricsInWindow: readonly BodyMetric[],
  from: string | null,
  today: string,
): string[] {
  const lines = ["## Body Metrics", ""];
  const allWeights = allMetrics.filter((row): row is BodyMetric & { weight_kg: number } => row.weight_kg !== null);
  const allWaists = allMetrics.filter((row): row is BodyMetric & { waist_cm: number } => row.waist_cm !== null);

  if (allWeights.length === 0 && allWaists.length === 0) {
    lines.push("No body metrics recorded.");
    return lines;
  }

  const windowWeights = metricsInWindow.filter(
    (row): row is BodyMetric & { weight_kg: number } => row.weight_kg !== null,
  );
  const windowWaists = metricsInWindow.filter(
    (row): row is BodyMetric & { waist_cm: number } => row.waist_cm !== null,
  );

  if (allWeights.length > 0) {
    const latest = allWeights[allWeights.length - 1];
    const [todayTrend] = rollingAverage(allMetrics, today, today);
    const avgPart =
      todayTrend.average !== null
        ? ` · 7-day avg ${formatKgOneDecimal(todayTrend.average)}`
        : "";
    lines.push(`- Latest weight: ${formatKgOneDecimal(latest.weight_kg)} (${latest.logged_date})${avgPart}`);

    const firstWeightDate = allWeights[0].logged_date;
    const trendStart = from === null || from < firstWeightDate ? firstWeightDate : from;
    const trend = rollingAverage(allMetrics, trendStart, today).filter(
      (point): point is { date: string; average: number } => point.average !== null,
    );
    if (trend.length > 0) {
      const firstAvg = trend[0];
      const lastAvg = trend[trend.length - 1];
      if (firstAvg.date < lastAvg.date) {
        const delta = roundWeight(lastAvg.average) - roundWeight(firstAvg.average);
        lines.push(
          `- 7-day average trend: ${formatKgOneDecimal(firstAvg.average)} (${firstAvg.date}) → ${formatKgOneDecimal(lastAvg.average)} (${lastAvg.date}), ${formatSignedDelta(delta, "kg")}`,
        );
      } else if (todayTrend.average === null) {
        lines.push(`- 7-day average in range: ${formatKgOneDecimal(firstAvg.average)} (${firstAvg.date})`);
      }
    }

    if (windowWeights.length >= 2) {
      const first = windowWeights[0];
      const last = windowWeights[windowWeights.length - 1];
      const delta = roundWeight(last.weight_kg) - roundWeight(first.weight_kg);
      lines.push(
        `- Weight change in range: ${formatSignedDelta(delta, "kg")} (${formatKgOneDecimal(first.weight_kg)} on ${first.logged_date} → ${formatKgOneDecimal(last.weight_kg)} on ${last.logged_date})`,
      );
    }
  }

  if (allWaists.length > 0) {
    const latest = allWaists[allWaists.length - 1];
    lines.push(`- Latest waist: ${formatDecimal(latest.waist_cm)} cm (${latest.logged_date})`);
    if (windowWaists.length >= 2) {
      const first = windowWaists[0];
      const last = windowWaists[windowWaists.length - 1];
      const delta = roundWeight(last.waist_cm) - roundWeight(first.waist_cm);
      lines.push(
        `- Waist change in range: ${formatSignedDelta(delta, "cm")} (${formatDecimal(first.waist_cm)} cm on ${first.logged_date} → ${formatDecimal(last.waist_cm)} cm on ${last.logged_date})`,
      );
    }
  }

  return lines;
}

function formatExerciseSummaryLine(
  exercise: LoggedExercise,
  sessionsInWindow: number,
  allWorkouts: readonly Workout[],
): string {
  const parts: string[] = [];
  const records = recordsFor(allWorkouts, exercise.id);

  if (exercise.metric_type === "weight_reps") {
    const points = e1rmPoints(allWorkouts, exercise.id);
    if (points.length > 0) {
      const latest = points[points.length - 1];
      const best = points.reduce((top, point) => (point.e1rm > top.e1rm ? point : top));
      parts.push(
        `latest e1RM ${formatKgOneDecimal(latest.e1rm)} (${formatLoadWithUnit("weight_reps", latest.weight_kg)} × ${latest.reps} on ${localDate(latest.started_at)})`,
      );
      parts.push(
        `best e1RM ${formatKgOneDecimal(best.e1rm)} (${formatLoadWithUnit("weight_reps", best.weight_kg)} × ${best.reps})`,
      );
    }
  } else if (exercise.metric_type === "bw_plus") {
    const bw = bodyweightPoints(allWorkouts, exercise.id, "bw");
    const weighted = bodyweightPoints(allWorkouts, exercise.id, "weighted");
    if (bw.length > 0) {
      const latest = bw[bw.length - 1];
      const best = bw.reduce((top, point) => (beatsBodyweightSet(point, top) ? point : top));
      parts.push(`latest BW ${latest.reps} ${latest.reps === 1 ? "rep" : "reps"} (best ${best.reps})`);
    }
    if (weighted.length > 0) {
      const latest = weighted[weighted.length - 1];
      const best = weighted.reduce((top, point) => (beatsBodyweightSet(point, top) ? point : top));
      parts.push(
        `latest weighted ${formatLoadWithUnit("bw_plus", latest.weight_kg)} × ${latest.reps} (best ${formatLoadWithUnit("bw_plus", best.weight_kg)} × ${best.reps})`,
      );
    }
  } else if (exercise.metric_type === "duration") {
    const unit = exercise.timing === "per_side" ? "s/side" : "s";
    const points = liftPoints(allWorkouts, exercise.id, "none");
    if (points.length > 0) {
      const latest = points[points.length - 1];
      const best = points.reduce((top, point) => (point.best > top.best ? point : top));
      parts.push(`latest ${latest.best} ${unit} (${localDate(latest.started_at)}), best ${best.best} ${unit}`);
    }
  }

  if (exercise.metric_type !== "duration" && records.loads.length > 0) {
    const sortedLoads = [...records.loads].sort((a, b) => {
      if (a.weight_kg === null && b.weight_kg === null) return 0;
      if (a.weight_kg === null) return 1;
      if (b.weight_kg === null) return -1;
      return b.weight_kg - a.weight_kg;
    });
    const prs = sortedLoads.map((load) => {
      const label =
        load.weight_kg === null
          ? exercise.metric_type === "bw_plus"
            ? "BW ?"
            : "unknown load"
          : formatLoadWithUnit(exercise.metric_type, load.weight_kg);
      return `${label} × ${load.best}`;
    });
    parts.push(`lifetime PRs: ${prs.join(", ")}`);
  }

  const detail = parts.length > 0 ? parts.join(" · ") : "no working sets logged";
  const sessionsLabel = `${sessionsInWindow} ${sessionsInWindow === 1 ? "session" : "sessions"}`;
  return `- **${exercise.label}** (\`${exercise.unit_label}\`, ${sessionsLabel}): ${detail}`;
}

function formatExerciseSummarySection(
  allWorkouts: readonly Workout[],
  workoutsInWindow: readonly Workout[],
): string[] {
  const lines = ["## Exercise Summary", ""];
  const windowSessions = new Map<string, number>();
  for (const workout of workoutsInWindow) {
    for (const id of new Set(workout.exercises.map((entry) => entry.exercise_id))) {
      if (!countsTowardRecords(id)) continue;
      windowSessions.set(id, (windowSessions.get(id) ?? 0) + 1);
    }
  }
  const exercises = loggedExercises(allWorkouts).filter((entry) => windowSessions.has(entry.id));
  if (exercises.length === 0) {
    lines.push("No strength lifts in this range.");
    return lines;
  }
  for (const exercise of exercises) {
    lines.push(formatExerciseSummaryLine(exercise, windowSessions.get(exercise.id)!, allWorkouts));
  }
  return lines;
}

function formatWorkoutLogSection(
  allWorkouts: readonly Workout[],
  workoutsInWindow: readonly Workout[],
): string[] {
  const lines = ["## Workouts", ""];
  if (workoutsInWindow.length === 0) {
    lines.push("No workouts in this range.");
    return lines;
  }
  const recapById = recaps(allWorkouts);
  for (let i = 0; i < workoutsInWindow.length; i++) {
    const workout = workoutsInWindow[i];
    if (i > 0) lines.push("");
    const date = localDate(workout.started_at);
    const title = workout.title.replace(/\r?\n/g, " ").trim();
    const duration = formatDuration(workout.started_at, workout.ended_at, workout.source);
    const prs = recapById.get(workout.id)?.prs ?? new Set<LoggedSet>();

    lines.push(`### ${date} — ${title}${duration ? ` (${duration})` : ""}`);
    for (const entry of workout.exercises) {
      const name = exerciseLabel(entry.exercise_id, entry.label);
      const timing = entry.metric_type === "duration" && entry.timing === "per_side" ? " (per side)" : "";
      const sets = entry.sets
        .map((set) => `${set.is_warmup ? "W " : ""}${formatSet(entry.metric_type, set)}${prs.has(set) ? " ★" : ""}`)
        .join(", ");
      lines.push(`- ${name}${timing}: ${sets}`);
    }
    const note = workout.note?.trim();
    if (note) {
      const noteLines = note.split(/\r?\n/);
      lines.push(`> Note: ${noteLines[0]}`);
      for (let lineIndex = 1; lineIndex < noteLines.length; lineIndex++) {
        lines.push(`> ${noteLines[lineIndex]}`);
      }
    }
  }
  return lines;
}

/**
 * AI-coach-ready Markdown digest for `30d`, `90d`, or `all` history (W4-2).
 * Applies a single Europe/Amsterdam as-of `today` upper bound consistently
 * across every section (R1-3), while keeping all earlier history (`<= today`)
 * for lifetime PRs, `★` new-PR markers, and 7-day rolling weight averages.
 */
export function formatMarkdownDigest(
  workouts: readonly Workout[],
  bodyMetrics: readonly BodyMetric[],
  range: ExportRange,
  now: Date,
  routines: readonly Routine[] = DEFAULT_ROUTINE_LIST,
): string {
  const today = localDate(now);
  const workoutsAsOf = deduplicateWorkouts(workouts).filter((workout) => localDate(workout.started_at) <= today);
  const metricsAsOf = sortMetrics(bodyMetrics).filter((metric) => metric.logged_date <= today);
  const { from, to } = digestBounds(range, today, workoutsAsOf, metricsAsOf);

  const workoutsInWindow =
    range === "all"
      ? workoutsAsOf
      : workoutsAsOf.filter((workout) => localDate(workout.started_at) >= from!);

  const metricsInWindow =
    range === "all"
      ? metricsAsOf
      : metricsAsOf.filter((metric) => metric.logged_date >= from!);

  const sections: string[][] = [
    [
      "# Lift Tracker Export",
      "",
      `- Range: ${rangeDescription(range, from, to)}`,
      `- Exported: ${now.toISOString()}`,
      `- Time zone: ${TIME_ZONE}`,
    ],
    formatRoutinesSection(routines),
    formatAttendanceSection(workoutsInWindow, workoutsAsOf, range, from, to, now),
    formatBodyMetricsSection(metricsAsOf, metricsInWindow, from, today),
    formatExerciseSummarySection(workoutsAsOf, workoutsInWindow),
    formatWorkoutLogSection(workoutsAsOf, workoutsInWindow),
  ];

  return `${sections.map((section) => section.join("\n")).join("\n\n")}\n`;
}
