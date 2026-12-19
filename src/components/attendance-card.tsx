"use client";

import { useState } from "react";
import { BarChart } from "@/components/charts";
import type { AttendancePeriod, AttendanceSummary, AttendanceUnit } from "@/domain/attendance";
import { formatDay, formatDayYear, formatMonth, formatMonthShort } from "@/domain/format";

export interface AttendanceSeries {
  periods: AttendancePeriod[];
  summary: AttendanceSummary;
}

/** How many periods the chart shows; the full list is behind a disclosure. */
export const ATTENDANCE_CHART_PERIODS = 12;

const WORDS = {
  week: { one: "week", many: "weeks", current: "This week", of: (start: string) => `Week of ${formatDayYear(start)}` },
  month: { one: "month", many: "months", current: "This month", of: (start: string) => formatMonth(start) },
} as const;

function workouts(count: number): string {
  return `${count} ${count === 1 ? "workout" : "workouts"}`;
}

/** Attendance by week or month, near the top of Home (§4 "Attendance", ADR-015). */
export function AttendanceCard({ week, month }: Record<AttendanceUnit, AttendanceSeries>) {
  const [unit, setUnit] = useState<AttendanceUnit>("week");
  const series = unit === "week" ? week : month;
  const words = WORDS[unit];
  const { summary } = series;
  const shown = series.periods.slice(-ATTENDANCE_CHART_PERIODS);
  const complete = summary.active + summary.empty;
  const first = series.periods[0];

  return (
    <section aria-labelledby="attendance-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="attendance-heading" className="text-lg font-semibold">
          Attendance
        </h2>
        {series.periods.length === 0 ? null : (
          <div role="group" aria-label="Count by" className="flex gap-1">
            {(["week", "month"] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={unit === option}
                onClick={() => setUnit(option)}
                className="min-h-[44px] rounded-lg border border-neutral-400 px-4 font-medium aria-pressed:border-2 aria-pressed:border-emerald-700 aria-pressed:bg-emerald-50 focus-visible:outline-3 focus-visible:outline-emerald-500 dark:border-neutral-600 dark:aria-pressed:border-emerald-400 dark:aria-pressed:bg-emerald-950"
              >
                {option === "week" ? "Week" : "Month"}
              </button>
            ))}
          </div>
        )}
      </div>
      {series.periods.length === 0 ? (
        <p className="text-neutral-600 dark:text-neutral-400">Attendance appears here once you finish a workout.</p>
      ) : (
        <>
          <p>
            {summary.current ? (
              <>
                <span className="font-semibold">
                  {words.current} so far: {workouts(summary.current.count)}.
                </span>{" "}
              </>
            ) : null}
            {complete === 0
              ? null
              : `Since ${unit === "week" ? `the week of ${formatDayYear(first.start)}` : formatMonth(first.start)}: ${summary.active} of ${complete} complete ${complete === 1 ? words.one : words.many} had a workout, ${summary.empty} had none.`}
          </p>
          <BarChart
            label={`Workouts per ${words.one}, last ${shown.length} ${shown.length === 1 ? words.one : words.many}: ${shown
              .map((period) => `${words.of(period.start)}, ${period.count}${period.partial ? " so far" : ""}`)
              .join("; ")}`}
            bars={shown.map((period, i) => ({
              count: period.count,
              partial: period.partial,
              tick: (shown.length - 1 - i) % 3 === 0 ? (unit === "week" ? formatDay(period.start) : formatMonthShort(period.start)) : null,
            }))}
          />
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            Counted by start date. {words.current} is the dashed bar, still in progress.
          </p>
          <details className="group rounded-lg border border-neutral-300 dark:border-neutral-700">
            <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-3 px-3 font-medium focus-visible:outline-3 focus-visible:outline-emerald-500 [&::-webkit-details-marker]:hidden">
              Every {words.one} ({series.periods.length})
              <span aria-hidden="true" className="text-neutral-600 transition-transform group-open:rotate-180 dark:text-neutral-400">
                ▾
              </span>
            </summary>
            <ol className="flex flex-col border-t border-neutral-300 px-3 py-2 dark:border-neutral-700">
              {[...series.periods].reverse().map((period) => (
                <li key={period.start} className="flex justify-between gap-3 py-1 tabular-nums">
                  <span>{words.of(period.start)}</span>
                  <span className={period.count === 0 ? "text-neutral-600 dark:text-neutral-400" : "font-medium"}>
                    {workouts(period.count)}
                    {period.partial ? " so far" : ""}
                  </span>
                </li>
              ))}
            </ol>
          </details>
        </>
      )}
    </section>
  );
}
