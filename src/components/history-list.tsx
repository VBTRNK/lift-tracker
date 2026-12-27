import { Fragment, type ReactNode } from "react";
import { DeleteWorkout } from "@/components/delete-workout";
import { Icon } from "@/components/icon";
import { SafeLink } from "@/components/move-guard";
import { NavLink } from "@/components/nav-link";
import { RepeatWorkout } from "@/components/repeat-workout";
import { buttonQuiet, buttonSecondary, noticeRule } from "@/components/styles";
import { exerciseLabel } from "@/domain/catalogue";
import { formatDate, formatDuration, formatSet } from "@/domain/format";
import { formatChange, formatLater, recaps, setsText } from "@/domain/recap";
import type { ExerciseEntry, LoggedSet, Workout } from "@/domain/types";
import {
  editHref,
  HISTORY_PREVIEW,
  historyHref,
  selectVisibleWorkouts,
} from "@/lib/history-navigation";

export { HISTORY_PREVIEW };

/** An exercise's sets as one line, with a star after each new PR. Split only there: a long history has many lines. */
function setsLine(entry: ExerciseEntry, prs: ReadonlySet<LoggedSet>): ReactNode[] {
  const parts: ReactNode[] = [];
  let text = "";
  entry.sets.forEach((set, i) => {
    text += `${i > 0 ? ", " : ""}${set.is_warmup ? "W " : ""}${formatSet(entry.metric_type, set)}`;
    if (!prs.has(set)) return;
    parts.push(
      <Fragment key={i}>
        {`${text}\u00a0`}
        <span aria-hidden="true">★</span>
        <span className="sr-only">PR</span>
      </Fragment>,
    );
    text = "";
  });
  return [...parts, text];
}

/** The dated history, newest first, each workout expandable (§4, #16, F14) and with its recap (#44). */
export function HistoryList({
  userId,
  workouts,
  showAll,
  expandedWorkoutId = null,
}: {
  userId: string;
  workouts: readonly Workout[];
  showAll: boolean;
  expandedWorkoutId?: string | null;
}) {
  const { shown, total, hasMore, missingTarget, expandedId } = selectVisibleWorkouts(
    workouts,
    showAll,
    expandedWorkoutId,
  );
  const recapOf = recaps(workouts);
  return (
    <div className="flex flex-col gap-3">
      {missingTarget ? (
        <p role="status" className={noticeRule}>
          That workout wasn&apos;t found, so recent workouts are shown.
        </p>
      ) : null}
      {shown.length === 0 ? (
        <p className="text-muted">
          No finished workouts yet. A workout appears here once you finish it.
        </p>
      ) : (
        <ul className="flex flex-col border-b border-line">
          {shown.map((workout) => {
            const date = formatDate(workout.started_at);
            const recap = recapOf.get(workout.id)!;
            const duration = formatDuration(workout.started_at, workout.ended_at, workout.source);
            return (
              <li key={workout.id}>
                <details
                  id={`workout-${workout.id}`}
                  open={workout.id === expandedId}
                  className="group scroll-mt-4 border-t border-line"
                >
                  <summary className="flex min-h-[48px] cursor-pointer list-none items-center gap-2 py-2 [&::-webkit-details-marker]:hidden">
                    <span className="flex min-w-0 grow flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-medium">{date}</span>
                      <span>{workout.title}</span>
                      <span className="ml-auto text-meta text-muted tabular-nums">
                        {duration ? `${duration} · ` : ""}
                        {setsText(recap.working_sets)}
                      </span>
                    </span>
                    <Icon name="open" className="size-5 text-muted group-open:rotate-180" />
                  </summary>
                  <div className="flex flex-col gap-3 pt-1 pb-4">
                    <ul className="flex flex-col gap-2">
                      {workout.exercises.map((entry, i) => {
                        const change = recap.changes.get(entry);
                        const later = recap.later.get(entry);
                        return (
                          <li key={i}>
                            <p className="flex flex-wrap items-baseline justify-between gap-x-3">
                              <span className="font-medium">{exerciseLabel(entry.exercise_id, entry.label)}</span>
                              {change ? (
                                <span className="text-meta text-muted tabular-nums">
                                  {formatChange(change)}
                                  {later ? ` · ${formatLater(later)}` : ""}
                                </span>
                              ) : null}
                            </p>
                            <p className="text-muted tabular-nums">
                              {setsLine(entry, recap.prs)}
                            </p>
                          </li>
                        );
                      })}
                    </ul>
                    {workout.note ? <p className="whitespace-pre-wrap">{workout.note}</p> : null}
                    {workout.source === "strong_import" ? null : (
                      <NavLink
                        href={editHref(workout.id)}
                        className={`${buttonSecondary} self-start`}
                        pendingLabel="Opening workout…"
                      >
                        Edit
                      </NavLink>
                    )}
                    {workout.source === "custom" ? <RepeatWorkout userId={userId} workout={workout} /> : null}
                    <DeleteWorkout id={workout.id} title={workout.title} date={date} />
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      )}
      {hasMore ? (
        <SafeLink href={historyHref({ all: true })} className={`${buttonQuiet} self-start`}>
          Show all {total} workouts
        </SafeLink>
      ) : null}
    </div>
  );
}
