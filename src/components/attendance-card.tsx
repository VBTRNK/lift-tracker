"use client";

import { useState } from "react";
import { BarChart } from "@/components/charts";
import type { AttendancePeriod, AttendanceUnit } from "@/domain/attendance";
import { formatDay, formatDayYear, formatMonth, formatMonthShort } from "@/domain/format";

/** How many periods the chart shows. */
export const ATTENDANCE_CHART_PERIODS = 12;

const UNITS: readonly AttendanceUnit[] = ["week", "month", "year"];

const WORDS = {
  week: { button: "Week", one: "week", many: "weeks", of: (start: string) => `Week of ${formatDayYear(start)}`, tick: formatDay },
  month: { button: "Month", one: "month", many: "months", of: formatMonth, tick: formatMonthShort },
  year: { button: "Year", one: "year", many: "years", of: (start: string) => start.slice(0, 4), tick: (start: string) => start.slice(0, 4) },
} as const;

/** Attendance by week, month or year, near the top of Home (§4 "Attendance", ADR-015). */
export function AttendanceCard({ periods }: { periods: Record<AttendanceUnit, AttendancePeriod[]> }) {
  const [unit, setUnit] = useState<AttendanceUnit>("week");
  const words = WORDS[unit];
  const shown = periods[unit].slice(-ATTENDANCE_CHART_PERIODS);
  // Few bars all fit a label; more get one every third, counted from the newest.
  const tickEvery = shown.length <= 6 ? 1 : 3;

  return (
    <section aria-labelledby="attendance-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="attendance-heading" className="text-lg font-semibold">
          Attendance
        </h2>
        {shown.length === 0 ? null : (
          <div role="group" aria-label="Count by" className="flex gap-1">
            {UNITS.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={unit === option}
                onClick={() => setUnit(option)}
                className="min-h-[44px] rounded-lg border border-neutral-400 px-3 font-medium aria-pressed:border-2 aria-pressed:border-emerald-700 aria-pressed:bg-emerald-50 focus-visible:outline-3 focus-visible:outline-emerald-500 dark:border-neutral-600 dark:aria-pressed:border-emerald-400 dark:aria-pressed:bg-emerald-950"
              >
                {WORDS[option].button}
              </button>
            ))}
          </div>
        )}
      </div>
      {shown.length === 0 ? (
        <p className="text-neutral-600 dark:text-neutral-400">Attendance appears here once you finish a workout.</p>
      ) : (
        <BarChart
          label={`Workouts per ${words.one}, last ${shown.length} ${shown.length === 1 ? words.one : words.many}: ${shown
            .map((period) => `${words.of(period.start)}, ${period.count}${period.partial ? " so far" : ""}`)
            .join("; ")}`}
          bars={shown.map((period, i) => ({
            count: period.count,
            partial: period.partial,
            tick: (shown.length - 1 - i) % tickEvery === 0 ? words.tick(period.start) : null,
          }))}
        />
      )}
    </section>
  );
}
