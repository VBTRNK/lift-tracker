import Link from "next/link";
import { DeleteWorkout } from "@/components/delete-workout";
import { RepeatWorkout } from "@/components/repeat-workout";
import { formatDate, formatSet } from "@/domain/format";
import type { Workout } from "@/domain/types";

/** How many finished workouts Home lists before "Show all". */
export const HISTORY_PREVIEW = 20;

function setCount(workout: Workout): number {
  return workout.exercises.reduce((sum, entry) => sum + entry.sets.length, 0);
}

/** A basic dated history, newest first, each workout expandable (§4). */
export function HistoryList({
  userId,
  workouts,
  showAll,
}: {
  userId: string;
  workouts: readonly Workout[];
  showAll: boolean;
}) {
  const newestFirst = [...workouts].reverse();
  const shown = showAll ? newestFirst : newestFirst.slice(0, HISTORY_PREVIEW);
  return (
    <section aria-labelledby="history-heading" className="flex flex-col gap-3">
      <h2 id="history-heading" className="text-lg font-semibold">
        History
      </h2>
      {shown.length === 0 ? (
        <p className="text-neutral-600 dark:text-neutral-400">
          No finished workouts yet. A workout appears here once you finish it.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {shown.map((workout) => {
            const date = formatDate(workout.started_at);
            const count = setCount(workout);
            return (
              <li key={workout.id}>
                <details className="group rounded-lg border border-neutral-300 dark:border-neutral-700">
                  <summary className="flex min-h-[48px] cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 focus-visible:outline-3 focus-visible:outline-emerald-500 [&::-webkit-details-marker]:hidden">
                    <span className="font-medium tabular-nums">{date}</span>
                    <span>{workout.title}</span>
                    <span className="ml-auto text-sm text-neutral-600 tabular-nums dark:text-neutral-400">
                      {count} {count === 1 ? "set" : "sets"}
                    </span>
                    <span aria-hidden="true" className="text-neutral-600 transition-transform group-open:rotate-180 dark:text-neutral-400">
                      ▾
                    </span>
                  </summary>
                  <div className="flex flex-col gap-3 border-t border-neutral-300 px-3 py-3 dark:border-neutral-700">
                    <ul className="flex flex-col gap-2">
                      {workout.exercises.map((entry, i) => (
                        <li key={i}>
                          <p className="font-medium">{entry.label}</p>
                          <p className="text-neutral-700 tabular-nums dark:text-neutral-300">
                            {entry.sets
                              .map((set) => `${set.is_warmup ? "W " : ""}${formatSet(entry.metric_type, set)}`)
                              .join(", ")}
                          </p>
                        </li>
                      ))}
                    </ul>
                    {workout.note ? <p className="whitespace-pre-wrap">{workout.note}</p> : null}
                    {workout.source === "custom" ? <RepeatWorkout userId={userId} workout={workout} /> : null}
                    <DeleteWorkout id={workout.id} title={workout.title} date={date} />
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      )}
      {!showAll && newestFirst.length > HISTORY_PREVIEW ? (
        <Link href="/?history=all" className="self-start underline underline-offset-4">
          Show all {newestFirst.length} workouts
        </Link>
      ) : null}
    </section>
  );
}
