"use client";

import { useState, useTransition } from "react";
import { deleteWeighIn } from "@/app/actions/body-metrics";
import { LineChart } from "@/components/charts";
import { NavLink } from "@/components/nav-link";
import { buttonQuiet } from "@/components/styles";
import { addDays } from "@/domain/attendance";
import { rangeStart, WEIGHT_RANGES, type WeightRange } from "@/domain/body-metrics";
import { niceTicks } from "@/domain/chart";
import { formatCalendarDate, formatDay, formatDayYear, formatDecimal } from "@/domain/format";
import type { BodyMetric } from "@/domain/types";
import { rollingAverage, roundWeight } from "@/domain/weight";

const muted = "text-sm text-neutral-600 dark:text-neutral-400";
const errorText = "text-sm font-medium text-red-700 dark:text-red-400";

/** How many readings the list shows before "Show all". */
const READINGS_PREVIEW = 10;

function describe(metric: BodyMetric): string {
  const parts: string[] = [];
  if (metric.weight_kg !== null) parts.push(`${formatDecimal(roundWeight(metric.weight_kg))} kg`);
  if (metric.waist_cm !== null) parts.push(`waist ${formatDecimal(metric.waist_cm)} cm`);
  return parts.join(" · ");
}

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / 86_400_000;
}

/**
 * Body metrics on `/history` (#16, Decision 1c-B, ADR-015): latest summary,
 * trend chart directly visible (not collapsed), and swipe + keyboard Delete
 * readings list. `metrics` is null when the metrics read failed.
 */
export function BodyMetricsCard({ today, metrics }: { today: string; metrics: BodyMetric[] | null }) {
  if (metrics === null) {
    return (
      <section id="body-metrics" aria-labelledby="body-metrics-heading" className="flex scroll-mt-4 flex-col gap-3">
        <h2 id="body-metrics-heading" className="text-lg font-semibold">
          Body metrics
        </h2>
        <p>Weigh-ins can&apos;t be loaded right now. Try again later.</p>
      </section>
    );
  }

  const latest = [...metrics].reverse().find((metric) => metric.weight_kg !== null);
  const [todayTrend] = rollingAverage(metrics, today, today);

  return (
    <section id="body-metrics" aria-labelledby="body-metrics-heading" className="flex scroll-mt-4 flex-col gap-3">
      <h2 id="body-metrics-heading" className="text-lg font-semibold">
        Body metrics
      </h2>
      {latest ? (
        <p className="tabular-nums">
          Latest {formatDecimal(roundWeight(latest.weight_kg!))} kg on {formatDay(latest.logged_date)}
          {todayTrend.average !== null ? ` · 7-day average ${formatDecimal(roundWeight(todayTrend.average))} kg` : ""}
        </p>
      ) : null}
      {metrics.length === 0 ? (
        <div className="flex flex-col gap-2">
          <p className={muted}>No weigh-ins yet.</p>
          <NavLink href="/weight" className={`${buttonQuiet} self-start`} pendingLabel="Opening Weight…">
            Log a weigh-in
          </NavLink>
        </div>
      ) : (
        <div className="flex flex-col gap-4 rounded-xl border border-neutral-300 p-3 dark:border-neutral-700">
          <WeightTrend today={today} metrics={metrics} />
          <Readings metrics={metrics} />
        </div>
      )}
    </section>
  );
}

/** First, middle and last date; one centred label when the range is one day (S5-N1). */
function xLabels(from: string, to: string, days: number, format: (date: string) => string) {
  if (days <= 1) return [{ x: dayNumber(to), text: format(to) }];
  const middle = addDays(from, Math.floor((days - 1) / 2));
  return [
    { x: dayNumber(from), text: format(from) },
    ...(days > 2 ? [{ x: dayNumber(middle), text: format(middle) }] : []),
    { x: dayNumber(to), text: format(to) },
  ];
}

function WeightTrend({ today, metrics }: { today: string; metrics: BodyMetric[] }) {
  const [range, setRange] = useState<WeightRange>("30d");
  const from = rangeStart(range, today, metrics);
  const trend = rollingAverage(metrics, from, today);
  const dots = metrics
    .filter((metric) => metric.weight_kg !== null && metric.logged_date >= from && metric.logged_date <= today)
    .map((metric) => ({ x: dayNumber(metric.logged_date), y: metric.weight_kg! }));
  const line = trend.map((point) => ({ x: dayNumber(point.date), y: point.average }));
  const values = [...dots.map((dot) => dot.y), ...trend.flatMap((point) => (point.average === null ? [] : [point.average]))];
  const days = trend.length;
  const label = WEIGHT_RANGES.find((option) => option.id === range)!.label;
  const formatX = days > 300 ? formatDayYear : formatDay;

  return (
    <div className="flex flex-col gap-2">
      <div role="group" aria-label="Range" className="flex gap-1">
        {WEIGHT_RANGES.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={range === option.id}
            onClick={() => setRange(option.id)}
            className="min-h-[44px] min-w-[52px] rounded-lg border border-neutral-400 px-3 font-medium aria-pressed:border-2 aria-pressed:border-emerald-700 aria-pressed:bg-emerald-50 focus-visible:outline-3 focus-visible:outline-emerald-500 dark:border-neutral-600 dark:aria-pressed:border-emerald-400 dark:aria-pressed:bg-emerald-950"
          >
            {option.label}
          </button>
        ))}
      </div>
      {values.length === 0 ? (
        <p className={muted}>No weigh-ins in this range.</p>
      ) : (
        <LineChart
          label={`Weight over ${label}: ${dots.length} ${dots.length === 1 ? "weigh-in" : "weigh-ins"} from ${formatDayYear(from)} to ${formatDayYear(today)}${
            trend[trend.length - 1].average !== null ? `, 7-day average today ${formatDecimal(roundWeight(trend[trend.length - 1].average!))} kg` : ""
          }.`}
          xDomain={[dayNumber(from), dayNumber(today)]}
          yTicks={niceTicks(Math.min(...values), Math.max(...values), 4, 0.5)}
          formatY={formatDecimal}
          yUnit="kg"
          xLabels={xLabels(from, today, days, formatX)}
          dots={dots}
          line={line}
          dotRadius={days > 120 ? 2 : 3}
        />
      )}
    </div>
  );
}

function Readings({ metrics }: { metrics: BodyMetric[] }) {
  const [showAll, setShowAll] = useState(false);
  const newestFirst = [...metrics].reverse();
  const shown = showAll ? newestFirst : newestFirst.slice(0, READINGS_PREVIEW);
  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-semibold">Weigh-ins</h3>
      <ul className="flex flex-col divide-y divide-neutral-300 dark:divide-neutral-700">
        {shown.map((metric) => (
          <Reading key={metric.logged_date} metric={metric} />
        ))}
      </ul>
      {!showAll && newestFirst.length > READINGS_PREVIEW ? (
        <button type="button" className={`${buttonQuiet} self-start`} onClick={() => setShowAll(true)}>
          Show all {newestFirst.length} weigh-ins
        </button>
      ) : null}
    </div>
  );
}

/**
 * A reading that swipes left to show Delete (ADR-015): the row scrolls
 * sideways and snaps, so the gesture needs no script or inline style, and
 * Tab reaches Delete and scrolls it into view.
 */
function Reading({ metric }: { metric: BodyMetric }) {
  const [message, setMessage] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();
  const date = formatCalendarDate(metric.logged_date);

  function remove() {
    setMessage(null);
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof deleteWeighIn>>;
      try {
        result = await deleteWeighIn(metric.logged_date);
      } catch {
        result = { status: "error" };
      }
      // On success the refreshed list no longer has this reading.
      if (result.status === "deleted") return;
      if (result.status === "missing") setMessage("This weigh-in was already deleted. Reload to update the list.");
      else if (result.status === "denied") setMessage("Sign in again to delete this weigh-in.");
      else setMessage("Couldn't delete it. Check the connection and try again.");
    });
  }

  return (
    <li className="flex flex-col gap-1">
      <div className="flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <p className="flex min-h-[48px] w-full shrink-0 snap-start items-center gap-3 py-2 tabular-nums">
          <span className="font-medium">{date}</span>
          <span>{describe(metric)}</span>
        </p>
        <button
          type="button"
          className="w-24 shrink-0 snap-end bg-red-700 font-semibold text-white focus-visible:outline-3 focus-visible:-outline-offset-4 focus-visible:outline-white disabled:opacity-70"
          aria-label={`Delete the weigh-in of ${date}`}
          onClick={remove}
          disabled={busy}
        >
          {busy ? "Deleting…" : "Delete"}
        </button>
      </div>
      {message ? (
        <p role="alert" className={`${errorText} pb-2`}>
          {message}
        </p>
      ) : null}
    </li>
  );
}
