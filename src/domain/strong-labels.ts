// Strong's exercise labels and the catalogue IDs they import as (private plan
// §7, ADR-010). Plain data: the importer maps with it, and the logger uses it
// so a new exercise named with Strong's spelling finds the catalogue one.

export interface LabelMapping {
  exercise_id: string;
  /** Strong exports assistance as a load; store it as a negative load. */
  assistance?: true;
}

/**
 * Exact Strong labels to catalogue IDs. The §7 rows are settled: `Pull Up`,
 * `Chest Dip (Assisted)`, `Chest Dip` (D5) and the two DB overhead presses.
 * The rest are Strong's built-in names, to be confirmed against a fresh
 * export: a label not listed here is reported and imported under a derived
 * `strong:` ID, never guessed onto a catalogue ID.
 */
export const STRONG_LABELS: Readonly<Record<string, LabelMapping>> = {
  "Pull Up": { exercise_id: "pull_up" },
  "Chest Dip (Assisted)": { exercise_id: "chest_dip_bw", assistance: true },
  "Chest Dip": { exercise_id: "chest_dip_unconfirmed" },
  "Seated Overhead Press (Dumbbell)": { exercise_id: "seated_db_overhead_press" },
  "Overhead Press (Dumbbell)": { exercise_id: "db_overhead_press" },
  "Incline Bench Press (Dumbbell)": { exercise_id: "incline_db_press" },
  "Seated Leg Curl (Machine)": { exercise_id: "seated_leg_curl" },
  "Lateral Raise (Dumbbell)": { exercise_id: "db_lateral_raise" },
  "Triceps Extension": { exercise_id: "triceps_extension" },
  "Triceps Extension (Machine)": { exercise_id: "triceps_extension" },
  "Seated Calf Raise (Machine)": { exercise_id: "seated_calf_raise" },
  "Seated Row (Machine)": { exercise_id: "seated_machine_row" },
  "Leg Press": { exercise_id: "leg_press" },
  "Bicep Curl (Dumbbell)": { exercise_id: "db_bicep_curl" },
  "Standing Calf Raise (Machine)": { exercise_id: "standing_calf_raise" },
  "Calf Press on Leg Press": { exercise_id: "leg_press_calf_raise" },
  "Decline Crunch": { exercise_id: "weighted_decline_crunch" },
  "Running (Treadmill)": { exercise_id: "treadmill" },
  "Walking (Treadmill)": { exercise_id: "treadmill" },
};
