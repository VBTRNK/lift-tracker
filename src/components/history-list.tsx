import { Fragment } from "react";
import { DeleteWorkout } from "@/components/delete-workout";
import { Icon } from "@/components/icon";
import { SafeLink } from "@/components/move-guard";
import { NavLink } from "@/components/nav-link";
import { RepeatWorkout } from "@/components/repeat-workout";
import { buttonQuiet, heading, noticeRule } from "@/components/styles";
import { localDate } from "@/domain/attendance";
import { exerciseLabel } from "@/domain/catalogue";
import {
  formatDate,
  formatDuration,
  formatMonthHeading,
  formatMonthIn,
  formatSet,
  formatWeekday,
} from "@/domain/format";
import { formatChange, formatLater, recaps, setsText, type Recap } from "@/domain/recap";
import type { ExerciseEntry, LoggedSet, Workout } from "@/domain/types";
import {
  editHref,
  HISTORY_PREVIEW,
  historyHref,
  selectVisibleWorkouts,
} from "@/lib/history-navigation";

export { HISTORY_PREVIEW };

/** One exercise's sets with a black PR chip directly after each new PR (2f, T5). */
function SetsLine({ entry, prs }: { entry: ExerciseEntry; prs: ReadonlySet<LoggedSet> }) {
  return (
    <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-meta text-muted">
      {entry.sets.map((set, i) => {
        const isPr = prs.has(set);
        const text = `${set.is_warmup ? "W " : ""}${formatSet(entry.metric_type, set)}`;
        const comma = i < entry.sets.length - 1 && !isPr ? "," : "";
        return (
          <Fragment key={i}>
            <span>
              {text}
              {comma}
            </span>
            {isPr ? (
              <span className="bg-ink px-1.5 py-1 text-small leading-none font-bold text-paper">PR</span>
            ) : null}
          </Fragment>
        );
      })}
    </p>
  );
}

function WorkoutRow({
  userId,
  workout,
  today,
  recap,
  expanded,
  showMonth,
}: {
  userId: string;
  workout: Workout;
  today: string;
  recap: Recap;
  expanded: boolean;
  /** True under "Later", where the heading does not name a month (M5). */
  showMonth: boolean;
}) {
  const day = localDate(workout.started_at);
  const fullDate = formatDate(workout.started_at);
  const duration = formatDuration(workout.started_at, workout.ended_at, workout.source);

  return (
    <li className="[&:has(>details[open])+li>details]:border-t-0">
      <details
        id={`workout-${workout.id}`}
        open={expanded}
        className="group scroll-mt-4 border-t border-line open:border-t-3 open:border-b-3 open:border-ink"
      >
        <summary className="grid min-h-[46px] cursor-pointer list-none grid-cols-[80px_minmax(0,1fr)_64px_62px_24px] items-center py-2 text-left [&::-webkit-details-marker]:hidden">
          <span className="pr-2 font-bold tabular-nums">
            <span className="block">{formatWeekday(day)}</span>
            {showMonth ? (
              <span className="block text-meta font-normal text-muted">{formatMonthIn(day, today)}</span>
            ) : null}
          </span>
          <span className="min-w-0 pr-2 group-open:font-bold wrap-anywhere">{workout.title}</span>
          <span className="text-right text-meta whitespace-nowrap tabular-nums">{duration ?? ""}</span>
          <span className="pl-2 text-right text-meta whitespace-nowrap text-muted tabular-nums">
            {setsText(recap.working_sets)}
          </span>
          <span className="flex justify-end text-muted">
            <Icon name="open" className="size-5 group-open:rotate-180" strokeWidth={2.4} />
          </span>
        </summary>
        <div className="flex flex-col pb-1">
          <ul className="flex flex-col pb-1">
            {workout.exercises.map((entry, i) => {
              const change = recap.changes.get(entry);
              const later = recap.later.get(entry);
              return (
                <li key={i} className="grid grid-cols-[80px_minmax(0,1fr)] py-1.5">
                  <span className="pr-2 text-meta font-semibold tabular-nums">
                    {change ? formatChange(change) : ""}
                  </span>
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-baseline justify-between gap-x-2">
                      <span className="wrap-anywhere">{exerciseLabel(entry.exercise_id, entry.label)}</span>
                      {later ? (
                        <span className="text-meta text-muted">{formatLater(later)}</span>
                      ) : null}
                    </p>
                    <SetsLine entry={entry} prs={recap.prs} />
                  </div>
                </li>
              );
            })}
          </ul>
          {workout.note ? (
            <p className="my-1.5 pl-20 whitespace-pre-wrap wrap-anywhere">{workout.note}</p>
          ) : null}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1 pb-2 pl-20">
            {workout.source === "custom" ? <RepeatWorkout userId={userId} workout={workout} /> : null}
            {workout.source === "strong_import" ? null : (
              <NavLink
                href={editHref(workout.id)}
                className="inline-flex min-h-[44px] items-center gap-2 font-semibold"
                pendingLabel="Opening workout…"
                icon={<Icon name="pen" className="size-[22px]" />}
              >
                Edit
              </NavLink>
            )}
            <DeleteWorkout id={workout.id} title={workout.title} date={fullDate} />
          </div>
        </div>
      </details>
    </li>
  );
}

/**
 * Finished workouts on `/history` (#85, 2e–2f, M3–M5): whole months newest
 * first with month counts, later-dated workouts on top under "Later", rows
 * opening in place with their recap (#44, #77), Repeat, Edit and Delete.
 */
export function HistoryList({
  userId,
  workouts,
  today,
  showAll,
  expandedWorkoutId = null,
}: {
  userId: string;
  workouts: readonly Workout[];
  today: string;
  showAll: boolean;
  expandedWorkoutId?: string | null;
}) {
  const { later, months, shown, total, hasMore, missingTarget, expandedId } = selectVisibleWorkouts(
    workouts,
    today,
    showAll,
    expandedWorkoutId,
  );
  const recapOf = recaps(workouts);
  const canReset = showAll || expandedWorkoutId !== null;

  return (
    <div className="flex flex-col">
      {canReset ? (
        <div className="mb-2 flex justify-end">
          <NavLink href={historyHref()} pendingLabel="Loading…" className={`${buttonQuiet} -my-2`}>
            Show recent
          </NavLink>
        </div>
      ) : null}
      {missingTarget ? (
        <p role="status" className={`mb-3 ${noticeRule}`}>
          That workout wasn&apos;t found, so recent workouts are shown.
        </p>
      ) : null}
      {shown.length === 0 ? (
        <p className="border-t-3 border-ink pt-4 text-muted">
          No finished workouts yet. A workout appears here once you finish it.
        </p>
      ) : (
        <div className="flex flex-col [&:has(>section:last-child>ul>li:last-child>details[open])+div]:border-t-0">
          {later.length > 0 ? (
            <section
              aria-labelledby="later-heading"
              className="flex flex-col border-t-3 border-ink [&:has(>ul>li:last-child>details[open])+section]:border-t-0"
            >
              <div className="flex min-h-[46px] items-center justify-between gap-3">
                <h2 id="later-heading" className={heading}>
                  Later
                </h2>
              </div>
              <ul className="flex flex-col">
                {later.map((workout) => (
                  <WorkoutRow
                    key={workout.id}
                    userId={userId}
                    workout={workout}
                    today={today}
                    recap={recapOf.get(workout.id)!}
                    expanded={workout.id === expandedId}
                    showMonth
                  />
                ))}
              </ul>
            </section>
          ) : null}

          {months.map((group) => (
            <section
              key={group.month}
              aria-labelledby={`month-${group.month}`}
              className="flex flex-col border-t-3 border-ink [&:has(>ul>li:last-child>details[open])+section]:border-t-0"
            >
              <div className="flex min-h-[46px] items-center justify-between gap-3">
                <h2 id={`month-${group.month}`} className={heading}>
                  {formatMonthHeading(group.month, today)}
                </h2>
                <span className={`${heading} tabular-nums`}>{group.count}</span>
              </div>
              <ul className="flex flex-col">
                {group.workouts.map((workout) => (
                  <WorkoutRow
                    key={workout.id}
                    userId={userId}
                    workout={workout}
                    today={today}
                    recap={recapOf.get(workout.id)!}
                    expanded={workout.id === expandedId}
                    showMonth={false}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      {hasMore ? (
        <div className="border-t border-line pt-1">
          <SafeLink href={historyHref({ all: true })} className={`${buttonQuiet} self-start`}>
            Show all {total} workouts
          </SafeLink>
        </div>
      ) : null}
    </div>
  );
}
