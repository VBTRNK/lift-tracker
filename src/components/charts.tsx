// SVG charts drawn with geometry, presentation attributes and Tailwind
// classes only: no `style` attribute, so the nonce-only CSP holds (B8,
// ADR-015). No hooks, so server and client components can both render them.

import { isolatedLinePoints, linearScale, pathWithGaps, px, yAxisLeft } from "@/domain/chart";

const WIDTH = 360;
const TEXT = "fill-neutral-600 dark:fill-neutral-400";
const GRID = "stroke-neutral-300 dark:stroke-neutral-700";
const INK = "stroke-emerald-700 dark:stroke-emerald-400";
const DOT = "fill-emerald-700 dark:fill-emerald-400";

export interface XLabel {
  x: number;
  text: string;
}

/**
 * Dots and a line on a time axis. `line` breaks where y is null. The y range
 * is the first to the last tick. Ticks and labels are in data units.
 */
export function LineChart({
  label,
  xDomain,
  yTicks,
  formatY,
  yUnit,
  xLabels,
  dots,
  line,
  dotRadius = 3,
  height = 190,
}: {
  label: string;
  xDomain: readonly [number, number];
  yTicks: readonly number[];
  formatY: (value: number) => string;
  yUnit: string;
  xLabels: readonly XLabel[];
  dots: readonly { x: number; y: number }[];
  line?: readonly { x: number; y: number | null }[];
  dotRadius?: number;
  height?: number;
}) {
  const left = yAxisLeft(yTicks.map(formatY));
  const right = WIDTH - 12;
  const top = 22;
  const bottom = height - 24;
  const x = linearScale(xDomain, [left, right]);
  const y = linearScale([yTicks[0], yTicks[yTicks.length - 1]], [bottom, top]);
  const pathD = line
    ? pathWithGaps(line.map((point) => ({ x: x(point.x), y: point.y === null ? null : y(point.y) })))
    : "";
  const isolated = line ? isolatedLinePoints(line, dots) : [];
  return (
    <svg viewBox={`0 0 ${WIDTH} ${height}`} role="img" aria-label={label} className="h-auto w-full" fontSize={12}>
      <text x={4} y={12} className={TEXT}>
        {yUnit}
      </text>
      {yTicks.map((tick) => (
        <g key={tick}>
          <line x1={left} x2={right} y1={px(y(tick))} y2={px(y(tick))} className={GRID} strokeWidth={1} />
          <text x={left - 6} y={px(y(tick)) + 4} textAnchor="end" className={TEXT}>
            {formatY(tick)}
          </text>
        </g>
      ))}
      {xLabels.map((tick, i) => (
        <text
          key={i}
          x={px(x(tick.x))}
          y={height - 6}
          textAnchor={xLabels.length === 1 ? "middle" : i === 0 ? "start" : i === xLabels.length - 1 ? "end" : "middle"}
          className={TEXT}
        >
          {tick.text}
        </text>
      ))}
      {pathD !== "" ? (
        <path
          d={pathD}
          fill="none"
          strokeWidth={2.5}
          strokeLinejoin="round"
          strokeLinecap="round"
          className={INK}
        />
      ) : null}
      {isolated.map((point, i) => (
        <circle
          key={i}
          cx={px(x(point.x))}
          cy={px(y(point.y))}
          r={dotRadius + 0.5}
          fill="none"
          strokeWidth={2}
          className={INK}
        />
      ))}
      {dots.map((dot, i) => (
        <circle key={i} cx={px(x(dot.x))} cy={px(y(dot.y))} r={dotRadius} className={DOT} />
      ))}
    </svg>
  );
}

/**
 * One bar per period with its count above it. A partial period is drawn as a
 * dashed outline, so it reads as unfinished without relying on colour.
 */
export function BarChart({
  label,
  bars,
  height = 120,
}: {
  label: string;
  bars: readonly { count: number; partial: boolean; tick: string | null }[];
  height?: number;
}) {
  const left = 4;
  const right = WIDTH - 4;
  const top = 20;
  const bottom = height - 22;
  const slot = (right - left) / Math.max(bars.length, 1);
  const barWidth = Math.min(slot * 0.62, 28);
  const max = Math.max(1, ...bars.map((bar) => bar.count));
  const y = linearScale([0, max], [bottom, top]);
  return (
    <svg viewBox={`0 0 ${WIDTH} ${height}`} role="img" aria-label={label} className="h-auto w-full" fontSize={12}>
      <line x1={left} x2={right} y1={bottom + 0.5} y2={bottom + 0.5} className={GRID} strokeWidth={1} />
      {bars.map((bar, i) => {
        const centre = left + slot * (i + 0.5);
        const barTop = y(bar.count);
        return (
          <g key={i}>
            {bar.count > 0 ? (
              <rect
                x={px(centre - barWidth / 2)}
                y={px(barTop)}
                width={px(barWidth)}
                height={px(bottom - barTop)}
                rx={2}
                className={
                  bar.partial
                    ? "fill-emerald-700/15 stroke-emerald-700 dark:fill-emerald-400/15 dark:stroke-emerald-400"
                    : "fill-emerald-700 dark:fill-emerald-500"
                }
                strokeWidth={bar.partial ? 1.5 : 0}
                strokeDasharray={bar.partial ? "4 3" : undefined}
              />
            ) : bar.partial ? (
              <rect
                x={px(centre - barWidth / 2)}
                y={bottom - 6}
                width={px(barWidth)}
                height={6}
                rx={2}
                fill="none"
                className="stroke-emerald-700 dark:stroke-emerald-400"
                strokeWidth={1.5}
                strokeDasharray="4 3"
              />
            ) : null}
            <text x={px(centre)} y={px(bar.count > 0 || !bar.partial ? barTop - 5 : bottom - 10)} textAnchor="middle" className={bar.count > 0 ? "fill-current" : TEXT}>
              {bar.count}
            </text>
            {bar.tick ? (
              <text x={px(centre)} y={height - 6} textAnchor="middle" className={TEXT}>
                {bar.tick}
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}
