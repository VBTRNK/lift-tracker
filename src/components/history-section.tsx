import { LineChart } from "@/components/charts";
import { ExercisePicker } from "@/components/exercise-picker";
import { HISTORY_PREVIEW, HistoryList } from "@/components/history-list";
import { LiftProgress } from "@/components/lift-progress";
import { SafeLink } from "@/components/move-guard";
import { NavLink } from "@/components/nav-link";
import { buttonQuiet } from "@/components/styles";
import { niceTicks } from "@/domain/chart";
import { formatDate, formatSet, formatShortDate } from "@/domain/format";
import { instant } from "@/domain/history";
import { groupLoggedExercises, loggedExercises, workoutsWith, type LoggedExercise } from "@/domain/lift-graph";
import { liftPlots, type LiftPlot } from "@/domain/lift-plot";
import { DEFAULT_ROUTINE_LIST, type Routine } from "@/domain/routines";
import type { Workout } from "@/domain/types";
import { historyHref, workoutHref } from "@/lib/history-navigation";

const muted = "text-sm text-neutral-600 dark:text-neutral-400";

/**
 * History on `/history` (#16, ADR-015): every workout, or, after choosing an
 * exercise, its lift graph above that exercise's dated log. The choice is in
 * the URL, so the server draws the graph.
 */
export function HistorySection({
  userId,
  workouts,
  routines = DEFAULT_ROUTINE_LIST,
  exercise,
  workout = null,
  showAll,
}: {
  userId: string;
  workouts: readonly Workout[];
  routines?: readonly Routine[];
  exercise: string | null;
  workout?: string | null;
  showAll: boolean;
}) {
  const exercises = loggedExercises(workouts);
  const selected = exercise ? exercises.find((entry) => entry.id === exercise) : undefined;
  // The picker already says "All workouts" here, and choosing the shown option
  // fires no change event, so these two views need their own way back (#21).
  const canReset = !selected && (showAll || workout !== null);

  return (
    <section id="history" aria-labelledby="history-heading" className="flex scroll-mt-4 flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 id="history-heading" className="text-lg font-semibold">
          Workouts
        </h2>
        {canReset ? (
          <NavLink href={historyHref()} pendingLabel="Loading…" className={`${buttonQuiet} -my-2 -mr-3`}>
            Show recent
          </NavLink>
        ) : null}
      </div>
      {exercises.length > 0 ? (
        <ExercisePicker groups={groupLoggedExercises(exercises, routines)} selectedId={selected?.id ?? ""} />
      ) : null}
      {exercise && !selected ? (
        <p role="status" className="rounded-lg border border-amber-600 p-3">
          That exercise has no finished workouts, so all workouts are shown.
        </p>
      ) : null}
      {selected ? (
        <LiftProgress
          key={selected.id}
          views={liftPlots(selected, workouts).map((plot) => ({
            id: plot.id,
            label: plot.label,
            title: plot.title,
            summary: plot.summary,
            content: <PlotAndLog exercise={selected} workouts={workouts} plot={plot} showAll={showAll} />,
          }))}
        />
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

/** An exercise's graph above its dated log, which bolds the set behind each point (ADR-015). */
function PlotAndLog({
  exercise,
  workouts,
  plot,
  showAll,
}: {
  exercise: LoggedExercise;
  workouts: readonly Workout[];
  plot: LiftPlot;
  showAll: boolean;
}) {
  const { points } = plot;
  const byWorkout = new Map(points.map((point) => [point.workout_id, point]));
  const log = workoutsWith(workouts, exercise.id);
  const shown = showAll ? log : log.slice(0, HISTORY_PREVIEW);
  const values = points.map((point) => point.y);
  const first = points[0];
  const last = points[points.length - 1];

  return (
    <>
      {points.length === 0 ? (
        <p className={muted}>{plot.empty}</p>
      ) : (
        <LineChart
          label={`${plot.title}: ${points.length} ${points.length === 1 ? "workout" : "workouts"} from ${formatShortDate(first.started_at)} to ${formatShortDate(last.started_at)}, best ${plot.format(Math.max(...values))}, latest ${plot.format(last.y)} ${plot.unit}.${plot.summary ? ` ${plot.summary}.` : ""}`}
          xDomain={[instant(first.started_at), instant(last.started_at)]}
          yTicks={niceTicks(Math.min(...values), Math.max(...values), 4, plot.step, plot.whole)}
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
          return (
            <li key={workout.id} className="flex flex-col gap-1 py-2">
              <SafeLink
                href={workoutHref(workout.id)}
                className="flex min-h-[44px] flex-wrap items-center gap-x-3 gap-y-1 rounded-md py-1 underline-offset-4 hover:underline focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 dark:focus-visible:outline-emerald-400"
              >
                <span className="font-medium tabular-nums">{formatDate(workout.started_at)}</span>
                <span className="text-neutral-600 dark:text-neutral-400">{workout.title}</span>
                <span aria-hidden="true" className="ml-auto text-sm text-neutral-600 dark:text-neutral-400">
                  →
                </span>
              </SafeLink>
              <p className="tabular-nums">
                {workout.exercises
                  .filter((entry) => entry.exercise_id === exercise.id)
                  .flatMap((entry) => entry.sets.map((set) => ({ metric: entry.metric_type, set })))
                  .map(({ metric, set }, i) => (
                    <span key={i}>
                      {i > 0 ? ", " : ""}
                      <span className={point?.set === set ? "font-semibold" : undefined}>
                        {set.is_warmup ? "W " : ""}
                        {formatSet(metric, set)}
                      </span>
                    </span>
                  ))}
                {point?.note ? <span className="text-neutral-600 dark:text-neutral-400"> · {point.note}</span> : null}
              </p>
            </li>
          );
        })}
      </ul>
      {!showAll && log.length > HISTORY_PREVIEW ? (
        <SafeLink href={historyHref({ exercise: exercise.id, all: true })} className={`${buttonQuiet} self-start`}>
          Show all {log.length} workouts with {exercise.label}
        </SafeLink>
      ) : null}
    </>
  );
}
