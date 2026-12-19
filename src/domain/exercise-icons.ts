// A pictogram per exercise, keyed by catalogue ID (ADR-007 keeps IDs
// stable, so an icon never changes meaning). Figures share one grid:
// 32 × 32, stroked 2 wide with round ends, and a filled head.

import { CATALOGUE } from "./catalogue.ts";
import type { MetricType } from "./types.ts";

export interface IconShape {
  /** Stroked paths. */
  lines: readonly string[];
  /** Filled discs: [cx, cy, r]. */
  dots?: readonly (readonly [number, number, number])[];
  /** Stroked circles: [cx, cy, r]. */
  rings?: readonly (readonly [number, number, number])[];
}

const HEAD = 2.6;

/** A dumbbell seen side on, centred on (x, y), as plates and a handle. */
function dumbbell(x: number, y: number): string {
  return `M${x - 3} ${y}h6 M${x - 3} ${y - 2}v4 M${x + 3} ${y - 2}v4`;
}

export const ICONS = {
  // Back on an incline bench, both dumbbells pressed up.
  incline_press: {
    lines: ["M5 15l12 10h9", "M14 22v6", "M10 13l8 7 6-1 1 8", "M11 13l2-7", dumbbell(13, 4.5)],
    dots: [[6.5, 10, HEAD]],
  },
  // Chin over the bar, elbows out.
  pull_up: {
    lines: ["M4 4h24", "M10 4l1 7 5 3 5-3 1-7", "M16 14v8", "M16 22l-1 7", "M16 22l3 6"],
    dots: [[16, 9.5, HEAD]],
  },
  // Seated, the shin curled under the seat against a pad.
  leg_curl: {
    lines: ["M7 10l1 10h9", "M10 9l1 9h9l-3 8", "M10 11l4 4"],
    dots: [[10, 5.5, HEAD]],
    rings: [[21, 25, 2]],
  },
  // Arms straight out to the sides.
  lateral_raise: {
    lines: ["M7 11h18", "M16 9v10", "M16 19l-3 9", "M16 19l3 9", "M6 9v4", "M26 9v4"],
    dots: [[16, 5.5, HEAD]],
  },
  // Side on: the elbow points up, the dumbbell lowered behind the head.
  triceps_extension: {
    lines: ["M16 13v9", "M16 13l-1-8-5 4", "M16 22l-2 7", "M16 22l3 7", "M9 7v4"],
    dots: [[19, 10, HEAD]],
  },
  // Standing tall on a step, heels raised.
  standing_calf: {
    lines: ["M14 8v10", "M14 18v7l3 2", "M16 28h11", "M24 15V7", "M21 10l3-3 3 3"],
    dots: [[14, 4.5, HEAD]],
  },
  // Seated, a pad on the knees, heels raised off a block.
  seated_calf: {
    lines: ["M4 19h8", "M8 9l1 8h8v8l3 2", "M13 14h7", "M19 29h8", "M25 19v-8", "M22 14l3-3 3 3"],
    dots: [[8, 5.5, HEAD]],
  },
  // Reclined in the leg press, legs straight, toes on the plate.
  leg_press_calf: {
    lines: ["M5 13l5 13h4", "M7 14l6 9 11-10", "M22 8l6 8"],
    dots: [[6, 10, HEAD]],
  },
  // Side plank, the top leg resting on a bench.
  copenhagen: {
    lines: ["M3 28h26", "M8 22l17-7", "M8 22v5h5", "M22 15h7", "M27 15v13"],
    dots: [[6, 18.5, HEAD]],
  },
  // On the back, knees up, a ball squeezed at the knees.
  adductor: {
    lines: ["M3 28h26", "M9 26h8l4-7 5 7", "M11 26l3-4"],
    dots: [[6, 24.5, HEAD]],
    rings: [[21, 15, 2.8]],
  },
  // Seated, pulling a handle along the cable.
  row: {
    lines: ["M7 22h7", "M10 11v10h7l5 4", "M10 13l5 2h5", "M20 15h7", "M27 6v22"],
    dots: [[10, 7.5, HEAD]],
  },
  // Between two handles, arms straight.
  dip: {
    lines: ["M12 10l-4 6", "M20 10l4 6", "M12 10h8", "M16 10v9", "M16 19l-2 8", "M16 19l2 8", "M5 16h6", "M21 16h6", "M8 16v13", "M24 16v13"],
    dots: [[16, 6, HEAD]],
  },
  // Reclined, pressing the plate up and away.
  leg_press: {
    lines: ["M4 14l5 13h5", "M6 15l6 9 4-9 6-2", "M20 8l5 9", "M28 6l-5 5"],
    dots: [[5, 11, HEAD]],
  },
  // Dumbbells pressed overhead from a bench.
  seated_overhead: {
    lines: ["M13 13l-4-2V5", "M19 13l4-2V5", "M13 13h6", "M16 13v9", "M10 22h12", "M13 22v6", "M19 22v6", dumbbell(9, 4), dumbbell(23, 4)],
    dots: [[16, 9, HEAD]],
  },
  // Dumbbells pressed overhead, standing.
  standing_overhead: {
    lines: ["M13 13l-4-2V5", "M19 13l4-2V5", "M13 13h6", "M16 13v9", "M16 22l-3 7", "M16 22l3 7", dumbbell(9, 4), dumbbell(23, 4)],
    dots: [[16, 9, HEAD]],
  },
  // Both forearms curled up and out.
  curl: {
    lines: ["M14 10l-2 7-4-5", "M18 10l2 7 4-5", "M14 10h4", "M16 10v9", "M16 19l-3 9", "M16 19l3 9", "M8 10v4", "M24 10v4"],
    dots: [[16, 5.5, HEAD]],
  },
  // Head low on a decline bench, the chest curled up with a plate.
  decline_crunch: {
    lines: ["M4 27l22-10", "M19 20l-6-5", "M19 20l5-7 3 4", "M14 16l3-4"],
    dots: [[11, 12, HEAD]],
  },
  // Running on a belt.
  treadmill: {
    lines: ["M15 9l-2 8", "M14 11l4 2 2-3", "M14 11l-4 3-2-2", "M13 17l4 4-1 5", "M13 17l-2 5-4 1", "M4 28h20", "M24 28l3-15"],
    dots: [[16, 5.5, HEAD]],
  },
  // Fallbacks for custom and unknown exercises.
  dumbbell: {
    lines: ["M7 12v8", "M10 9v14", "M22 9v14", "M25 12v8", "M10 16h12"],
  },
  stopwatch: {
    lines: ["M13 5h6", "M16 5v4", "M16 18v-5", "M23 10l2-2"],
    rings: [[16, 18, 9]],
  },
} satisfies Record<string, IconShape>;

export type IconName = keyof typeof ICONS;

const BY_EXERCISE: Readonly<Record<string, IconName>> = {
  incline_db_press: "incline_press",
  pull_up: "pull_up",
  seated_leg_curl: "leg_curl",
  db_lateral_raise: "lateral_raise",
  triceps_extension: "triceps_extension",
  seated_calf_raise: "seated_calf",
  copenhagen_plank: "copenhagen",
  adductor_squeeze: "adductor",
  seated_machine_row: "row",
  chest_dip_machine: "dip",
  chest_dip_bw: "dip",
  chest_dip_unconfirmed: "dip",
  leg_press: "leg_press",
  seated_db_overhead_press: "seated_overhead",
  db_bicep_curl: "curl",
  standing_calf_raise: "standing_calf",
  leg_press_calf_raise: "leg_press_calf",
  weighted_decline_crunch: "decline_crunch",
  db_overhead_press: "standing_overhead",
  treadmill: "treadmill",
};

/** The icon for an exercise: its own for a catalogued one, else by metric. */
export function exerciseIcon(exerciseId: string, metric: MetricType): IconName {
  const own = CATALOGUE.has(exerciseId) ? BY_EXERCISE[exerciseId] : undefined;
  return own ?? (metric === "duration" ? "stopwatch" : "dumbbell");
}
