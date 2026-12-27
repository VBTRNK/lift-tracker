"use client";

import { linearScale, pathWithGaps, px } from "@/domain/chart";
import { formatDecimal } from "@/domain/format";

/** One unit is one pixel on the 412 px phone. */
const WIDTH = 380;
const HEIGHT = 186;
/** The second column of the house style; the y labels stand in the first. */
const LEFT = 80;
/** Keeps the red square of the last day inside the margin. */
const RIGHT = 372;
const TOP = 6;
const BOTTOM = 146;

interface Point {
  x: number;
  y: number;
}

/**
 * A trend across the screen (#85): grey squares for readings, a line that
 * breaks where y is null, and its latest point in red. The whole SVG is one
 * client component with plain numbers as props (ADR-009). The y range is the
 * first to the last tick; ticks and labels are in data units.
 */
export function TrendChart({
  label,
  xDomain,
  yTicks,
  xLabels,
  dots,
  dotSize,
  line,
  isolated,
}: {
  label: string;
  xDomain: readonly [number, number];
  yTicks: readonly number[];
  xLabels: readonly { x: number; text: string }[];
  dots: readonly Point[];
  /** The side of a reading's square. */
  dotSize: number;
  line: readonly { x: number; y: number | null }[];
  /** Points of the line with no neighbour and no reading, which it can't draw. */
  isolated: readonly Point[];
}) {
  const x = linearScale(xDomain, [LEFT, RIGHT]);
  const y = linearScale([yTicks[0], yTicks[yTicks.length - 1]], [BOTTOM, TOP]);
  const latest = line.findLast((point): point is Point => point.y !== null);
  const square = (point: Point, size: number) => ({
    x: px(x(point.x) - size / 2),
    y: px(y(point.y) - size / 2),
    width: size,
    height: size,
  });
  return (
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={label} className="h-auto w-full" fontSize={14}>
      {yTicks.map((tick) => (
        <g key={tick}>
          <line x1={0} x2={WIDTH} y1={px(y(tick))} y2={px(y(tick))} className="stroke-line" strokeWidth={1} />
          <text x={0} y={px(y(tick) + 15)} className={Number.isInteger(tick) ? "fill-ink font-bold" : "fill-muted"}>
            {formatDecimal(tick)}
          </text>
        </g>
      ))}
      {xLabels.map((tick, i) => (
        <text
          key={i}
          x={xLabels.length > 1 && i > 0 ? WIDTH : px(x(tick.x))}
          y={HEIGHT - 4}
          textAnchor={xLabels.length === 1 ? "middle" : i === 0 ? "start" : "end"}
          className="fill-muted"
        >
          {tick.text}
        </text>
      ))}
      {dots.map((dot) => (
        <rect key={dot.x} {...square(dot, dotSize)} className="fill-muted" />
      ))}
      <path
        d={pathWithGaps(line.map((point) => ({ x: x(point.x), y: point.y === null ? null : y(point.y) })))}
        fill="none"
        strokeWidth={2.6}
        className="stroke-ink"
      />
      {isolated.map((point) => (
        <rect key={point.x} {...square(point, 6)} fill="none" strokeWidth={2} className="stroke-ink" />
      ))}
      {latest ? <rect {...square(latest, 10)} className="fill-now" /> : null}
    </svg>
  );
}
