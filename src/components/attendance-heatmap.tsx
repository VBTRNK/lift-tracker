"use client";

import { useMemo, useState, type MouseEvent } from "react";
import { SafeLink } from "@/components/move-guard";
import { px } from "@/domain/chart";
import { formatCalendarDate } from "@/domain/format";
import {
  buildHeatmapGrid,
  defaultHeatmapDate,
  HEATMAP_CELL,
  HEATMAP_HEIGHT,
  HEATMAP_LEFT,
  HEATMAP_PITCH,
  HEATMAP_TOP,
  HEATMAP_WEEKS,
  HEATMAP_WIDTH,
  heatmapCellAtSvgPoint,
  heatmapCellRect,
  heatmapSummaryLabel,
  stepTrainingDay,
  type HeatmapDaySummary,
  type HeatmapLevel,
} from "@/domain/heatmap";
import { workoutHref } from "@/lib/history-navigation";

const AXIS_TEXT = "fill-neutral-600 dark:fill-neutral-400";
const ROW_LABELS: readonly { row: number; label: string }[] = [
  { row: 0, label: "M" },
  { row: 2, label: "W" },
  { row: 4, label: "F" },
];

const LEVEL_CLASS: Record<Exclude<HeatmapLevel, "future">, string> = {
  0: "fill-neutral-200 dark:fill-neutral-800",
  1: "fill-emerald-500 dark:fill-emerald-700",
  2: "fill-emerald-800 dark:fill-emerald-400",
};

const stepperButton =
  "inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-neutral-400 font-semibold hover:bg-neutral-100 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:hover:bg-transparent dark:border-neutral-600 dark:hover:bg-neutral-800 dark:focus-visible:outline-emerald-400 dark:aria-disabled:hover:bg-transparent";

const workoutLink =
  "inline-flex min-h-[44px] min-w-[44px] items-center gap-1 rounded-md px-2 text-sm font-medium hover:bg-neutral-100 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 dark:hover:bg-neutral-800 dark:focus-visible:outline-emerald-400";

/**
 * Rolling 52-week daily training heatmap inside `AttendanceCard` (#46, W4-12,
 * ADR-015): pure SVG with zero inline styles, tap-to-inspect cell mapping via
 * `getBoundingClientRect()`, `←` / `→` (`>= 44 px`) steppers jumping between
 * logged training days, and `SafeLink` session links.
 */
export function AttendanceHeatmap({
  days,
  today,
}: {
  days: readonly HeatmapDaySummary[];
  today: string;
}) {
  const grid = useMemo(() => buildHeatmapGrid(days, today), [days, today]);
  const [selectedDate, setSelectedDate] = useState<string>(() => defaultHeatmapDate(grid));

  const activeCell = grid.byDate.get(selectedDate) ?? grid.byDate.get(defaultHeatmapDate(grid))!;
  const prevDate = stepTrainingDay(grid.trainingDates, activeCell.date, "prev");
  const nextDate = stepTrainingDay(grid.trainingDates, activeCell.date, "next");
  const selectedRect = heatmapCellRect(activeCell.col, activeCell.row);

  function handleSvgClick(event: MouseEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const svgX = ((event.clientX - rect.left) / rect.width) * HEATMAP_WIDTH;
    const svgY = ((event.clientY - rect.top) / rect.height) * HEATMAP_HEIGHT;
    const index = heatmapCellAtSvgPoint(svgX, svgY);
    if (index === null) return;
    const cell = grid.cells[index];
    if (cell) setSelectedDate(cell.date);
  }

  const dayStatus = activeCell.future
    ? "Future date"
    : activeCell.count === 0
      ? "No workout"
      : `${activeCell.count} ${activeCell.count === 1 ? "workout" : "workouts"}`;

  return (
    <div className="flex flex-col gap-2">
      <svg
        viewBox={`0 0 ${HEATMAP_WIDTH} ${HEATMAP_HEIGHT}`}
        role="img"
        aria-label={heatmapSummaryLabel(grid)}
        onClick={handleSvgClick}
        className="h-auto w-full cursor-pointer select-none touch-manipulation"
        fontSize={9}
      >
        {grid.monthLabels.map((month) => {
          const atRightEdge = month.col >= HEATMAP_WEEKS - 1;
          const x = atRightEdge ? HEATMAP_WIDTH - 1 : px(HEATMAP_LEFT + month.col * HEATMAP_PITCH);
          return (
            <text
              key={`${month.col}-${month.text}`}
              x={x}
              y={11}
              textAnchor={atRightEdge ? "end" : "start"}
              className={AXIS_TEXT}
            >
              {month.text}
            </text>
          );
        })}
        {ROW_LABELS.map(({ row, label }) => (
          <text
            key={row}
            x={HEATMAP_LEFT - 3}
            y={px(HEATMAP_TOP + row * HEATMAP_PITCH + HEATMAP_CELL)}
            textAnchor="end"
            className={AXIS_TEXT}
          >
            {label}
          </text>
        ))}
        {grid.cells.map((cell) => {
          const { x, y } = heatmapCellRect(cell.col, cell.row);
          if (cell.level === "future") {
            return (
              <rect
                key={cell.date}
                x={px(x + 0.4)}
                y={px(y + 0.4)}
                width={px(HEATMAP_CELL - 0.8)}
                height={px(HEATMAP_CELL - 0.8)}
                rx={1}
                fill="none"
                strokeWidth={0.8}
                strokeDasharray="1.5 1.1"
                className="stroke-neutral-400 dark:stroke-neutral-600"
              />
            );
          }
          return (
            <rect
              key={cell.date}
              x={px(x)}
              y={px(y)}
              width={HEATMAP_CELL}
              height={HEATMAP_CELL}
              rx={1.1}
              className={LEVEL_CLASS[cell.level]}
            />
          );
        })}
        <rect
          x={px(selectedRect.x - 1)}
          y={px(selectedRect.y - 1)}
          width={px(HEATMAP_CELL + 2)}
          height={px(HEATMAP_CELL + 2)}
          rx={1.8}
          fill="none"
          strokeWidth={1.3}
          className="stroke-neutral-950 dark:stroke-white"
        />
      </svg>

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-neutral-600 dark:text-neutral-400">
        <span className="tabular-nums">
          {grid.totalSessions} {grid.totalSessions === 1 ? "workout" : "workouts"} · {grid.activeDays}{" "}
          {grid.activeDays === 1 ? "day" : "days"}
        </span>
        <span aria-hidden="true" className="flex items-center gap-2.5">
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-[2px] bg-neutral-200 dark:bg-neutral-800" />0
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-[2px] bg-emerald-500 dark:bg-emerald-700" />1
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-[2px] bg-emerald-800 dark:bg-emerald-400" />2+
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-[2px] border border-dashed border-neutral-400 dark:border-neutral-600" />
            Future
          </span>
        </span>
      </div>

      <div
        className={`flex justify-between gap-2 rounded-lg border border-neutral-300 px-3 py-2 dark:border-neutral-700 ${
          activeCell.workouts.length > 0 ? "items-start" : "items-center"
        }`}
      >
        <div aria-live="polite" className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="text-sm">
            <span className="font-medium tabular-nums">{formatCalendarDate(activeCell.date)}</span>
            <span className="text-neutral-600 dark:text-neutral-400"> · {dayStatus}</span>
          </p>
          {activeCell.workouts.length > 0 ? (
            <div className="-ml-2 flex flex-wrap items-center gap-x-1 gap-y-0.5">
              {activeCell.workouts.map((workout) => (
                <SafeLink key={workout.id} href={workoutHref(workout.id)} className={workoutLink}>
                  <span className="underline underline-offset-4 wrap-anywhere">{workout.title}</span>
                  <span aria-hidden="true" className="text-neutral-600 dark:text-neutral-400">
                    →
                  </span>
                </SafeLink>
              ))}
            </div>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            aria-label="Previous training day"
            aria-disabled={prevDate === null || undefined}
            onClick={() => {
              if (prevDate) setSelectedDate(prevDate);
            }}
            className={stepperButton}
          >
            ←
          </button>
          <button
            type="button"
            aria-label="Next training day"
            aria-disabled={nextDate === null || undefined}
            onClick={() => {
              if (nextDate) setSelectedDate(nextDate);
            }}
            className={stepperButton}
          >
            →
          </button>
        </div>
      </div>
    </div>
  );
}
