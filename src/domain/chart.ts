// Chart geometry for the SVG charts (ADR-015). Pure numbers in, numbers and
// path strings out, so the drawing needs no `style` attribute (B8) and the
// geometry is unit-tested.

/**
 * Roughly `count` evenly spaced round values that cover `min`..`max`. `whole`
 * keeps a step of 2.5 from putting ticks between whole numbers.
 */
export function niceTicks(min: number, max: number, count = 4, minStep = 0, whole = false): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) throw new Error("Ticks need finite bounds");
  let low = Math.min(min, max);
  let high = Math.max(min, max);
  if (low === high) {
    // One value: centre it between two ticks.
    const pad = minStep > 0 ? minStep : Math.max(Math.abs(low) * 0.05, 1);
    low -= pad;
    high += pad;
  }
  const rough = (high - low) / Math.max(count, 1);
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const fraction = rough / magnitude;
  const halves = !whole || magnitude >= 10;
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 && halves ? 2.5 : fraction <= 5 ? 5 : 10;
  const step = Math.max(nice * magnitude, minStep);
  const first = Math.floor(low / step + 1e-9) * step;
  const last = Math.ceil(high / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let i = 0; first + i * step <= last + step / 1e6; i++) {
    // Rounding keeps 0.1 + 0.2 from showing up as a tick.
    ticks.push(Math.round((first + i * step) * 1e6) / 1e6 || 0);
  }
  return ticks;
}

/** A linear map from a data domain onto a pixel range. A zero-width domain maps to the middle. */
export function linearScale(domain: readonly [number, number], range: readonly [number, number]): (value: number) => number {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  if (d0 === d1) return () => (r0 + r1) / 2;
  return (value) => r0 + ((value - d0) / (d1 - d0)) * (r1 - r0);
}

/**
 * Where the plot starts, in SVG units, so the widest y label fits left of it
 * at the charts' 12-unit text (F12). 7.2 units a character is more than a
 * digit takes in Roboto; 8 are the gap to the plot and the margin.
 */
export function yAxisLeft(labels: readonly string[]): number {
  const longest = Math.max(0, ...labels.map((label) => label.length));
  return Math.max(40, Math.ceil(longest * 7.2) + 8);
}

/** One decimal is enough for a pixel and keeps the HTML small. */
export function px(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * An SVG path through the points in order. A `null` y breaks the line: the
 * next point starts a new segment, so a gap is drawn as a gap, never as zero.
 * A segment of one point draws nothing; draw dots (or hollow markers for
 * isolated carried-in averages) for single points.
 */
export function pathWithGaps(points: readonly { x: number; y: number | null }[]): string {
  const parts: string[] = [];
  let start: { x: number; y: number } | null = null;
  let open = false;
  for (const point of points) {
    if (point.y === null) {
      start = null;
      open = false;
      continue;
    }
    if (start === null) {
      start = { x: point.x, y: point.y };
      continue;
    }
    if (!open) {
      parts.push(`M${px(start.x)} ${px(start.y)}`);
      open = true;
    }
    parts.push(`L${px(point.x)} ${px(point.y)}`);
  }
  return parts.join(" ");
}

/**
 * Non-null points in `line` whose immediate neighbors are `null` or out of
 * bounds (so `pathWithGaps` draws no stroke) and that have no observed dot at
 * the same `x` (R2-2).
 */
export function isolatedLinePoints(
  line: readonly { x: number; y: number | null }[],
  dots: readonly { x: number; y: number }[],
): { x: number; y: number }[] {
  const dotXs = new Set(dots.map((dot) => dot.x));
  const isolated: { x: number; y: number }[] = [];
  for (let i = 0; i < line.length; i++) {
    const point = line[i];
    if (point.y === null) continue;
    const prevNull = i === 0 || line[i - 1].y === null;
    const nextNull = i === line.length - 1 || line[i + 1].y === null;
    if (prevNull && nextNull && !dotXs.has(point.x)) {
      isolated.push({ x: point.x, y: point.y });
    }
  }
  return isolated;
}
