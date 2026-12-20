import Link from "next/link";
import { LineChart } from "@/components/charts";
import { HISTORY_PREVIEW, HistoryList } from "@/components/history-list";
import { buttonQuiet, buttonSecondary } from "@/components/styles";
import { niceTicks } from "@/domain/chart";
import { formatDate, formatDecimal, formatLoadWithUnit, formatSet, formatShortDate } from "@/domain/format";
import { instant } from "@/domain/history";
import { e1rmPoints, liftPoints, loggedExercises, workoutsWith, type E1rmPoint, type LoggedExercise } from "@/domain/lift-graph";
import type { BodyMetric, LoggedSet, Workout } from "@/domain/types";
import { bodyWeightOn } from "@/domain/weight";
import { e1rmEmptyMessage, historyHref, workoutHref } from "@/lib/history-navigation";

const muted = "text-sm text-neutral-600 dark:text-neutral-400";

/**
 * History on `/history` (#16, ADR-015): every workout, or, after choosing an
 * exercise, its lift graph above that exercise's dated log. The choice is in
 * the URL, so the server draws the graph.
 */
export function HistorySection({
  userId,
  workouts,
  exercise,
  workout = null,
  metrics,
  showAll,
}: {
  userId: string;
  workouts: readonly Workout[];
  exercise: string | null;
  workout?: string | null;
  /** Weigh-ins, for the body weight in a bodyweight lift's estimate; null when the metrics read failed. */
  metrics: readonly BodyMetric[] | null;
  showAll: boolean;
}) {
  const exercises = loggedExercises(workouts);
  const selected = exercise ? exercises.find((entry) => entry.id === exercise) : undefined;
  const labelCounts = new Map<string, number>();
  for (const entry of exercises) labelCounts.set(entry.label, (labelCounts.get(entry.label) ?? 0) + 1);

  return (
    <section id="history" aria-labelledby="history-heading" className="flex scroll-mt-4 flex-col gap-3">
      <h2 id="history-heading" className="text-lg font-semibold">
        Workouts
      </h2>
      {exercises.length > 0 ? (
        <form method="get" action="/history#history" className="flex items-end gap-2">
          <label className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-sm font-medium">Exercise</span>
            <select
              key={selected?.id ?? ""}
              name="exercise"
              defaultValue={selected?.id ?? ""}
              className="min-h-[44px] w-full rounded-md border border-neutral-400 bg-white px-2 focus-visible:outline-3 focus-visible:outline-emerald-500 dark:border-neutral-600 dark:bg-neutral-900"
            >
              <option value="">All workouts</option>
              {exercises.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                  {(labelCounts.get(entry.label) ?? 0) > 1 ? ` (${entry.unit_label})` : ""}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className={buttonSecondary}>
            Show
          </button>
        </form>
      ) : null}
      {exercise && !selected ? (
        <p role="status" className="rounded-lg border border-amber-600 p-3">
          That exercise has no finished workouts, so all workouts are shown.
        </p>
      ) : null}
      {selected ? (
        <ExerciseHistory exercise={selected} workouts={workouts} metrics={metrics} showAll={showAll} />
      ) : (
        <HistoryList
          userId={userId}
          workouts={workouts}
          showAll={showAll}
          expandedWorkoutId={exercise ? null : workout}
        />
      )}
    </section>
  );
}

/** "28,1 kg": an estimate to one decimal. */
function kg(value: number): string {
  return `${formatDecimal(Math.round(value * 10) / 10)} kg`;
}

/** "28,1 kg (22,5 kg × 7)": an estimate and the set behind it. */
function pointText(exercise: LoggedExercise, point: E1rmPoint): string {
  return `${kg(point.e1rm)} (${formatLoadWithUnit(exercise.metric_type, point.weight_kg)} × ${point.reps})`;
}

interface Plot {
  title: string;
  summary: string | null;
  empty: string;
  unit: string;
  step: number;
  format: (value: number) => string;
  points: { workout_id: string; started_at: string; y: number }[];
}

/**
 * The lift graph (ADR-015, #15): estimated 1RM per workout for loaded lifts,
 * best seconds per workout for holds.
 */
function plotFor(
  exercise: LoggedExercise,
  workouts: readonly Workout[],
  metrics: readonly BodyMetric[] | null,
  e1rm: E1rmPoint[],
): Plot {
  if (exercise.metric_type === "duration") {
    const points = liftPoints(workouts, exercise.id, "none");
    return {
      title: `Best hold per workout, ${exercise.unit_label}`,
      summary: null,
      empty: `No hold of ${exercise.label} has seconds logged yet.`,
      unit: exercise.unit_label,
      step: 1,
      format: String,
      points: points.map((point) => ({ workout_id: point.workout_id, started_at: point.started_at, y: point.best })),
    };
  }
  const perHand = exercise.unit_label.includes("per hand") ? ", per hand" : "";
  const bodyweight = exercise.metric_type === "bw_plus";
  const best = e1rm.reduce<E1rmPoint | null>((top, point) => (top === null || point.e1rm > top.e1rm ? point : top), null);
  const latest = e1rm[e1rm.length - 1];
  return {
    title: `Estimated 1RM${perHand}`,
    summary: best
      ? `Latest ${pointText(exercise, latest)} · Best ${pointText(exercise, best)}${bodyweight ? " · body weight included" : ""}`
      : null,
    empty: e1rmEmptyMessage(exercise, metrics),
    unit: "kg",
    step: 0.5,
    format: formatDecimal,
    points: e1rm.map((point) => ({ workout_id: point.workout_id, started_at: point.started_at, y: point.e1rm })),
  };
}

/** The set behind a workout's point: the first working set with its load and reps. */
function behind(point: E1rmPoint | undefined, set: LoggedSet): boolean {
  return point !== undefined && !set.is_warmup && set.weight_kg === point.weight_kg && set.reps === point.reps;
}

function ExerciseHistory({
  exercise,
  workouts,
  metrics,
  showAll,
}: {
  exercise: LoggedExercise;
  workouts: readonly Workout[];
  metrics: readonly BodyMetric[] | null;
  showAll: boolean;
}) {
  const e1rm = e1rmPoints(
    workouts,
    exercise.id,
    exercise.metric_type,
    metrics === null ? () => null : bodyWeightOn(metrics),
  );
  const byWorkout = new Map(e1rm.map((point) => [point.workout_id, point]));
  const plot = plotFor(exercise, workouts, metrics, e1rm);
  const { points } = plot;
  const log = workoutsWith(workouts, exercise.id);
  const shown = showAll ? log : log.slice(0, HISTORY_PREVIEW);
  const values = points.map((point) => point.y);
  const first = points[0];
  const last = points[points.length - 1];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h3 className="font-semibold">{plot.title}</h3>
        {plot.summary ? <p className="text-sm text-neutral-700 tabular-nums dark:text-neutral-300">{plot.summary}</p> : null}
      </div>
      {points.length === 0 ? (
        <p className={muted}>{plot.empty}</p>
      ) : (
        <LineChart
          label={`${plot.title}: ${points.length} ${points.length === 1 ? "workout" : "workouts"} from ${formatShortDate(first.started_at)} to ${formatShortDate(last.started_at)}, best ${plot.format(Math.max(...values))}, latest ${plot.format(last.y)} ${plot.unit}.${plot.summary ? ` ${plot.summary}.` : ""}`}
          xDomain={[instant(first.started_at), instant(last.started_at)]}
          yTicks={niceTicks(Math.min(...values), Math.max(...values), 4, plot.step)}
          formatY={plot.format}
          yUnit={plot.unit}
          xLabels={
            points.length === 1
              ? [{ x: instant(first.started_at), text: formatShortDate(first.started_at) }]
              : [
                  { x: instant(first.started_at), text: formatShortDate(first.started_at) },
                  { x: instant(last.started_at), text: formatShortDate(last.started_at) },
                ]
          }
          dots={points.map((point) => ({ x: instant(point.started_at), y: point.y }))}
          line={points.map((point) => ({ x: instant(point.started_at), y: point.y }))}
          dotRadius={points.length > 60 ? 2 : 3.5}
        />
      )}
      <h3 className="font-semibold">
        {exercise.label} · {log.length} {log.length === 1 ? "workout" : "workouts"}
      </h3>
      <ul className="flex flex-col divide-y divide-neutral-300 dark:divide-neutral-700">
        {shown.map((workout) => {
          const point = byWorkout.get(workout.id);
          let marked = false;
          return (
            <li key={workout.id} className="flex flex-col gap-1 py-2">
              <Link
                href={workoutHref(workout.id)}
                className="flex min-h-[44px] flex-wrap items-center gap-x-3 gap-y-1 rounded-md py-1 underline-offset-4 hover:underline focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 dark:focus-visible:outline-emerald-400"
              >
                <span className="font-medium tabular-nums">{formatDate(workout.started_at)}</span>
                <span className="text-neutral-600 dark:text-neutral-400">{workout.title}</span>
                <span aria-hidden="true" className="ml-auto text-sm text-neutral-600 dark:text-neutral-400">
                  →
                </span>
              </Link>
              <p className="tabular-nums">
                {workout.exercises
                  .filter((entry) => entry.exercise_id === exercise.id)
                  .flatMap((entry) => entry.sets.map((set) => ({ metric: entry.metric_type, set })))
                  .map(({ metric, set }, i) => {
                    const bold = !marked && behind(point, set);
                    if (bold) marked = true;
                    return (
                      <span key={i}>
                        {i > 0 ? ", " : ""}
                        <span className={bold ? "font-semibold" : undefined}>
                          {set.is_warmup ? "W " : ""}
                          {formatSet(metric, set)}
                        </span>
                      </span>
                    );
                  })}
                {point ? <span className="text-neutral-600 dark:text-neutral-400"> · e1RM {kg(point.e1rm)}</span> : null}
              </p>
            </li>
          );
        })}
      </ul>
      {!showAll && log.length > HISTORY_PREVIEW ? (
        <Link href={historyHref({ exercise: exercise.id, all: true })} className={`${buttonQuiet} self-start`}>
          Show all {log.length} workouts with {exercise.label}
        </Link>
      ) : null}
    </div>
  );
}
