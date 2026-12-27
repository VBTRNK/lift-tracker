// Workout data shapes (docs/decisions.md, ADR-007). The same shapes travel
// from the logger to the server, into the `exercises` jsonb column and back.
// Field names are snake_case because they are stored as JSON as-is.

/** How a set is measured. */
export type MetricType =
  /** Load in kg and reps. Load is never negative. */
  | "weight_reps"
  /** Bodyweight plus a load in kg: 0 is BW, positive is added load,
   *  negative is assistance. Reps. */
  | "bw_plus"
  /** Seconds, with no load or reps. */
  | "duration";

/** Whether a timed hold's seconds count per side or once. */
export type TimingConvention = "per_side" | "single";

/** Stable slug identifying a routine template (`^[A-Za-z0-9_-]{1,64}$`, #33). */
export type RoutineKey = string;

export type WorkoutSource = "preset" | "custom" | "strong_import";

/** One completed set of a finished workout. Inapplicable values are null. */
export interface LoggedSet {
  weight_kg: number | null;
  reps: number | null;
  duration_sec: number | null;
  is_warmup: boolean;
}

interface ExerciseEntryBase<S> {
  /** Stable variant ID from the catalogue, or a custom or imported ID. */
  exercise_id: string;
  /** Display label at the time the workout was logged. */
  label: string;
  /**
   * The exercise this one stood in for, once, in a preset (#45, ADR-014).
   * Only the next preset's variant choice reads it.
   */
  substitute_for?: string;
  sets: S[];
}

/** One exercise instance in a workout, with its sets in display order. */
export type ExerciseEntryOf<S> =
  | (ExerciseEntryBase<S> & { metric_type: "weight_reps" | "bw_plus" })
  | (ExerciseEntryBase<S> & {
      metric_type: "duration";
      timing: TimingConvention;
    });

export type ExerciseEntry = ExerciseEntryOf<LoggedSet>;

/** The legal `source`, `routine_key` and `import_key` combinations. */
export type WorkoutOrigin =
  | { source: "preset"; routine_key: RoutineKey; import_key: null }
  | { source: "custom"; routine_key: null; import_key: null }
  | { source: "strong_import"; routine_key: null; import_key: string };

/** A finished workout: one row of `lift_tracker.workouts`, without its owner. */
export type Workout = WorkoutOrigin & {
  id: string;
  /** ISO 8601 instant. */
  started_at: string;
  /** ISO 8601 instant, never before `started_at`. */
  ended_at: string;
  title: string;
  note: string | null;
  exercises: ExerciseEntry[];
};

/**
 * The fields of a finished workout needed for exercise summaries, Previous,
 * records and custom-exercise discovery (excludes title, note and metadata).
 */
export type WorkoutSummary = Pick<Workout, "id" | "started_at" | "exercises">;

/**
 * The fields of a finished workout Home needs to choose the next preset,
 * remember variant choices, prefill from every source, show this week and
 * recap a workout just saved (excludes note and import_key).
 */
export type HomeWorkoutSummary =
  | (HomeFields & { source: "preset"; routine_key: RoutineKey })
  | (HomeFields & { source: "custom"; routine_key: null })
  | (HomeFields & { source: "strong_import"; routine_key: null });

type HomeFields = WorkoutSummary & Pick<Workout, "ended_at" | "title">;

/** A set row while logging: values may be blank (null) until it is done. */
export interface DraftSet extends LoggedSet {
  /** Checked as completed. Only done sets are saved at finish. */
  done: boolean;
}

export type DraftExercise = ExerciseEntryOf<DraftSet>;

/** A workout being logged, kept on the device until it is finished. */
export type Draft = WorkoutOrigin & {
  id: string;
  started_at: string;
  title: string;
  note: string | null;
  exercises: DraftExercise[];
};

/** One row of `lift_tracker.body_metrics`, without its owner. */
export interface BodyMetric {
  /** Local calendar date, YYYY-MM-DD. */
  logged_date: string;
  weight_kg: number | null;
  waist_cm: number | null;
}
