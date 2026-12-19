import Link from "next/link";
import { LineChart } from "@/components/charts";
import { HISTORY_PREVIEW, HistoryList } from "@/components/history-list";
import { buttonSecondary } from "@/components/styles";
import { niceTicks } from "@/domain/chart";
import { loadKey } from "@/domain/decimal";
import { formatDate, formatLoadWithUnit, formatSet, formatShortDate } from "@/domain/format";
import { instant } from "@/domain/history";
import {
  defaultLoadKey,
  liftLoads,
  liftPoints,
  loggedExercises,
  workoutsWith,
  type LoadOption,
  type LoggedExercise,
} from "@/domain/lift-graph";
import type { Workout } from "@/domain/types";

const muted = "text-sm text-neutral-600 dark:text-neutral-400";

function historyHref(params: { exercise?: string; load?: string; all?: boolean }): string {
  const query = new URLSearchParams();
  if (params.exercise) query.set("exercise", params.exercise);
  if (params.load) query.set("load", params.load);
  if (params.all) query.set("history", "all");
  const text = query.toString();
  return `/${text ? `?${text}` : ""}#history`;
}

/**
 * History on Home (§4 "Hierarchy"): every workout, or, after choosing an
 * exercise, its lift graph above that exercise's dated log (ADR-015). The
 * choice is in the URL, so the server draws the graph.
 */
export function HistorySection({
  userId,
  workouts,
  exercise,
  load,
  showAll,
}: {
  userId: string;
  workouts: readonly Workout[];
  exercise: string | null;
  load: string | null;
  showAll: boolean;
}) {
  const exercises = loggedExercises(workouts);
  const selected = exercise ? exercises.find((entry) => entry.id === exercise) : undefined;
  const labelCounts = new Map<string, number>();
  for (const entry of exercises) labelCounts.set(entry.label, (labelCounts.get(entry.label) ?? 0) + 1);

  return (
    <section id="history" aria-labelledby="history-heading" className="flex scroll-mt-4 flex-col gap-3">
      <h2 id="history-heading" className="text-lg font-semibold">
        History
      </h2>
      {exercises.length > 0 ? (
        <form method="get" action="/#history" className="flex items-end gap-2">
          <label className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-sm font-medium">Exercise</span>
            <select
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
        <ExerciseHistory exercise={selected} workouts={workouts} loadParam={load} showAll={showAll} />
      ) : (
        <HistoryList userId={userId} workouts={workouts} showAll={showAll} />
      )}
    </section>
  );
}

function loadLabel(exercise: LoggedExercise, option: Pick<LoadOption, "weight_kg">): string {
  if (option.weight_kg === null) return exercise.metric_type === "bw_plus" ? "BW, load not recorded" : "load not recorded";
  return formatLoadWithUnit(exercise.metric_type, option.weight_kg);
}

function ExerciseHistory({
  exercise,
  workouts,
  loadParam,
  showAll,
}: {
  exercise: LoggedExercise;
  workouts: readonly Workout[];
  loadParam: string | null;
  showAll: boolean;
}) {
  const timed = exercise.metric_type === "duration";
  const loads = liftLoads(workouts, exercise.id);
  const key = loads.some((option) => option.key === loadParam) ? loadParam : defaultLoadKey(workouts, exercise.id);
  const current = loads.find((option) => option.key === key);
  const points = key === null ? [] : liftPoints(workouts, exercise.id, key);
  const log = workoutsWith(workouts, exercise.id);
  const shown = showAll ? log : log.slice(0, HISTORY_PREVIEW);
  const perHand = exercise.unit_label.includes("per hand") && current?.weight_kg != null ? " per hand" : "";
  const title = timed
    ? `Best hold per workout, ${exercise.unit_label}`
    : current
      ? `Best reps per workout at ${loadLabel(exercise, current)}${perHand}`
      : "Best reps per workout";
  const values = points.map((point) => point.best);
  const first = points[0];
  const last = points[points.length - 1];

  return (
    <div className="flex flex-col gap-3">
      {loads.length > 1 && !timed ? (
        <nav aria-label="Load" className="flex flex-col gap-1">
          <p className="text-sm font-medium">Load</p>
          <ul className="flex flex-wrap gap-2">
            {loads.map((option) => (
              <li key={option.key}>
                <Link
                  href={historyHref({ exercise: exercise.id, load: option.key, all: showAll })}
                  scroll={false}
                  aria-current={option.key === key ? "true" : undefined}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-neutral-400 px-3 tabular-nums aria-[current=true]:border-2 aria-[current=true]:border-emerald-700 aria-[current=true]:bg-emerald-50 aria-[current=true]:font-semibold focus-visible:outline-3 focus-visible:outline-emerald-500 dark:border-neutral-600 dark:aria-[current=true]:border-emerald-400 dark:aria-[current=true]:bg-emerald-950"
                >
                  {loadLabel(exercise, option)}
                  <span aria-hidden="true" className="font-normal text-neutral-600 dark:text-neutral-400">
                    · {option.sessions}
                  </span>
                  <span className="sr-only">, {option.sessions === 1 ? "1 workout" : `${option.sessions} workouts`}</span>
                </Link>
              </li>
            ))}
          </ul>
          <p className={muted}>The number after a load is how many workouts used it.</p>
        </nav>
      ) : null}
      <h3 className="font-semibold">{title}</h3>
      {points.length === 0 ? (
        <p className={muted}>
          No working set of {exercise.label} has {timed ? "seconds" : "reps"} logged yet, so there is nothing to plot. Its
          workouts are listed below.
        </p>
      ) : (
        <LineChart
          label={`${title}: ${points.length} ${points.length === 1 ? "workout" : "workouts"} from ${formatShortDate(first.started_at)} to ${formatShortDate(last.started_at)}, best ${Math.max(...values)}, latest ${last.best}.`}
          xDomain={[instant(first.started_at), instant(last.started_at)]}
          yTicks={niceTicks(Math.min(...values), Math.max(...values), 4, 1)}
          formatY={String}
          yUnit={timed ? exercise.unit_label : "reps"}
          xLabels={
            points.length === 1
              ? [{ x: instant(first.started_at), text: formatShortDate(first.started_at) }]
              : [
                  { x: instant(first.started_at), text: formatShortDate(first.started_at) },
                  { x: instant(last.started_at), text: formatShortDate(last.started_at) },
                ]
          }
          dots={points.map((point) => ({ x: instant(point.started_at), y: point.best }))}
          line={points.map((point) => ({ x: instant(point.started_at), y: point.best }))}
          dotRadius={points.length > 60 ? 2 : 3.5}
        />
      )}
      {points.length > 0 && !timed ? (
        <p className={muted}>One dot per workout: its best working set at this load. Sets at this load are bold below.</p>
      ) : null}
      <h3 className="font-semibold">
        {exercise.label} · {log.length} {log.length === 1 ? "workout" : "workouts"}
      </h3>
      <ul className="flex flex-col divide-y divide-neutral-300 dark:divide-neutral-700">
        {shown.map((workout) => (
          <li key={workout.id} className="flex flex-col gap-1 py-2">
            <p className="flex flex-wrap gap-x-3">
              <span className="font-medium tabular-nums">{formatDate(workout.started_at)}</span>
              <span className="text-neutral-600 dark:text-neutral-400">{workout.title}</span>
            </p>
            <p className="tabular-nums">
              {workout.exercises
                .filter((entry) => entry.exercise_id === exercise.id)
                .flatMap((entry) => entry.sets.map((set) => ({ metric: entry.metric_type, set })))
                .map(({ metric, set }, i) => {
                  const atLoad = !timed && !set.is_warmup && loadKey(set.weight_kg) === key;
                  return (
                    <span key={i}>
                      {i > 0 ? ", " : ""}
                      <span className={atLoad ? "font-semibold" : undefined}>
                        {set.is_warmup ? "W " : ""}
                        {formatSet(metric, set)}
                      </span>
                    </span>
                  );
                })}
            </p>
          </li>
        ))}
      </ul>
      {!showAll && log.length > HISTORY_PREVIEW ? (
        <Link href={historyHref({ exercise: exercise.id, load: key ?? undefined, all: true })} className="self-start underline underline-offset-4">
          Show all {log.length} workouts with {exercise.label}
        </Link>
      ) : null}
    </div>
  );
}
