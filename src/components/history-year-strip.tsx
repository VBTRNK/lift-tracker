"use client";

import { px } from "@/domain/chart";
import type { YearStripData } from "@/domain/progress";

const WIDTH = 380;
const GRID_TOP = 42;

/**
 * 12-calendar-month strip on `/history` (M1–M2): month names and counts on
 * top, one square per day up to today below (Monday on top, black when at
 * least one workout was logged). Display-only, client-side SVG (ADR-009).
 */
export function HistoryYearStrip({ strip }: { strip: YearStripData }) {
  const pitch = WIDTH / strip.weeks;
  const size = pitch - 1.1;
  const height = Math.ceil(GRID_TOP + 7 * pitch);

  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${height}`}
      role="img"
      aria-label={strip.label}
      className="mb-0.5 block h-auto w-full"
    >
      {strip.months.map((m, i) => {
        const x = px((i * WIDTH) / 12);
        return (
          <g key={m.month}>
            <text x={x} y={11} fontSize={13} fontWeight={500} className="fill-muted">
              {m.short}
            </text>
            <text x={x} y={31} fontSize={18} fontWeight={800} className="fill-ink">
              {m.count}
            </text>
          </g>
        );
      })}
      {strip.cells.map((cell) => (
        <rect
          key={`${cell.col}-${cell.row}`}
          x={px(cell.col * pitch)}
          y={px(GRID_TOP + cell.row * pitch)}
          width={px(size)}
          height={px(size)}
          className={cell.active ? "fill-ink" : "fill-empty"}
        />
      ))}
    </svg>
  );
}
