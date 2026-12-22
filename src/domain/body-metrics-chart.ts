// Pure Body metrics chart and summary builder for Weight and Waist trends
// (#40, F11, R2-2, ADR-015). Relative imports only so unit tests run directly
// under Node (ADR-011).

import { addDays } from "./attendance.ts";
import { rangeStart, WEIGHT_RANGES, type BodyMetricKind, type WeightRange } from "./body-metrics.ts";
import { isolatedLinePoints, niceTicks } from "./chart.ts";
import { formatDay, formatDayYear, formatDecimal } from "./format.ts";
import type { BodyMetric } from "./types.ts";
import { rollingAverage, roundWeight, type TrendPoint } from "./weight.ts";

export interface BodyMetricChartData {
  label: string;
  xDomain: readonly [number, number];
  yTicks: readonly number[];
  yUnit: "kg" | "cm";
  xLabels: readonly { x: number; text: string }[];
  dots: readonly { x: number; y: number }[];
  line: readonly { x: number; y: number | null }[];
  isolated: readonly { x: number; y: number }[];
  dotRadius: number;
}

export interface BodyMetricSeries {
  metric: BodyMetricKind;
  range: WeightRange;
  from: string;
  to: string;
  days: number;
  latestSummary: string | null;
  emptyMessage: string;
  chart: BodyMetricChartData | null;
}

export function calendarDayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / 86_400_000;
}

/** First, middle and last date; one centred label when the range is one day. */
function buildXLabels(from: string, to: string, days: number, format: (date: string) => string) {
  if (days <= 1) return [{ x: calendarDayNumber(to), text: format(to) }];
  const middle = addDays(from, Math.floor((days - 1) / 2));
  return [
    { x: calendarDayNumber(from), text: format(from) },
    ...(days > 2 ? [{ x: calendarDayNumber(middle), text: format(middle) }] : []),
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

/** Dated latest summary for the selected Body metrics mode (#40, F11). */
export function latestMetricSummary(
  metric: BodyMetricKind,
  today: string,
  metrics: readonly BodyMetric[],
): string | null {
  const ordered = [...metrics].sort((a, b) => (a.logged_date < b.logged_date ? -1 : a.logged_date > b.logged_date ? 1 : 0));
  if (metric === "waist") {
    const latest = [...ordered].reverse().find((row) => row.waist_cm !== null);
    if (!latest) return null;
    return `Latest ${formatDecimal(latest.waist_cm!)} cm on ${formatDay(latest.logged_date)}`;
  }
  const latest = [...ordered].reverse().find((row) => row.weight_kg !== null);
  if (!latest) return null;
  const [todayTrend] = rollingAverage(ordered, today, today);
  return `Latest ${formatDecimal(roundWeight(latest.weight_kg!))} kg on ${formatDay(latest.logged_date)}${
    todayTrend.average !== null ? ` · 7-day average ${formatDecimal(roundWeight(todayTrend.average))} kg` : ""
  }`;
}

/**
 * Builds the chart geometry, empty state, latest summary, and accessible SVG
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
  const latestSummary = latestMetricSummary(metric, today, ordered);
  const emptyMessage = metric === "waist" ? "No waist data." : "No weight data.";

  if (metric === "waist") {
    const readings = ordered.filter(
      (row): row is BodyMetric & { waist_cm: number } =>
        row.waist_cm !== null && row.logged_date >= from && row.logged_date <= today,
    );
    if (readings.length === 0) {
      return { metric, range, from, to: today, days, latestSummary, emptyMessage, chart: null };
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
      latestSummary,
      emptyMessage,
      chart: {
        label,
        xDomain: [calendarDayNumber(from), calendarDayNumber(today)],
        yTicks: niceTicks(Math.min(...values), Math.max(...values), 4, 0.5),
        yUnit: "cm",
        xLabels: buildXLabels(from, today, days, formatX),
        dots,
        line,
        isolated: isolatedLinePoints(line, dots),
        dotRadius: dots.length > 60 ? 2 : 3,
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
    return { metric, range, from, to: today, days, latestSummary, emptyMessage, chart: null };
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
    latestSummary,
    emptyMessage,
    chart: {
      label,
      xDomain: [calendarDayNumber(from), calendarDayNumber(today)],
      yTicks: niceTicks(Math.min(...values), Math.max(...values), 4, 0.5),
      yUnit: "kg",
      xLabels: buildXLabels(from, today, days, formatX),
      dots,
      line,
      isolated: isolatedLinePoints(line, dots),
      dotRadius: days > 120 ? 2 : 3,
    },
  };
}
