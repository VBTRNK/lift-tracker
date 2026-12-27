"use client";

export interface DrawingProps {
  label: string;
  width: number;
  height: number;
  unit: string;
  left: number;
  right: number;
  grid: readonly { y: number; text: string }[];
  xs: readonly { x: number; text: string; anchor: "start" | "middle" | "end" }[];
  /** The line's path; empty without a line. */
  d: string;
  /** Centres of the line's points without a neighbour, and of the dots. */
  rings: readonly (readonly [number, number])[];
  dots: readonly (readonly [number, number])[];
  dotRadius: number;
}

const TEXT = "fill-muted";
const INK = "stroke-ink";

/**
 * `LineChart`'s whole SVG in one client component, from plain numbers. React
 * sends a large server-drawn SVG in pieces, each hidden with a `style`
 * attribute that the CSP blocks (ADR-009).
 */
export function Drawing({
  label,
  width,
  height,
  unit,
  left,
  right,
  grid,
  xs,
  d,
  rings,
  dots,
  dotRadius,
}: DrawingProps) {
  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className="h-auto w-full" fontSize={12}>
      <text x={4} y={12} className={TEXT}>
        {unit}
      </text>
      {grid.map(({ y, text }) => (
        <g key={y}>
          <line x1={left} x2={right} y1={y} y2={y} className="stroke-line" strokeWidth={1} />
          <text x={left - 6} y={y + 4} textAnchor="end" className={TEXT}>
            {text}
          </text>
        </g>
      ))}
      {xs.map(({ x, text, anchor }, i) => (
        <text key={i} x={x} y={height - 6} textAnchor={anchor} className={TEXT}>
          {text}
        </text>
      ))}
      {d !== "" ? <path d={d} fill="none" strokeWidth={2.5} strokeLinejoin="round" className={INK} /> : null}
      {rings.map(([cx, cy], i) => (
        <circle key={i} cx={cx} cy={cy} r={dotRadius + 0.5} fill="none" strokeWidth={2} className={INK} />
      ))}
      {dots.map(([cx, cy], i) => (
        <circle key={i} cx={cx} cy={cy} r={dotRadius} className="fill-ink" />
      ))}
    </svg>
  );
}
