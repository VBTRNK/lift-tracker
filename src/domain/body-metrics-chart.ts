// Pure chart and headline builder for the Weight and Waist trends
// (#40, F11, R2-2, ADR-015). Relative imports only so unit tests run directly
// under Node (ADR-011).

import { rangeStart, WEIGHT_RANGES, type BodyMetricKind, type WeightRange } from "./body-metrics.ts";
import { isolatedLinePoints, niceTicks } from "./chart.ts";
import { formatDay, formatDayIn, formatDayYear, formatDecimal } from "./format.ts";
import type { BodyMetric } from "./types.ts";
import { rollingAverage, roundWeight, type TrendPoint } from "./weight.ts";

export interface BodyMetricChartData {
  label: string;
  xDomain: readonly [number, number];
  yTicks: readonly number[];
  xLabels: readonly { x: number; text: string }[];
  dots: readonly { x: number; y: number }[];
  line: readonly { x: number; y: number | null }[];
  isolated: readonly { x: number; y: number }[];
  /** The side of a reading's square. */
  dotSize: number;
}

export interface BodyMetricSeries {
  metric: BodyMetricKind;
  range: WeightRange;
  from: string;
  to: string;
  days: number;
  /** What stands in the chart's place without one. */
  emptyMessage: string;
  chart: BodyMetricChartData | null;
}

export function calendarDayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / 86_400_000;
}

/** First and last date; one centred label when the range is one day. */
function buildXLabels(from: string, to: string, days: number, format: (date: string) => string) {
  if (days <= 1) return [{ x: calendarDayNumber(to), text: format(to) }];
  return [
    { x: calendarDayNumber(from), text: format(from) },
    { x: calendarDayNumber(to), text: format(to) },
  ];
}

function carriedInClause(carried: readonly TrendPoint[]): string {
  if (carried.length === 0) return "";
  const first = carried[0];
  const last = carried[carried.length - 1];
  const firstKg = formatDecimal(roundWeight(first.average!));
  const lastKg = formatDecimal(roundWeight(last.average!));
  if (carried.length === 1) {
    return `, carried-in 7-day average ${firstKg} kg on ${formatDayYear(first.date)}`;
  }
  const valuePart = firstKg === lastKg ? `${lastKg} kg` : `${firstKg} to ${lastKg} kg`;
  return `, carried-in 7-day average ${valuePart} from ${formatDayYear(first.date)} to ${formatDayYear(last.date)}`;
}

/**
 * The figure above the chart (#85): the weight's 7-day average when today has
 * one, else its latest reading with the date; the waist always its latest.
 * Null without a reading; the empty message then stands in the chart's place.
 */
export function metricHead(
  metric: BodyMetricKind,
  today: string,
  metrics: readonly BodyMetric[],
): { value: string; text: string } | null {
  const [{ average }] = rollingAverage(metrics, today, today);
  if (metric === "weight" && average !== null) {
    return { value: formatDecimal(roundWeight(average)), text: "7-day average" };
  }
  const read = (row: BodyMetric) => (metric === "waist" ? row.waist_cm : row.weight_kg);
  const latest = metrics
    .filter((row) => read(row) !== null)
    .reduce<BodyMetric | null>((last, row) => (last && last.logged_date > row.logged_date ? last : row), null);
  if (latest === null) return null;
  const value = formatDecimal(roundWeight(read(latest)!));
  return { value: metric === "waist" ? `${value} cm` : value, text: formatDayIn(latest.logged_date, today) };
}

/**
 * Builds the chart geometry, empty state and accessible SVG
 * `aria-label` for either Weight (daily dots + 7-day rolling average including
 * 6-day carry-in and isolated hollow marker) or Waist (actual logged readings
 * connected directly, never inventing zero for missing days).
 */
export function buildBodyMetricSeries(
  metric: BodyMetricKind,
  range: WeightRange,
  today: string,
  metrics: readonly BodyMetric[],
): BodyMetricSeries {
  const ordered = [...metrics].sort((a, b) => (a.logged_date < b.logged_date ? -1 : a.logged_date > b.logged_date ? 1 : 0));
  const from = rangeStart(range, today, ordered, metric);
  const days = Math.max(1, Math.round(calendarDayNumber(today) - calendarDayNumber(from)) + 1);
  const rangeLabel = WEIGHT_RANGES.find((option) => option.id === range)!.label;
  const formatX = days > 300 ? formatDayYear : formatDay;
  const measured = ordered.some((row) => (metric === "waist" ? row.waist_cm : row.weight_kg) !== null);
  const emptyMessage = measured
    ? "No points in this range."
    : metric === "waist"
      ? "No waist data."
      : "No weight data.";

  if (metric === "waist") {
    const readings = ordered.filter(
      (row): row is BodyMetric & { waist_cm: number } =>
        row.waist_cm !== null && row.logged_date >= from && row.logged_date <= today,
    );
    if (readings.length === 0) {
      return { metric, range, from, to: today, days, emptyMessage, chart: null };
    }
    const dots = readings.map((row) => ({ x: calendarDayNumber(row.logged_date), y: row.waist_cm }));
    const line = dots.map((dot) => ({ x: dot.x, y: dot.y }));
    const values = dots.map((dot) => dot.y);
    const latestInRange = readings[readings.length - 1];
    const label = `Waist over ${rangeLabel}: ${dots.length} ${dots.length === 1 ? "reading" : "readings"} from ${formatDayYear(from)} to ${formatDayYear(today)}, latest ${formatDecimal(latestInRange.waist_cm)} cm on ${formatDayYear(latestInRange.logged_date)}.`;
    return {
      metric,
      range,
      from,
      to: today,
      days,
      emptyMessage,
      chart: {
        label,
        xDomain: [calendarDayNumber(from), calendarDayNumber(today)],
        yTicks: niceTicks(Math.min(...values), Math.max(...values), 4, 0.5),
        xLabels: buildXLabels(from, today, days, formatX),
        dots,
        line,
        isolated: isolatedLinePoints(line, dots),
        dotSize: dots.length > 60 ? 3 : 5,
      },
    };
  }

  const trend = rollingAverage(ordered, from, today);
  const observed = ordered.filter(
    (row): row is BodyMetric & { weight_kg: number } =>
      row.weight_kg !== null && row.logged_date >= from && row.logged_date <= today,
  );
  const dots = observed.map((row) => ({ x: calendarDayNumber(row.logged_date), y: row.weight_kg }));
  const line = trend.map((point) => ({ x: calendarDayNumber(point.date), y: point.average }));
  const values = [
    ...dots.map((dot) => dot.y),
    ...trend.flatMap((point) => (point.average === null ? [] : [point.average])),
  ];
  if (values.length === 0) {
    return { metric, range, from, to: today, days, emptyMessage, chart: null };
  }

  const firstObservedDate = observed[0]?.logged_date ?? null;
  const carriedOnly = trend.filter(
    (point) =>
      point.average !== null &&
      (firstObservedDate === null || point.date < firstObservedDate),
  );
  const todayAverage = trend[trend.length - 1].average;
  const todayClause =
    todayAverage !== null
      ? `, 7-day average today ${formatDecimal(roundWeight(todayAverage))} kg`
      : "";
  const label = `Weight over ${rangeLabel}: ${dots.length} ${dots.length === 1 ? "weigh-in" : "weigh-ins"} from ${formatDayYear(from)} to ${formatDayYear(today)}${carriedInClause(carriedOnly)}${todayClause}.`;

  return {
    metric,
    range,
    from,
    to: today,
    days,
    emptyMessage,
    chart: {
      label,
      xDomain: [calendarDayNumber(from), calendarDayNumber(today)],
      yTicks: niceTicks(Math.min(...values), Math.max(...values), 4, 0.5),
      xLabels: buildXLabels(from, today, days, formatX),
      dots,
      line,
      isolated: isolatedLinePoints(line, dots),
      dotSize: days > 120 ? 3 : 5,
    },
  };
}
