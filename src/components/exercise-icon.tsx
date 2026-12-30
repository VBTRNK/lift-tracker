"use client";

import { ICONS, type IconName, type IconShape } from "@/domain/exercise-icons";

const SIZES = {
  xs: "size-6",
  sm: "size-[34px]",
  md: "size-10",
  lg: "size-11",
} as const;

/**
 * An exercise's pictogram. Decorative: the name beside it says what it is.
 * Client-side, so the server never sends an SVG in pieces (ADR-009).
 */
export function ExerciseIcon({
  name,
  small = false,
  size,
}: {
  name: IconName;
  small?: boolean;
  size?: keyof typeof SIZES;
}) {
  const shape: IconShape = ICONS[name];
  const dim = size ? SIZES[size] : small ? SIZES.sm : SIZES.lg;
  return (
    <svg
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
      className={`shrink-0 ${dim}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {shape.lines.map((d) => (
        <path key={d} d={d} />
      ))}
      {shape.dots?.map(([cx, cy, r]) => (
        <circle key={`d${cx},${cy}`} cx={cx} cy={cy} r={r} fill="currentColor" stroke="none" />
      ))}
      {shape.rings?.map(([cx, cy, r]) => (
        <circle key={`r${cx},${cy}`} cx={cx} cy={cy} r={r} />
      ))}
    </svg>
  );
}
