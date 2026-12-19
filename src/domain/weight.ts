// Weight trend (private plan §4 "Weight").

import { addDays } from "./attendance.ts";
import type { BodyMetric } from "./types.ts";

export interface TrendPoint {
  date: string;
  /** Mean of the readings in the window; `null` is a gap, never zero. */
  average: number | null;
}

const WINDOW_DAYS = 7;

/** A weigh-in to one decimal, as the form takes it: "82,4". Older readings may hold two. */
export function roundWeight(kg: number): number {
  return Math.round(kg * 10) / 10;
}

/**
 * Body weight on a date, for bodyweight lifts: the latest weight reading on
 * or before it, else the earliest after it, else null.
 */
export function bodyWeightOn(metrics: readonly BodyMetric[]): (date: string) => number | null {
  const readings = metrics
    .filter((metric): metric is BodyMetric & { weight_kg: number } => metric.weight_kg !== null)
    .sort((a, b) => (a.logged_date < b.logged_date ? -1 : 1));
  return (date) => {
    let found: number | null = null;
    for (const reading of readings) {
      if (reading.logged_date > date) return found ?? reading.weight_kg;
      found = reading.weight_kg;
    }
    return found;
  };
}

/**
 * The seven-calendar-day rolling average for each date from `from` to `to`
 * (YYYY-MM-DD, inclusive): the mean of the weight readings on that day and
 * the six days before it, including days before `from`. A day with only a
 * waist reading has no weight reading. A window without readings is a gap.
 */
export function rollingAverage(
  metrics: readonly BodyMetric[],
  from: string,
  to: string,
): TrendPoint[] {
  const byDate = new Map<string, number>();
  for (const metric of metrics) {
    if (metric.weight_kg !== null) byDate.set(metric.logged_date, metric.weight_kg);
  }
  const points: TrendPoint[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    let sum = 0;
    let count = 0;
    for (let back = 0; back < WINDOW_DAYS; back++) {
      const reading = byDate.get(addDays(date, -back));
      if (reading === undefined) continue;
      sum += reading;
      count++;
    }
    points.push({ date, average: count === 0 ? null : sum / count });
  }
  return points;
}
