"use client";

// The app's own small icons. Decorative: the button or link says what it does.
// Client-side, so the server never sends an SVG in pieces (ADR-009).

const PATHS = {
  home: ["M4 11.5 12 5l8 6.5V20h-5.5v-5.5h-5V20H4z"],
  history: ["M4.5 6.5h15v13h-15z", "M4.5 11h15", "M8.5 4v4", "M15.5 4v4"],
  progress: ["M4 18.5l5.5-6.5 4 3.5L20 7", "M15 6.5h5.3v5.3"],
  weight: ["M4.5 4.5h15v15h-15z", "M8 12a4 4 0 0 1 8 0z", "M12 12l1.6-2.2"],
  settings: [
    "M4 8h9",
    "M17.5 8H20",
    "M4 16h2.5",
    "M11 16h9",
    "M15.2 5.7a2.3 2.3 0 1 0 .1 0z",
    "M8.7 13.7a2.3 2.3 0 1 0 .1 0z",
  ],
  swap: ["M5 8.5h13.5", "M15 5l3.5 3.5L15 12", "M19 15.5H5.5", "M9 12l-3.5 3.5L9 19"],
  check: ["M5 12.5l4.7 4.7L19.3 7.3"],
  /** Opens in place; turned with `rotate-180` it closes. */
  open: ["M6 9.5l6 6 6-6"],
  prev: ["M14.5 6l-6 6 6 6"],
  next: ["M9.5 6l6 6-6 6"],
  back: ["M19.5 12h-15", "M10.5 6l-6 6 6 6"],
  forward: ["M4.5 12h15", "M13.5 6l6 6-6 6"],
  up: ["M12 19.5v-15", "M6 10.5l6-6 6 6"],
  down: ["M12 4.5v15", "M6 13.5l6 6 6-6"],
  plus: ["M12 5v14", "M5 12h14"],
  minus: ["M5 12h14"],
  close: ["M6 6l12 12", "M18 6L6 18"],
  trash: ["M4 7h16", "M9 7V4h6v3", "M6 7l1 13h10l1-13", "M10 11v6", "M14 11v6"],
  pen: ["M5 19l1-4L16 5l3 3L9 18z", "M14 7l3 3"],
  redo: ["M18.6 14.2a7 7 0 1 1-1-6.6", "M18.4 3.4v4.8h-4.8"],
  clock: ["M12 7v5l3 2", "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18"],
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({
  name,
  className = "size-6",
  strokeWidth = 2,
}: {
  name: IconName;
  className?: string;
  strokeWidth?: number;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className={`shrink-0 ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
