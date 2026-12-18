"use client";

import { Fragment, type ReactNode } from "react";
import { countWidth, doneWidth, fieldsLine, loadWidth, rowGrid, SetRow } from "@/components/logger/set-row";
import { buttonQuiet, buttonSecondary } from "@/components/styles";
import { unshownPrevious, type RowComparison } from "@/domain/comparisons";
import { MAX_REST_SEC, MIN_REST_SEC, REST_STEP_SEC, type DraftAction, type LocalExercise, type Removal } from "@/domain/draft";
import { formatClock, formatSet, formatShortDate } from "@/domain/format";
import type { ExerciseSummary } from "@/domain/summaries";

const restButton =
  "inline-flex min-h-[44px] min-w-[52px] items-center justify-center rounded-md border border-neutral-400 px-2 text-sm font-semibold tabular-nums focus-visible:outline-3 focus-visible:outline-emerald-500 disabled:opacity-50 dark:border-neutral-600";

function targetText(entry: LocalExercise): string | null {
  if (!entry.target) return null;
  const { min, max, unit } = entry.target;
  const range = min === max ? `${min}` : `${min}–${max}`;
  const unitText =
    unit === "seconds" ? (entry.metric_type === "duration" && entry.timing === "per_side" ? "s per side" : "s") : "reps";
  return `${entry.sets.length} × ${range} ${unitText}`;
}

/** Undo for the last removal, in the place it was removed from. */
export function UndoRow({ text, dispatch }: { text: string; dispatch: (action: DraftAction) => void }) {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-x-2 rounded-lg border border-dashed border-neutral-400 px-2 py-0.5 dark:border-neutral-600"
    >
      <span className="text-sm">{text}</span>
      <span className="flex gap-1">
        <button type="button" className={`${buttonQuiet} font-semibold underline underline-offset-4`} onClick={() => dispatch({ type: "undo" })}>
          Undo
        </button>
        <button
          type="button"
          aria-label="Dismiss undo"
          className="min-h-[44px] min-w-[44px] rounded-md text-xl focus-visible:outline-3 focus-visible:outline-emerald-500"
          onClick={() => dispatch({ type: "dismiss_undo" })}
        >
          ×
        </button>
      </span>
    </div>
  );
}

function ColumnLabels({ entry }: { entry: LocalExercise }) {
  const timed = entry.metric_type === "duration";
  const label = "text-xs font-medium uppercase tracking-wide text-neutral-600 dark:text-neutral-400";
  return (
    <div aria-hidden="true" className={`${rowGrid} px-1`}>
      <span className={`${label} min-w-[44px] text-center`}>Set</span>
      <span className={label}>Previous</span>
      <div className={fieldsLine}>
        {timed ? <span className="hidden @min-[19rem]:block" /> : <span className={`${label} ${loadWidth} text-right`}>kg</span>}
        <span className={`${label} ${countWidth} text-right`}>{timed ? "Sec" : "Reps"}</span>
        <span className={`${label} ${doneWidth} text-center`}>Done</span>
      </div>
    </div>
  );
}

export function ExerciseCard({
  entry,
  rows,
  summary,
  undo,
  openSet,
  locked,
  dispatch,
  onRest,
  onToggleActions,
}: {
  entry: LocalExercise;
  rows: (RowComparison | null)[];
  summary: ExerciseSummary | undefined;
  undo: Removal | null;
  openSet: string | null;
  locked: boolean;
  dispatch: (action: DraftAction) => void;
  onRest: (seconds: number) => void;
  onToggleActions: (setKey: string) => void;
}) {
  const previous = summary?.previous ?? null;
  const headingId = `${entry.key}-heading`;
  const target = targetText(entry);
  const extra = unshownPrevious(rows, previous);
  const removedHere = undo?.kind === "set" && undo.exercise_key === entry.key ? undo : null;
  const undoRow: ReactNode = removedHere ? (
    <li>
      <UndoRow text={`${removedHere.set.is_warmup ? "Warm-up set" : "Set"} removed`} dispatch={dispatch} />
    </li>
  ) : null;

  return (
    <section
      aria-labelledby={headingId}
      className="@container flex flex-col gap-1.5 rounded-xl border border-neutral-300 px-1.5 py-2 dark:border-neutral-700"
    >
      <header className="flex flex-col gap-1 px-1">
        <h2 id={headingId} className="text-lg leading-tight font-semibold">
          {entry.label}
        </h2>
        <p className="text-sm text-neutral-700 dark:text-neutral-300">
          {[target, entry.unit_label].filter(Boolean).join(" · ")}
        </p>
        <p className="text-sm text-neutral-700 tabular-nums dark:text-neutral-300">
          {previous ? `Previous · ${formatShortDate(previous.started_at)}` : "No previous sets"}
        </p>
        <div role="group" aria-label={`Rest for ${entry.label}`} className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p className="text-sm">
            Rest <span className="font-semibold tabular-nums">{formatClock(entry.rest_sec)}</span> after each ticked set
          </p>
          <span className="flex gap-1">
            <button
              type="button"
              className={restButton}
              aria-label={`Rest for ${entry.label}: ${REST_STEP_SEC} seconds less`}
              disabled={locked || entry.rest_sec <= MIN_REST_SEC}
              onClick={() => onRest(entry.rest_sec - REST_STEP_SEC)}
            >
              −{REST_STEP_SEC} s
            </button>
            <button
              type="button"
              className={restButton}
              aria-label={`Rest for ${entry.label}: ${REST_STEP_SEC} seconds more`}
              disabled={locked || entry.rest_sec >= MAX_REST_SEC}
              onClick={() => onRest(entry.rest_sec + REST_STEP_SEC)}
            >
              +{REST_STEP_SEC} s
            </button>
          </span>
        </div>
      </header>
      {entry.sets.length === 0 ? (
        <>
          {removedHere ? <UndoRow text="Set removed" dispatch={dispatch} /> : null}
          <p className="px-1 text-sm text-neutral-600 dark:text-neutral-400">No sets. Add one, or remove the exercise.</p>
        </>
      ) : (
        <>
          <ColumnLabels entry={entry} />
          <ol className="flex flex-col gap-0.5">
            {entry.sets.map((set, i) => (
              <Fragment key={set.key}>
                {removedHere && removedHere.index === i ? undoRow : null}
                <SetRow
                  entry={entry}
                  set={set}
                  row={rows[i] ?? null}
                  open={openSet === set.key}
                  locked={locked}
                  dispatch={dispatch}
                  onToggleActions={() => onToggleActions(set.key)}
                />
              </Fragment>
            ))}
            {removedHere && removedHere.index >= entry.sets.length ? undoRow : null}
          </ol>
        </>
      )}
      {extra.length > 0 ? (
        <p className="px-1 text-sm text-neutral-700 tabular-nums dark:text-neutral-300">
          Also last time: {extra.map(({ position, set }) => `set ${position}: ${formatSet(entry.metric_type, set)}`).join(" · ")}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2 px-1">
        <button
          type="button"
          className={buttonSecondary}
          onClick={() => dispatch({ type: "add_set", exercise: entry.key })}
          disabled={locked}
        >
          + Add set
        </button>
        <button
          type="button"
          className={buttonQuiet}
          onClick={() => dispatch({ type: "remove_exercise", exercise: entry.key })}
          disabled={locked}
        >
          Remove exercise
        </button>
      </div>
    </section>
  );
}
