// What the lift graph on `/history` says (ADR-015, #15, #20): its title,
// summary, points and the set behind each point. Relative imports only so
// unit tests run it directly under Node (ADR-011).

import { formatDecimal, formatLoadWithUnit } from "./format.ts";
import {
  beatsBodyweightSet,
  bodyweightPoints,
  e1rmPoints,
  liftPoints,
  type BodyweightSeries,
  type LoggedExercise,
} from "./lift-graph.ts";
import type { LoggedSet, Workout } from "./types.ts";

export interface PlotPoint {
  workout_id: string;
  started_at: string;
  y: number;
  /** The set the dated log bolds; null for holds, which bold none. */
  set: LoggedSet | null;
  /** Shown after the workout's sets in the dated log. */
  note: string | null;
}

export interface LiftPlot {
  id: "e1rm" | "hold" | BodyweightSeries;
  /** Its name on the series toggle, which only a bodyweight lift has. */
  label?: string;
  title: string;
  summary: string | null;
  empty: string;
  unit: string;
  /** The smallest step between ticks. */
  step: number;
  /** Ticks fall on whole numbers only. */
  whole: boolean;
  format: (value: number) => string;
  /** Oldest first. */
  points: PlotPoint[];
}

type PlottedExercise = Pick<LoggedExercise, "id" | "label" | "metric_type" | "unit_label">;

/** "28,1 kg": an estimate to one decimal. */
function kg(value: number): string {
  return `${formatDecimal(Math.round(value * 10) / 10)} kg`;
}

/** "Latest … · Best …", the best being the first point that no other beats. */
function latestAndBest<P>(points: readonly P[], beats: (a: P, b: P) => boolean, text: (point: P) => string): string | null {
  if (points.length === 0) return null;
  const best = points.reduce((top, point) => (beats(point, top) ? point : top));
  return `Latest ${text(points[points.length - 1])} · Best ${text(best)}`;
}

function holdPlot(exercise: PlottedExercise, workouts: readonly Workout[]): LiftPlot {
  return {
    id: "hold",
    title: `Best hold per workout, ${exercise.unit_label}`,
    summary: null,
    empty: `No hold of ${exercise.label} has seconds logged yet.`,
    unit: exercise.unit_label,
    step: 1,
    whole: false,
    format: String,
    points: liftPoints(workouts, exercise.id, "none").map((point) => ({
      workout_id: point.workout_id,
      started_at: point.started_at,
      y: point.best,
      set: null,
      note: null,
    })),
  };
}

function e1rmPlot(exercise: PlottedExercise, workouts: readonly Workout[]): LiftPlot {
  const points = e1rmPoints(workouts, exercise.id);
  return {
    id: "e1rm",
    title: `Estimated 1RM${exercise.unit_label.includes("per hand") ? ", per hand" : ""}`,
    summary: latestAndBest(
      points,
      (a, b) => a.e1rm > b.e1rm,
      (point) => `${kg(point.e1rm)} (${formatLoadWithUnit("weight_reps", point.weight_kg)} × ${point.reps})`,
    ),
    empty: `No set of ${exercise.label} has both a load and reps yet.`,
    unit: "kg",
    step: 0.5,
    whole: false,
    format: formatDecimal,
    points: points.map((point) => ({
      workout_id: point.workout_id,
      started_at: point.started_at,
      y: point.e1rm,
      set: point.set,
      note: `e1RM ${kg(point.e1rm)}`,
    })),
  };
}

const BODYWEIGHT_EMPTY =
  "Chart tracks unassisted BW and weighted sets; assisted and unknown-load sets stay in the log below.";

function bodyweightPlot(series: BodyweightSeries, workouts: readonly Workout[], exerciseId: string): LiftPlot {
  const points = bodyweightPoints(workouts, exerciseId, series);
  const reps = series === "bw";
  return {
    id: series,
    label: reps ? "BW reps" : "Weighted",
    title: reps ? "Best reps (BW)" : "Best added load",
    summary: latestAndBest(
      points,
      beatsBodyweightSet,
      (point) =>
        reps
          ? `${point.reps} ${point.reps === 1 ? "rep" : "reps"}`
          : `${formatLoadWithUnit("bw_plus", point.weight_kg)} × ${point.reps}`,
    ),
    empty: BODYWEIGHT_EMPTY,
    unit: reps ? "reps" : "kg",
    step: reps ? 1 : 0.5,
    whole: reps,
    format: formatDecimal,
    points: points.map((point) => ({
      workout_id: point.workout_id,
      started_at: point.started_at,
      y: reps ? point.reps : point.weight_kg,
      set: point.set,
      note: null,
    })),
  };
}

/**
 * The graphs an exercise offers, the one to open first in front; never empty.
 * A bodyweight lift has one for its BW sets and one for its weighted sets,
 * each only when it has a point (#20); every other lift has one.
 */
export function liftPlots(exercise: PlottedExercise, workouts: readonly Workout[]): LiftPlot[] {
  if (exercise.metric_type === "duration") return [holdPlot(exercise, workouts)];
  if (exercise.metric_type === "weight_reps") return [e1rmPlot(exercise, workouts)];
  const bw = bodyweightPlot("bw", workouts, exercise.id);
  const weighted = bodyweightPlot("weighted", workouts, exercise.id);
  const plotted = [bw, weighted].filter((plot) => plot.points.length > 0);
  return plotted.length > 0 ? plotted : [bw];
}
