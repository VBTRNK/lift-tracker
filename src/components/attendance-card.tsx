"use client";

import { useState } from "react";
import { AttendanceHeatmap } from "@/components/attendance-heatmap";
import { BarChart } from "@/components/charts";
import { toggleButton } from "@/components/styles";
import {
  ATTENDANCE_CHART_PERIODS,
  type AttendancePeriod,
  type AttendanceUnit,
} from "@/domain/attendance";
import { formatDay, formatDayYear, formatMonth, formatMonthShort } from "@/domain/format";
import type { HeatmapDaySummary } from "@/domain/heatmap";

type AttendanceView = AttendanceUnit | "days";

const VIEWS: readonly { id: AttendanceView; label: string }[] = [
  { id: "week", label: "Week" },
  { id: "month", label: "Month" },
  { id: "year", label: "Year" },
  { id: "days", label: "Days" },
];

const WORDS = {
  week: { one: "week", many: "weeks", of: (start: string) => `Week of ${formatDayYear(start)}`, tick: formatDay },
  month: { one: "month", many: "months", of: formatMonth, tick: formatMonthShort },
  year: { one: "year", many: "years", of: (start: string) => start.slice(0, 4), tick: (start: string) => start.slice(0, 4) },
} as const;

/** Attendance by week, month, year or rolling 52-week daily heatmap (§4, #46, ADR-015). */
export function AttendanceCard({
  periods,
  today,
  heatmapDays,
}: {
  periods: Record<AttendanceUnit, AttendancePeriod[]>;
  today: string;
  heatmapDays: readonly HeatmapDaySummary[];
}) {
  const [view, setView] = useState<AttendanceView>("week");
  const hasHistory = periods.week.length > 0;
  const shown = view === "days" ? [] : periods[view].slice(-ATTENDANCE_CHART_PERIODS);
  // Few bars all fit a label; more get one every third, counted from the newest.
  const tickEvery = shown.length <= 6 ? 1 : 3;

  return (
    <section aria-labelledby="attendance-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="attendance-heading" className="text-lg font-semibold">
          Attendance
        </h2>
        {!hasHistory ? null : (
          <div role="group" aria-label="Count by" className="flex flex-wrap gap-1">
            {VIEWS.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={view === option.id}
                onClick={() => setView(option.id)}
                className={toggleButton}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {!hasHistory ? (
        <p className="text-neutral-600 dark:text-neutral-400">Attendance appears here once you finish a workout.</p>
      ) : view === "days" ? (
        <AttendanceHeatmap days={heatmapDays} today={today} />
      ) : (
        <BarChart
          label={`Workouts per ${WORDS[view].one}, last ${shown.length} ${shown.length === 1 ? WORDS[view].one : WORDS[view].many}: ${shown
            .map((period) => `${WORDS[view].of(period.start)}, ${period.count}${period.partial ? " so far" : ""}`)
            .join("; ")}`}
          bars={shown.map((period, i) => ({
            count: period.count,
            partial: period.partial,
            tick: (shown.length - 1 - i) % tickEvery === 0 ? WORDS[view].tick(period.start) : null,
          }))}
        />
      )}
    </section>
  );
}
