"use client";

import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { countWidth, doneWidth, fieldsLine, loadWidth, rowGrid, SetRow } from "@/components/logger/set-row";
import { ExercisePicker } from "@/components/logger/exercise-picker";
import { ExerciseIcon } from "@/components/exercise-icon";
import { buttonQuiet } from "@/components/styles";
import { unshownPrevious, type RowComparison } from "@/domain/comparisons";
import { exerciseIcon } from "@/domain/exercise-icons";
import {
  isExerciseComplete,
  isReplaceable,
  MAX_REST_SEC,
  MIN_REST_SEC,
  REST_STEP_SEC,
  type DraftAction,
  type LocalExercise,
  type LocalSet,
  type Removal,
} from "@/domain/draft";
import { formatClock, formatLoadWithUnit, formatSet, formatShortDate, formatTarget } from "@/domain/format";
import { LOGGABLE_CATALOGUE, type ExerciseDefinition } from "@/domain/exercises";
import type { ExerciseSummary } from "@/domain/summaries";

const restButton =
  "inline-flex min-h-[44px] min-w-[52px] items-center justify-center rounded-md border border-neutral-400 px-2 text-sm font-semibold tabular-nums focus-visible:outline-3 focus-visible:outline-emerald-700 disabled:opacity-50 dark:border-neutral-600 dark:focus-visible:outline-emerald-400";

// Square − and + beside each other, and the trash can opposite them.
const stepButton =
  "inline-flex size-11 items-center justify-center rounded-lg border border-neutral-400 text-2xl font-semibold hover:bg-neutral-100 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-50 dark:border-neutral-600 dark:hover:bg-neutral-800 dark:focus-visible:outline-emerald-400";
export const trashButton =
  "inline-flex size-11 items-center justify-center rounded-lg text-red-700 hover:bg-red-50 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-red-500 disabled:opacity-50 dark:text-red-400 dark:hover:bg-red-950";

/**
 * The best at the load being lifted: the first working row whose load has
 * a record. Records are kept per load (ADR-013), so this is the number to beat.
 */
function prText(entry: LocalExercise, rows: readonly (RowComparison | null)[]): string | null {
  const row = rows.find((r) => r !== null && r.exercise_best !== null);
  if (!row || row.exercise_best === null) return null;
  if (entry.metric_type === "duration") return `PR: ${row.exercise_best} s`;
  if (row.load_kg === null) return null;
  return `PR: ${formatLoadWithUnit(entry.metric_type, row.load_kg)} × ${row.exercise_best}`;
}

export function TrashIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className="size-6"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 7h16" />
      <path d="M9 7V4h6v3" />
      <path d="M6 7l1 13h10l1-13" />
      <path d="M10 11v6M14 11v6" />
    </svg>
  );
}

/**
 * One place up or down. The pressed button stays under the finger and keeps
 * the focus; at an end, where it switches off, the other one gets it.
 */
function MoveButtons({
  label,
  first,
  last,
  locked,
  onMove,
}: {
  label: string;
  first: boolean;
  last: boolean;
  locked: boolean;
  onMove: (by: -1 | 1) => void;
}) {
  const up = useRef<HTMLButtonElement>(null);
  const down = useRef<HTMLButtonElement>(null);
  const pressed = useRef<{ button: HTMLButtonElement; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!pressed.current) return;
    const { button, top } = pressed.current;
    pressed.current = null;
    window.scrollBy({ top: button.getBoundingClientRect().top - top, behavior: "instant" });
    const target = !button.disabled ? button : button === up.current ? down.current : up.current;
    target?.focus({ preventScroll: true });
  });

  function move(button: HTMLButtonElement, by: -1 | 1) {
    pressed.current = { button, top: button.getBoundingClientRect().top };
    onMove(by);
  }

  return (
    <>
      <button
        ref={up}
        type="button"
        className={stepButton}
        aria-label={`Move ${label} up`}
        onClick={(event) => move(event.currentTarget, -1)}
        disabled={locked || first}
      >
        ↑
      </button>
      <button
        ref={down}
        type="button"
        className={stepButton}
        aria-label={`Move ${label} down`}
        onClick={(event) => move(event.currentTarget, 1)}
        disabled={locked || last}
      >
        ↓
      </button>
    </>
  );
}

/** Undo for the last removal or Replace, in the place it was done. */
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
          className="min-h-[44px] min-w-[44px] rounded-md text-xl focus-visible:outline-3 focus-visible:outline-emerald-700 dark:focus-visible:outline-emerald-400"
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
  cue,
  rows,
  summary,
  undo,
  openSet,
  collapsed,
  first,
  last,
  customs,
  locked,
  restShowing,
  holdRunning,
  activeHoldSet,
  finishAttempt,
  dispatch,
  onStartHold,
  onReplace,
  onRest,
  onToggleActions,
  onToggleCollapsed,
}: {
  entry: LocalExercise;
  cue: string | null;
  rows: (RowComparison | null)[];
  summary: ExerciseSummary | undefined;
  undo: Removal | null;
  openSet: string | null;
  collapsed: boolean;
  /** Its place in the workout, where moving stops. */
  first: boolean;
  last: boolean;
  /** Exercises outside the catalogue, for Replace. */
  customs: readonly ExerciseDefinition[];
  locked: boolean;
  restShowing: boolean;
  holdRunning: boolean;
  activeHoldSet: string | null;
  finishAttempt: number;
  dispatch: (action: DraftAction) => void;
  onStartHold: (set: LocalSet) => void;
  onReplace: (substitute: ExerciseDefinition) => void;
  onRest: (seconds: number) => void;
  onToggleActions: (setKey: string) => void;
  onToggleCollapsed: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const replaceable = isReplaceable(entry);
  const previous = summary?.previous ?? null;
  const headingId = `${entry.key}-heading`;
  const complete = isExerciseComplete(entry);
  const showCollapsed = complete && collapsed;
  const targetText = formatTarget(entry.target);
  const headline = [prText(entry, rows), previous ? `Previous: ${formatShortDate(previous.started_at)}` : "First time"]
    .filter(Boolean)
    .join(" · ");
  const lastSet = entry.sets.at(-1);
  const extra = unshownPrevious(rows, previous);
  const removedHere = undo?.kind === "set" && undo.exercise_key === entry.key ? undo : null;
  const undoText = removedHere ? `${removedHere.set.is_warmup ? "Warm-up set" : "Set"} removed` : null;
  const undoRow: ReactNode = undoText ? (
    <li>
      <UndoRow text={undoText} dispatch={dispatch} />
    </li>
  ) : null;
  const targetSpan = targetText ? (
    <>
      {" "}
      <span className="text-sm font-normal tabular-nums whitespace-nowrap text-neutral-600 dark:text-neutral-400">
        {targetText}
      </span>
    </>
  ) : null;

  return (
    <section
      aria-labelledby={headingId}
      className={
        showCollapsed
          ? "@container flex flex-col rounded-xl border border-neutral-300 bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-900"
          : "@container flex flex-col gap-1.5 rounded-xl border border-neutral-300 px-1.5 py-2 dark:border-neutral-700"
      }
    >
      <header className={showCollapsed ? "flex flex-col" : "flex flex-col gap-1 px-1"}>
        {complete ? (
          <h2 id={headingId}>
            <button
              type="button"
              aria-expanded={!showCollapsed}
              disabled={locked}
              onClick={onToggleCollapsed}
              className={
                showCollapsed
                  ? "grid min-h-[44px] w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 rounded-xl px-2.5 py-2 text-left hover:bg-neutral-100 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 dark:hover:bg-neutral-800 dark:focus-visible:outline-emerald-400"
                  : "grid min-h-[44px] w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 rounded-lg text-left hover:bg-neutral-100 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 dark:hover:bg-neutral-800 dark:focus-visible:outline-emerald-400"
              }
            >
              <span
                className={
                  showCollapsed
                    ? "flex min-w-0 items-baseline gap-1.5 text-base leading-tight font-semibold text-neutral-700 wrap-anywhere dark:text-neutral-300"
                    : "flex min-w-0 items-baseline gap-1.5 text-lg leading-tight font-semibold wrap-anywhere"
                }
              >
                <span aria-hidden="true" className="shrink-0 font-bold text-emerald-700 dark:text-emerald-400">
                  ✓
                </span>
                <span className="min-w-0">
                  {entry.label}
                  {showCollapsed ? null : targetSpan}
                </span>
                <span className="sr-only">, completed</span>
              </span>
              <ExerciseIcon name={exerciseIcon(entry.exercise_id, entry.metric_type)} />
              <span
                aria-hidden="true"
                className={
                  showCollapsed
                    ? "shrink-0 text-neutral-600 dark:text-neutral-400"
                    : "shrink-0 rotate-180 text-neutral-600 dark:text-neutral-400"
                }
              >
                ▾
              </span>
            </button>
          </h2>
        ) : (
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 flex-col gap-1">
              <h2 id={headingId} className="text-lg leading-tight font-semibold wrap-anywhere">
                {entry.label}
                {targetSpan}
              </h2>
              <p className="text-sm text-neutral-700 tabular-nums dark:text-neutral-300">{headline}</p>
              {cue ? (
                <p className="text-sm font-medium tabular-nums text-emerald-800 dark:text-emerald-300">{cue}</p>
              ) : null}
            </div>
            <ExerciseIcon name={exerciseIcon(entry.exercise_id, entry.metric_type)} />
          </div>
        )}
        {complete && !showCollapsed ? (
          <p className="text-sm text-neutral-700 tabular-nums dark:text-neutral-300">{headline}</p>
        ) : null}
        {showCollapsed ? null : (
          <div role="group" aria-label={`Rest for ${entry.label}`} className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="text-sm">
              Rest <span className="font-semibold tabular-nums">{formatClock(entry.rest_sec)}</span>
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
        )}
      </header>
      {showCollapsed ? (
        undoText ? (
          <div className="px-1.5 pb-2">
            <UndoRow text={undoText} dispatch={dispatch} />
          </div>
        ) : null
      ) : (
        <>
          {entry.sets.length === 0 ? (
            <>
              {undoText ? <UndoRow text={undoText} dispatch={dispatch} /> : null}
              <p className="px-1 text-sm text-neutral-600 dark:text-neutral-400">No sets.</p>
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
                      restShowing={restShowing}
                      holdRunning={holdRunning}
                      holdActive={activeHoldSet === set.key}
                      finishAttempt={finishAttempt}
                      dispatch={dispatch}
                      onStartHold={() => onStartHold(set)}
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
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="flex gap-2">
              <button
                type="button"
                className={stepButton}
                aria-label={`Remove the last set of ${entry.label}`}
                onClick={() => lastSet && dispatch({ type: "remove_set", exercise: entry.key, set: lastSet.key })}
                disabled={locked || !lastSet}
              >
                −
              </button>
              <button
                type="button"
                className={stepButton}
                aria-label={`Add a set to ${entry.label}`}
                onClick={() => dispatch({ type: "add_set", exercise: entry.key })}
                disabled={locked}
              >
                +
              </button>
              <MoveButtons
                label={entry.label}
                first={first}
                last={last}
                locked={locked}
                onMove={(by) => dispatch({ type: "move_exercise", exercise: entry.key, by })}
              />
            </span>
            <span className="flex gap-2">
              {replaceable ? (
                <button
                  type="button"
                  className={stepButton}
                  aria-label={`Replace ${entry.label}`}
                  aria-expanded={picking}
                  onClick={() => setPicking(!picking)}
                  disabled={locked}
                >
                  ⇄
                </button>
              ) : null}
              <button
                type="button"
                className={trashButton}
                aria-label={`Remove ${entry.label}`}
                onClick={() => dispatch({ type: "remove_exercise", exercise: entry.key })}
                disabled={locked}
              >
                <TrashIcon />
              </button>
            </span>
          </div>
          {replaceable && picking ? (
            <div className="px-1 pt-1">
              <ExercisePicker
                catalogue={LOGGABLE_CATALOGUE}
                customs={customs}
                replacing
                onAdd={(substitute) => {
                  setPicking(false);
                  onReplace(substitute);
                }}
              />
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
