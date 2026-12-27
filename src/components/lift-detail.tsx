"use client";

import { useState } from "react";
import { Icon } from "@/components/icon";
import { SafeLink } from "@/components/move-guard";
import { buttonQuiet, heading, mutedText, switchButton, switchGroup } from "@/components/styles";
import { TrendChart } from "@/components/trend-chart";
import { formatDayIn, formatMonthIn, formatWeekday } from "@/domain/format";
import {
  LIFT_RANGES,
  type LiftChart,
  type LiftPageView,
  type LiftRange,
  type LiftSeriesKind,
  type LiftTrendChartData,
} from "@/domain/progress";
import { HISTORY_PREVIEW, liftHref, workoutHref } from "@/lib/history-navigation";

export interface SeriesBundle {
  series: LiftSeriesKind;
  top: LiftPageView["top"];
  best: string | null;
  ranges: boolean;
  charts: Record<LiftRange, { chart: LiftChart; trendChart: LiftTrendChartData | null }>;
  list: LiftPageView["list"];
}

const SERIES_ORDER: readonly { id: "bw" | "weighted"; label: string }[] = [
  { id: "bw", label: "BW reps" },
  { id: "weighted", label: "Weighted" },
];

/**
 * Interactive lift view on `/progress/lift` (L3–L5): optional BW reps /
 * Weighted switch, top figure, chart across 3M / 1Y / All (keeping height on
 * empty ranges), and the workout log linking to each full session.
 */
export function LiftDetail({
  liftId,
  today,
  defaultSeries,
  bundles,
  showAll,
}: {
  liftId: string;
  today: string;
  defaultSeries: LiftSeriesKind;
  bundles: readonly SeriesBundle[];
  showAll: boolean;
}) {
  const [series, setSeries] = useState<LiftSeriesKind>(defaultSeries);
  const [range, setRange] = useState<LiftRange>("all");

  const active = bundles.find((b) => b.series === series) ?? bundles[0];
  const activeRange = active.charts[range];
  const shown = showAll ? active.list : active.list.slice(0, HISTORY_PREVIEW);
  const hasBothBw = bundles.length > 1;

  return (
    <div className="flex flex-col">
      <div className="flex flex-col border-t-3 border-ink">
        {hasBothBw ? (
          <div role="group" aria-label="Series" className={`mt-3 ${switchGroup} *:basis-0`}>
            {SERIES_ORDER.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={active.series === option.id}
                onClick={() => setSeries(option.id)}
                className={switchButton}
              >
                {option.label}
              </button>
            ))}
          </div>
        ) : null}

        {active.top === null ? (
          <p className="flex min-h-[62px] items-center py-3 font-semibold">{activeRange.chart.text}</p>
        ) : (
          <>
            <div className="py-3.5">
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                <span
                  className={`text-lift font-extrabold tracking-[-0.02em] ${active.top.grey ? "text-muted" : ""}`}
                >
                  {active.top.value}
                </span>
                {active.top.unit ? <span className="text-base text-muted">{active.top.unit}</span> : null}
                {active.top.grey ? <span className="sr-only">last logged over 3 months ago</span> : null}
              </div>
              {active.top.set || active.top.change !== null ? (
                <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-meta">
                  <span>{active.top.set}</span>
                  {active.top.change !== null && active.top.since ? (
                    <span>
                      <strong className="font-bold">{active.top.change}</strong> since{" "}
                      {formatDayIn(active.top.since, today)}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div>
              {activeRange.trendChart ? (
                <TrendChart {...activeRange.trendChart} dots={[]} dotSize={0} isolated={[]} />
              ) : (
                // Keeps the chart's height so the range switch below does not jump under the thumb (L3).
                <p className={`flex aspect-[380/186] items-center pl-20 ${mutedText}`}>
                  {activeRange.chart.text}
                </p>
              )}
            </div>

            {active.ranges ? (
              <div role="group" aria-label="Range" className={`mt-2.5 mb-3.5 ${switchGroup} *:basis-0`}>
                {LIFT_RANGES.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={range === option.id}
                    onClick={() => setRange(option.id)}
                    className={switchButton}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            ) : null}
          </>
        )}
      </div>

      <section aria-labelledby="lift-workouts-heading" className="flex flex-col border-t-3 border-ink">
        <div className="flex min-h-[46px] flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
          <h2 id="lift-workouts-heading" className={heading}>
            {active.list.length} {active.list.length === 1 ? "workout" : "workouts"}
          </h2>
          {active.best ? <span className="text-base">Best {active.best}</span> : null}
        </div>
        <ul className="flex flex-col divide-y divide-line border-t border-line">
          {shown.map((item) => (
            <li key={item.workoutId}>
              <SafeLink
                href={workoutHref(item.workoutId)}
                className="grid min-h-[58px] grid-cols-[80px_minmax(0,1fr)_auto_28px] items-center gap-x-1 py-2 text-left"
              >
                <span className="tabular-nums">
                  <span className="block font-bold">{formatWeekday(item.date)}</span>
                  <span className="mt-0.5 block text-meta text-muted">
                    {formatMonthIn(item.date, today)}
                  </span>
                </span>
                <span className="min-w-0 pr-2">
                  <span className="block wrap-anywhere">
                    {item.sets.map((s, i) => (
                      <span key={i}>
                        {i > 0 ? ", " : ""}
                        {s.bold ? <strong className="font-bold">{s.text}</strong> : s.text}
                      </span>
                    ))}
                  </span>
                  <span className="mt-0.5 block text-meta text-muted wrap-anywhere">{item.title}</span>
                </span>
                <span className="font-bold tabular-nums">{item.value ?? ""}</span>
                <span className="flex justify-end text-muted">
                  <Icon name="forward" className="size-5" />
                </span>
              </SafeLink>
            </li>
          ))}
        </ul>
        {!showAll && active.list.length > HISTORY_PREVIEW ? (
          <SafeLink href={liftHref(liftId, true)} className={`${buttonQuiet} mt-1 self-start`}>
            Show all {active.list.length} workouts
          </SafeLink>
        ) : null}
      </section>
    </div>
  );
}
