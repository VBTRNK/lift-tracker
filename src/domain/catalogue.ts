// The exercise catalogue (private plan §5, ADR-007). IDs are stable forever:
// history, Previous and records key on them. Rename a label freely; never
// reuse or change an ID. Two variants that might differ get two IDs, because
// merging IDs later is easy and splitting them is not (D5).

import type { MetricType, TimingConvention } from "./types.ts";

interface CatalogueBase {
  id: string;
  label: string;
  /** Unit shown next to the value input, for example "kg per hand". */
  unit_label: string;
  /**
   * False keeps an exercise out of records and working-set volume: a timed
   * treadmill entry is cardio, not a strength lift (§7).
   */
  in_records: boolean;
  /**
   * Kept only to hold imported history; the logger doesn't offer it for new
   * sets (D5).
   */
  historical?: true;
}

export type CatalogueExercise =
  | (CatalogueBase & { metric_type: "weight_reps" | "bw_plus" })
  | (CatalogueBase & { metric_type: "duration"; timing: TimingConvention });

function lift(
  id: string,
  label: string,
  metric_type: Exclude<MetricType, "duration">,
  unit_label = metric_type === "bw_plus" ? "kg added" : "kg",
): CatalogueExercise {
  return { id, label, metric_type, unit_label, in_records: true };
}

function timed(
  id: string,
  label: string,
  timing: TimingConvention,
  in_records = true,
): CatalogueExercise {
  return {
    id,
    label,
    metric_type: "duration",
    timing,
    unit_label: timing === "per_side" ? "s per side" : "s",
    in_records,
  };
}

const ENTRIES: readonly CatalogueExercise[] = [
  // Workout A
  lift("incline_db_press", "Incline DB press", "weight_reps", "kg per hand"),
  lift("pull_up", "Pull-up", "bw_plus"),
  lift("seated_leg_curl", "Seated leg curl", "weight_reps"),
  lift("db_lateral_raise", "DB lateral raise", "weight_reps", "kg per hand"),
  lift("triceps_extension", "Triceps extension", "weight_reps"),
  lift("seated_calf_raise", "Seated calf raise", "weight_reps"),
  timed("copenhagen_plank", "Copenhagen plank", "per_side"),
  timed("adductor_squeeze", "Adductor squeeze", "single"),
  // Workout B
  lift("seated_machine_row", "Seated machine row", "weight_reps"),
  lift("chest_dip_machine", "Chest dip (machine)", "weight_reps"),
  // BW dips: 0 is BW, positive is a belt load, negative is assistance.
  lift("chest_dip_bw", "Chest dip (BW)", "bw_plus"),
  lift("leg_press", "Leg press", "weight_reps"),
  lift(
    "seated_db_overhead_press",
    "Seated DB overhead press",
    "weight_reps",
    "kg per hand",
  ),
  lift("db_bicep_curl", "DB bicep curl", "weight_reps", "kg per hand"),
  lift("standing_calf_raise", "Standing calf raise", "weight_reps"),
  lift("leg_press_calf_raise", "Leg-press calf raise", "weight_reps"),
  lift("weighted_decline_crunch", "Weighted decline crunch", "weight_reps"),
  // Outside the routines
  lift("db_overhead_press", "DB overhead press", "weight_reps", "kg per hand"),
  // Timed cardio, outside records and volume (§7).
  timed("treadmill", "Treadmill", "single", false),
  // Strong's unqualified "Chest Dip": kept permanently separate as imported
  // history (D5; ID stays stable forever per ADR-007).
  {
    ...lift("chest_dip_unconfirmed", "Chest dip (historical)", "weight_reps"),
    historical: true,
  },
];

export const CATALOGUE: ReadonlyMap<string, CatalogueExercise> = new Map(
  ENTRIES.map((entry) => [entry.id, entry]),
);

export function catalogueExercise(id: string): CatalogueExercise | undefined {
  return CATALOGUE.get(id);
}

/**
 * Display label for a stored exercise entry: the catalogue's current label
 * when catalogued (so catalogue labels can be renamed freely, ADR-007), else
 * the stored label.
 */
export function exerciseLabel(exerciseId: string, fallback: string): string {
  return CATALOGUE.get(exerciseId)?.label ?? fallback;
}

/**
 * Whether an exercise counts toward records. Custom and imported IDs that
 * aren't in the catalogue count.
 */
export function countsTowardRecords(exerciseId: string): boolean {
  return CATALOGUE.get(exerciseId)?.in_records ?? true;
}
