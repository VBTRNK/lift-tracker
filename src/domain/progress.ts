// Progress, lift page, and History year-strip rules (#85, P1–P5, M1–M2, L1–L6).
// Pure and relative-imports-only so Node unit tests run directly (ADR-011).

import { addDays, counted, localDate, periodStart } from "./attendance.ts";
import { MUSCLE_GROUPS } from "./catalogue.ts";
import { niceTicks } from "./chart.ts";
import {
  formatDay,
  formatDayIn,
  formatDayYear,
  formatDecimal,
  formatLoad,
  formatLoadWithUnit,
  formatMonthShort,
  formatMonthYearShort,
  formatSet,
} from "./format.ts";
import { deduplicateWorkouts, instant } from "./history.ts";
import {
  bodyweightPoints,
  e1rmPoints,
  groupLoggedExercises,
  liftPoints,
  loggedExercises,
  workoutsWith,
  type LoggedExercise,
  type RoutineSlotSource,
} from "./lift-graph.ts";
import { liftPlots } from "./lift-plot.ts";
import type { Routine } from "./routines.ts";
import type { LoggedSet, MetricType, Workout } from "./types.ts";
import { volumeGroupFor, type VolumeGroup, type WeeklyVolume } from "./volume.ts";

/* ---------- the week's plan (P1–P4) ---------- */

/** Structural subset of `RoutinesRead` so domain code stays independent of `src/lib/`. */
export type RoutinesPlanRead =
  | { status: "error" }
  | { status: "unsupported"; routines: readonly Routine[] }
  | {
      status: "ok";
      items: readonly (
        | { status: "ok"; routine: Routine }
        | { status: "invalid"; inRotation: boolean }
      )[];
    };

/**
 * The plan per muscle group from one round of the rotation (P1, P4).
 * Null when the read failed, an unreadable routine is in rotation, or nothing rotates.
 */
export function weekPlan(read: RoutinesPlanRead): Record<string, number> | null {
  if (read.status === "error") return null;
  const routines: Routine[] = read.status === "unsupported" ? [...read.routines] : [];
  if (read.status === "ok") {
    for (const item of read.items) {
      if (item.status === "ok") routines.push(item.routine);
      else if (item.inRotation) return null;
    }
  }
  const plan: Record<string, number> = {};
  for (const routine of routines) {
    if (!routine.in_rotation) continue;
    for (const slot of routine.slots) {
      const group = volumeGroupFor(slot.exercise_ids[0]);
      if (group) plan[group] = (plan[group] ?? 0) + slot.sets;
    }
  }
  return Object.keys(plan).length > 0 ? plan : null;
}

export interface WeeklySetRow {
  group: VolumeGroup;
  done: number;
  plan: number | null;
  avg: number;
}

/**
 * Rows for "Sets this week" (P2–P3): fixed anatomical order, plus "Other" only
 * when at least one of done, plan or 4-week average is non-zero.
 */
export function weeklySetsRows(
  volume: WeeklyVolume,
  plan: Readonly<Record<string, number>> | null,
): WeeklySetRow[] {
  const doneBy = new Map(volume.this_week.rows.map((r) => [r.group, r.sets]));
  const avgBy = new Map(volume.four_week_avg.rows.map((r) => [r.group, r.sets]));
  const row = (group: VolumeGroup): WeeklySetRow => ({
    group,
    done: doneBy.get(group) ?? 0,
    plan: plan ? (plan[group] ?? 0) : null,
    avg: avgBy.get(group) ?? 0,
  });
  const rows = MUSCLE_GROUPS.map(row);
  const other = row("Other");
  if (other.done > 0 || (other.plan ?? 0) > 0 || other.avg > 0) rows.push(other);
  return rows;
}

/** Accessible summary for the Sets this week SVG. */
export function weeklySetsLabel(rows: readonly WeeklySetRow[], hasPlan: boolean): string {
  const parts = rows.map(
    (row) =>
      `${row.group} ${row.done} done, ${hasPlan ? `${row.plan ?? 0} planned` : "no plan"}, 4-week average ${formatDecimal(row.avg)}`,
  );
  return `Sets this week: ${parts.join("; ")}`;
}

/* ---------- 12 calendar months & History year strip (M1–M2) ---------- */

export interface MonthCount {
  /** YYYY-MM. */
  month: string;
  /** Distinct counted workouts in the month (two on a day count twice). */
  count: number;
  /** Distinct days with at least one counted workout in the month. */
  days: number;
}

/** The last twelve calendar months ending with `now`'s month, zeros included; empty without a counted workout. */
export function yearMonths(
  list: readonly Pick<Workout, "id" | "started_at">[],
  now: Date,
): MonthCount[] {
  const today = localDate(now);
  const mine = counted(list, today);
  if (mine.length === 0) return [];
  const to = today.slice(0, 7);
  const year = Number(to.slice(0, 4));
  const month = Number(to.slice(5));
  const slots = Array.from({ length: 12 }, (_, i) =>
    new Date(Date.UTC(year, month - 12 + i, 1)).toISOString().slice(0, 7),
  );
  return slots.map((m) => {
    const of = mine.filter((w) => localDate(w.started_at).startsWith(m));
    return {
      month: m,
      count: of.length,
      days: new Set(of.map((w) => localDate(w.started_at))).size,
    };
  });
}

export interface YearStripCell {
  /** Week column from 0. */
  col: number;
  /** Day row, 0 = Monday .. 6 = Sunday. */
  row: number;
  active: boolean;
}

export interface YearStripData {
  months: readonly { month: string; short: string; count: number }[];
  total: number;
  /** Total week columns spanning the 12 calendar months. */
  weeks: number;
  cells: readonly YearStripCell[];
  label: string;
}

function calendarDayNum(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / 86_400_000;
}

/** Builds plain-number geometry for History's 12-calendar-month strip (M1–M2). Null without a counted workout. */
export function buildYearStrip(
  list: readonly Pick<Workout, "id" | "started_at">[],
  now: Date,
): YearStripData | null {
  const counts = yearMonths(list, now);
  if (counts.length === 0) return null;
  const today = localDate(now);
  const activeDays = new Set(counted(list, today).map((w) => localDate(w.started_at)));
  const first = `${counts[0].month}-01`;
  const lastMonth = counts[counts.length - 1].month;
  const end = new Date(Date.UTC(Number(lastMonth.slice(0, 4)), Number(lastMonth.slice(5)), 0))
    .toISOString()
    .slice(0, 10);
  const week0 = periodStart(first, "week");
  const w0Day = calendarDayNum(week0);
  const weeks = Math.floor((calendarDayNum(end) - w0Day) / 7) + 1;

  const cells: YearStripCell[] = [];
  for (let d = first; d <= today; d = addDays(d, 1)) {
    const offset = calendarDayNum(d) - w0Day;
    cells.push({
      col: Math.floor(offset / 7),
      row: offset % 7,
      active: activeDays.has(d),
    });
  }

  const months = counts.map(({ month, count }) => ({
    month,
    short: formatMonthShort(`${month}-01`).slice(0, 3),
    count,
  }));
  const total = counts.reduce((sum, m) => sum + m.count, 0);
  const label = `Workouts per month: ${months.map((m) => `${m.short} ${m.count}`).join(", ")}`;
  return { months, total, weeks, cells, label };
}

/* ---------- lifts (L1–L5) ---------- */

export type LiftRange = "3m" | "1y" | "all";

export const LIFT_RANGES: readonly { id: LiftRange; label: string }[] = [
  { id: "3m", label: "3M" },
  { id: "1y", label: "1Y" },
  { id: "all", label: "All" },
];

/**
 * First included day of a lift range; every range ends today (L5).
 * 3M and 1Y start the day after the same date 3 or 12 months earlier, clamped
 * at a month's end (matching Weight's 6M `rangeStart`).
 */
export function rangeFrom(range: LiftRange | number, now: Date): string {
  if (range === "all") return "";
  const n = range === "3m" ? 3 : range === "1y" ? 12 : range;
  const [y, m, d] = localDate(now).split("-").map(Number);
  const end = new Date(Date.UTC(y, m - n, 0)).getUTCDate();
  const base = new Date(Date.UTC(y, m - 1 - n, Math.min(d, end))).toISOString().slice(0, 10);
  return addDays(base, 1);
}

export type LiftSeriesKind = "hold" | "e1rm" | "bw" | "weighted";

interface LiftDataPoint {
  workout: string;
  date: string;
  at: number;
  y: number;
  kg: number;
  reps: number;
  set: LoggedSet | null;
}

export interface LiftLine {
  series: LiftSeriesKind;
  unit: string;
  points: LiftDataPoint[];
}

export type PlottedLift = Pick<LoggedExercise, "id" | "label" | "metric_type" | "unit_label">;

/**
 * A lift's series from counted workouts (up to today) only (L4–L5).
 * The first entry is the lift's default series; a bodyweight lift with both BW
 * and weighted sets returns both in default-first order.
 */
export function liftSeries(
  list: readonly Workout[],
  id: string,
  metric: MetricType,
  now: Date,
): LiftLine[] {
  const mine = counted(list, localDate(now));
  const point = (
    p: { workout_id: string; started_at: string; weight_kg?: number; reps?: number; set?: LoggedSet },
    y: number,
  ): LiftDataPoint => ({
    workout: p.workout_id,
    date: localDate(p.started_at),
    at: instant(p.started_at),
    y,
    kg: p.weight_kg ?? 0,
    reps: p.reps ?? 0,
    set: p.set ?? null,
  });

  if (metric === "duration") {
    return [{ series: "hold", unit: "s", points: liftPoints(mine, id, "none").map((p) => point(p, p.best)) }];
  }
  if (metric === "weight_reps") {
    return [
      {
        series: "e1rm",
        unit: "kg",
        points: e1rmPoints(mine, id).map((p) => point(p, Math.round(p.e1rm * 10) / 10)),
      },
    ];
  }
  const bw: LiftLine = {
    series: "bw",
    unit: "reps",
    points: bodyweightPoints(mine, id, "bw").map((p) => point(p, p.reps)),
  };
  const weighted: LiftLine = {
    series: "weighted",
    unit: "kg",
    points: bodyweightPoints(mine, id, "weighted").map((p) => point(p, p.weight_kg)),
  };
  const lastAt = (line: LiftLine) => line.points.at(-1)?.at ?? -Infinity;
  const both = (lastAt(weighted) >= lastAt(bw) ? [weighted, bw] : [bw, weighted]).filter(
    (line) => line.points.length > 0,
  );
  return both.length > 0 ? both : [bw];
}

export interface LiftRow {
  series: LiftSeriesKind;
  value: number | null;
  change: number | null;
  unit?: string;
  since?: string;
  grey?: boolean;
  trend: [string, number][];
}

/** A series now: value, 3-month change, and 3-month trend (L2, L5). */
function latestOf({ series, unit, points }: LiftLine, now: Date): LiftRow {
  const from = rangeFrom("3m", now);
  const inside = points.filter((x) => x.date >= from);
  const first = inside[0];
  const last = points.at(-1);
  const row = {
    series,
    value: last?.y ?? null,
    trend: inside.map((x): [string, number] => [x.date, x.y]),
  };
  if (!last || !first) return { ...row, change: null, grey: Boolean(last) };
  if (inside.length < 2) return { ...row, change: null };
  const sameLoad = series === "weighted" && last.y === first.y;
  return {
    ...row,
    change: Math.round((sameLoad ? last.reps - first.reps : last.y - first.y) * 100) / 100,
    unit: sameLoad ? "reps" : unit,
    since: first.date,
  };
}

/** What a lift's row on Progress shows, and the series its page opens on (L2, L4). */
export function liftPreview(
  list: readonly Workout[],
  id: string,
  metric: MetricType,
  now: Date,
): LiftRow {
  return latestOf(liftSeries(list, id, metric, now)[0], now);
}

/** A row's two lines of text (L2), and the same two on the lift's page. */
export function liftRowText(
  { series, value, change, unit }: Pick<LiftRow, "series" | "value" | "change" | "unit">,
  unitLabel: string,
): { value: string; change: string | null } {
  if (value === null) return { value: "–", change: null };
  const text =
    series === "hold"
      ? `${value} ${unitLabel === "s per side" ? "s/side" : "s"}`
      : series === "bw"
        ? `BW × ${value}`
        : formatLoad(series === "weighted" ? "bw_plus" : "weight_reps", value);
  const suffix =
    series === "e1rm"
      ? ""
      : unit === "reps" && Math.abs(change ?? 0) === 1
        ? " rep"
        : ` ${unit}`;
  return {
    value: text,
    change:
      change === null
        ? null
        : change === 0
          ? "0"
          : `${change > 0 ? "+" : "−"}${formatDecimal(Math.abs(change))}${suffix}`,
  };
}

export interface LiftChart {
  from: string;
  to: string;
  points: [string, number][];
  text: string | null;
  ranges: boolean;
}

/** One range of a lift's chart: its points, or the message that stands in its place (L3, L5). */
export function liftChart(
  list: readonly Workout[],
  lift: PlottedLift,
  range: LiftRange,
  now: Date,
  series?: LiftSeriesKind,
): LiftChart {
  const lines = liftSeries(list, lift.id, lift.metric_type, now);
  const all = (lines.find((line) => line.series === series) ?? lines[0]).points;
  const from = rangeFrom(range, now);
  const points = all.filter((x) => x.date >= from);
  const today = localDate(now);
  return {
    from: from || (all[0]?.date ?? ""),
    to: today,
    points: points.map((x) => [x.date, x.y]),
    text: points.length
      ? null
      : all.length
        ? "No points in this range."
        : liftPlots(lift, counted(list, today))[0].empty,
    ranges: all.length > 0,
  };
}

export interface LiftTrendChartData {
  label: string;
  xDomain: readonly [number, number];
  yTicks: readonly number[];
  xLabels: readonly { x: number; text: string }[];
  line: readonly { x: number; y: number | null }[];
}

export interface LiftPageView {
  id: string;
  label: string;
  metric: MetricType;
  /** The active series shown in this view. */
  activeSeries: LiftSeriesKind;
  /** The large figure with its unit, its set, and the change with its start. Null without a point. */
  top: {
    value: string;
    unit: string;
    set: string;
    change: string | null;
    since: string | null;
    grey: boolean;
  } | null;
  /** Available series, default-first. Length > 1 shows the BW reps | Weighted switch. */
  series: LiftSeriesKind[];
  range: LiftRange;
  chart: LiftChart;
  /** Pre-computed TrendChart geometry for the active range, or null when empty. */
  trendChart: LiftTrendChartData | null;
  best: string | null;
  /** Every workout with the lift, newest first. Later-dated ones stand on top with null value. */
  list: {
    workoutId: string;
    date: string;
    title: string;
    sets: { text: string; bold: boolean }[];
    value: string | null;
  }[];
}

function chartSeriesTitle(series: LiftSeriesKind, lift: PlottedLift): string {
  if (series === "e1rm") {
    return `Estimated 1RM${lift.unit_label.includes("per hand") ? ", per hand" : ""}`;
  }
  if (series === "bw") return "Best reps (BW)";
  if (series === "weighted") return "Best added load";
  return `Best hold per workout, ${lift.unit_label}`;
}

function chartSeriesUnit(series: LiftSeriesKind, lift: PlottedLift): string {
  if (series === "e1rm" || series === "weighted") return "kg";
  if (series === "bw") return "reps";
  return lift.unit_label;
}

function buildLiftTrendChart(
  series: LiftSeriesKind,
  lift: PlottedLift,
  chart: LiftChart,
): LiftTrendChartData | null {
  if (chart.points.length === 0) return null;
  const fromDay = calendarDayNum(chart.from);
  const toDay = calendarDayNum(chart.to);
  const spanDays = Math.round(toDay - fromDay);
  const values = chart.points.map(([, y]) => y);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const step = series === "e1rm" || series === "weighted" ? 0.5 : 1;
  const whole = series === "bw";
  const yTicks = niceTicks(min, max, 4, step, whole);
  const formatX = (d: string) =>
    spanDays > 300 ? formatMonthYearShort(d) : formatDayIn(d, chart.to);
  const xLabels =
    chart.from === chart.to
      ? [{ x: toDay, text: formatDay(chart.to) }]
      : [
          { x: fromDay, text: formatX(chart.from) },
          { x: toDay, text: formatX(chart.to) },
        ];
  const latest = chart.points[chart.points.length - 1][1];
  const bestVal = Math.max(...values);
  const kind = chartSeriesTitle(series, lift);
  const unit = chartSeriesUnit(series, lift);
  const n = chart.points.length;
  const label = `${kind}: ${n} ${n === 1 ? "workout" : "workouts"} from ${formatDayYear(chart.from)} to ${formatDayYear(chart.to)}, best ${formatDecimal(bestVal)}, latest ${formatDecimal(latest)} ${unit}.`;
  return {
    label,
    xDomain: [fromDay, toDay],
    yTicks,
    xLabels,
    line: chart.points.map(([date, y]) => ({ x: calendarDayNum(date), y })),
  };
}

/** Everything on a lift's page (L3–L5). Opens on the row's series and on All. */
export function liftView(
  list: readonly Workout[],
  lift: PlottedLift,
  now: Date,
  range: LiftRange = "all",
  series?: LiftSeriesKind,
): LiftPageView {
  const lines = liftSeries(list, lift.id, lift.metric_type, now);
  const line = lines.find((option) => option.series === series) ?? lines[0];
  const row = latestOf(line, now);
  const last = line.points.at(-1);
  const loadMetric = lift.metric_type === "bw_plus" ? "bw_plus" : "weight_reps";
  const say = (p: LiftDataPoint) =>
    liftRowText({ series: line.series, value: p.y, change: null }, lift.unit_label).value;
  const text = liftRowText(row, lift.unit_label);
  const e1rm = line.series === "e1rm";
  const weighted = line.series === "weighted";
  const byWorkout = new Map(line.points.map((p) => [p.workout, p]));
  const best = line.points.reduce<LiftDataPoint | null>(
    (top, p) =>
      top && (weighted && p.kg === top.kg ? p.reps <= top.reps : p.y <= top.y) ? top : p,
    null,
  );
  const chart = liftChart(list, lift, range, now, line.series);
  return {
    id: lift.id,
    label: lift.label,
    metric: lift.metric_type,
    activeSeries: line.series,
    series: lines.map((l) => l.series),
    range,
    chart,
    trendChart: buildLiftTrendChart(line.series, lift, chart),
    top: last
      ? {
          value: text.value,
          unit: e1rm ? lift.unit_label.replace(/^kg/, "kg e1RM") : "",
          set: e1rm || weighted ? `${formatLoadWithUnit(loadMetric, last.kg)} × ${last.reps}` : "",
          change: text.change,
          since: row.since ?? null,
          grey: Boolean(row.grey),
        }
      : null,
    best:
      best &&
      (e1rm
        ? `${say(best)} (${formatLoad(loadMetric, best.kg)} × ${best.reps})`
        : weighted
          ? `${say(best)} × ${best.reps}`
          : say(best)),
    list: workoutsWith(deduplicateWorkouts(list), lift.id).map((w) => ({
      workoutId: w.id,
      date: localDate(w.started_at),
      title: w.title,
      value: byWorkout.has(w.id) ? say(byWorkout.get(w.id)!) : null,
      sets: w.exercises
        .filter((e) => e.exercise_id === lift.id)
        .flatMap((e) =>
          e.sets.map((s) => ({
            text: `${s.is_warmup ? "W " : ""}${formatSet(e.metric_type, s)}`,
            bold: byWorkout.get(w.id)?.set === s,
          })),
        ),
    })),
  };
}

/**
 * The rows of Progress in the app's order (L1): per routine, then shared, then
 * the rest under "Other lifts".
 */
export function liftOrder(
  list: readonly Workout[],
  routines?: readonly RoutineSlotSource[],
): { title: string | null; lifts: { id: string; label: string }[] }[] {
  return groupLoggedExercises(loggedExercises(list), routines).map((g) => ({
    title: g.label === "Other" ? "Other lifts" : null,
    lifts: g.options,
  }));
}

/** Plain-number points for a 3-month sparkline on Progress (every row shares [fromDay, toDay]). */
export function sparkDomain(now: Date): readonly [number, number] {
  return [calendarDayNum(rangeFrom("3m", now)), calendarDayNum(localDate(now))];
}

export function sparkPoints(trend: readonly [string, number][]): { x: number; y: number }[] {
  return trend.map(([date, y]) => ({ x: calendarDayNum(date), y }));
}
