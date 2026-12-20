// Routines A and B (private plan §5). Targets, set counts and rest belong to
// the routine; loads never do (D2: starting loads are typed once and never
// stored). Starting a workout copies a routine; nothing edits it.

import type { RoutineKey } from "./types.ts";

export interface Target {
  min: number;
  max: number;
  unit: "reps" | "seconds";
}

export interface RoutineSlot {
  /** "1"–"6" for the main positions, or the supplemental slot's kind. */
  slot: string;
  kind: "main" | "finisher" | "optional";
  /**
   * The exercise, or the variants to choose from. The first is the default
   * when nothing was chosen before.
   */
  exercise_ids: readonly [string, ...string[]];
  /**
   * With several variants: what Home calls the choice. Later sessions reuse
   * the variant the latest finished session of this routine used.
   */
  choice?: {
    label: string;
    /** No default before the first choice: the owner picks one (the dip, §5). */
    ask_first?: true;
  };
  /** Rows the preset starts with. An extra set goes in with Add set. */
  sets: number;
  target: Target;
  rest_sec: number;
}

export interface Routine {
  key: RoutineKey;
  title: string;
  slots: readonly RoutineSlot[];
}

const LONG_REST = 150;
const SHORT_REST = 90;

function main(
  slot: number,
  exercise_ids: readonly [string, ...string[]],
  sets: number,
  min: number,
  max: number,
  choice?: RoutineSlot["choice"],
): RoutineSlot {
  return {
    slot: String(slot),
    kind: "main",
    exercise_ids,
    ...(choice ? { choice } : {}),
    sets,
    target: { min, max, unit: "reps" },
    rest_sec: slot <= 2 ? LONG_REST : SHORT_REST,
  };
}

export const ROUTINES: Readonly<Record<RoutineKey, Routine>> = {
  A: {
    key: "A",
    title: "Workout A",
    slots: [
      main(1, ["incline_db_press"], 3, 8, 10),
      main(2, ["pull_up"], 3, 6, 12),
      main(3, ["seated_leg_curl"], 2, 10, 15),
      main(4, ["db_lateral_raise"], 2, 12, 15),
      main(5, ["triceps_extension"], 2, 10, 15),
      main(6, ["leg_press_calf_raise"], 2, 12, 15),
      {
        slot: "finisher",
        kind: "finisher",
        exercise_ids: ["copenhagen_plank", "adductor_squeeze"],
        choice: { label: "Finisher" },
        sets: 1,
        target: { min: 15, max: 20, unit: "seconds" },
        rest_sec: SHORT_REST,
      },
    ],
  },
  B: {
    key: "B",
    title: "Workout B",
    slots: [
      main(1, ["seated_machine_row"], 3, 6, 10),
      // The owner picks the dip on the first B; later Bs reuse the latest.
      main(2, ["chest_dip_machine", "chest_dip_bw"], 3, 10, 15, { label: "Dip", ask_first: true }),
      main(3, ["leg_press"], 2, 10, 15),
      main(4, ["seated_db_overhead_press"], 2, 8, 10),
      main(5, ["db_bicep_curl"], 2, 10, 15),
      main(6, ["standing_calf_raise", "leg_press_calf_raise"], 2, 12, 15, { label: "Calf raise" }),
      // Part of B, skipped by leaving it unchecked: never a third workout.
      {
        slot: "optional",
        kind: "optional",
        exercise_ids: ["weighted_decline_crunch"],
        sets: 2,
        target: { min: 12, max: 15, unit: "reps" },
        rest_sec: SHORT_REST,
      },
    ],
  },
};
