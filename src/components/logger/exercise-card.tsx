"use client";

import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { countWidth, doneWidth, fieldsLine, loadWidth, rowGrid, SetRow } from "@/components/logger/set-row";
import { ExercisePicker } from "@/components/logger/exercise-picker";
import { ExerciseIcon } from "@/components/exercise-icon";
import { Icon } from "@/components/icon";
import { buttonSecondary, iconButton, mutedText, stepButton } from "@/components/styles";
import { ConfirmPanel } from "@/components/ui";
import { unshownPrevious, type RowComparison } from "@/domain/comparisons";
import { exerciseIcon } from "@/domain/exercise-icons";
import {
  isExerciseComplete,
  isReplaceable,
  MAX_REST_SEC,
  MIN_REST_SEC,
  removedSetsText,
  REST_STEP_SEC,
  type DraftAction,
  type LocalExercise,
  type LocalSet,
  type Removal,
} from "@/domain/draft";
import { formatClock, formatLoadWithUnit, formatSet, formatShortDate, formatTarget } from "@/domain/format";
import { LOGGABLE_CATALOGUE, type ExerciseDefinition } from "@/domain/exercises";
import type { ExerciseSummary } from "@/domain/summaries";

// Under the sets: −, +, ↑ and ↓ beside each other, and the trash can opposite them.
const toolButton = `${iconButton} w-[50px]`;
export const trashButton = `${iconButton} text-muted`;

const exerciseName = "text-subtitle font-extrabold tracking-[-0.01em]";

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
        className={toolButton}
        aria-label={`Move ${label} up`}
        onClick={(event) => move(event.currentTarget, -1)}
        disabled={locked || first}
      >
        <Icon name="up" />
      </button>
      <button
        ref={down}
        type="button"
        className={toolButton}
        aria-label={`Move ${label} down`}
        onClick={(event) => move(event.currentTarget, 1)}
        disabled={locked || last}
      >
        <Icon name="down" />
      </button>
    </>
  );
}

/** Undo for the last removal or Replace, in the place it was done. */
export function UndoRow({ text, dispatch }: { text: string; dispatch: (action: DraftAction) => void }) {
  return (
    <div
      role="status"
      className="flex min-h-[62px] items-center justify-between gap-3 border-t border-line"
    >
      <span className="min-w-0 font-semibold wrap-anywhere">{text}</span>
      <span className="flex shrink-0 gap-1">
        <button type="button" className={`${buttonSecondary} min-w-[84px]`} onClick={() => dispatch({ type: "undo" })}>
          Undo
        </button>
        <button
          type="button"
          aria-label="Dismiss undo"
          className={`${iconButton} -mr-2.5`}
          onClick={() => dispatch({ type: "dismiss_undo" })}
        >
          <Icon name="close" className="size-5" />
        </button>
      </span>
    </div>
  );
}

function ColumnLabels({ entry }: { entry: LocalExercise }) {
  const timed = entry.metric_type === "duration";
  const label = "text-small font-semibold text-muted";
  return (
    <div aria-hidden="true" className={`${rowGrid} min-h-[26px]`}>
      <span className={`${label} text-center`}>Set</span>
      <span className={label}>Previous</span>
      <div className={fieldsLine}>
        {timed ? <span className="hidden @min-[19rem]:block" /> : <span className={`${label} ${loadWidth} pr-2.5 text-right`}>kg</span>}
        <span className={`${label} ${countWidth} pr-2.5 text-right`}>{timed ? "Sec" : "Reps"}</span>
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
  nextKey,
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
  /** The set to do next, on whichever card it is. */
  nextKey: string | null;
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
  /** What stands open under the tools: the exercises to pick from, or the question before removing. Never both. */
  const [panel, setPanel] = useState<"replace" | "remove" | null>(null);
  const replaceable = isReplaceable(entry);
  const previous = summary?.previous ?? null;
  const headingId = `${entry.key}-heading`;
  const complete = isExerciseComplete(entry);
  const showCollapsed = complete && collapsed;
  // Closed for good, not hidden: it must not come back by itself after an unlock or a reopened card.
  if (panel === "remove" && (locked || showCollapsed)) setPanel(null);
  const removedSets = removedSetsText(entry);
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
      <span className="text-meta font-normal tracking-normal whitespace-nowrap text-muted">
        {targetText}
      </span>
    </>
  ) : null;

  return (
    <section
      aria-labelledby={headingId}
      // The header's own edge stands above the first one.
      className="@container flex flex-col border-t-3 border-ink [legend+&]:border-t-0"
    >
      <header className={showCollapsed ? undefined : "flex flex-col gap-[3px] pt-3"}>
        {complete ? (
          <h2 id={headingId}>
            <button
              type="button"
              aria-expanded={!showCollapsed}
              disabled={locked}
              onClick={onToggleCollapsed}
              className={`grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 text-left ${showCollapsed ? "min-h-[54px]" : "min-h-[44px]"}`}
            >
              <span
                className={`flex min-w-0 items-center gap-4 wrap-anywhere ${showCollapsed ? "" : exerciseName}`}
              >
                <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center bg-ink text-paper">
                  <Icon name="check" className="size-5" strokeWidth={2.8} />
                </span>
                <span className="min-w-0">
                  {entry.label}
                  {showCollapsed ? null : targetSpan}
                </span>
                <span className="sr-only">, completed</span>
              </span>
              <ExerciseIcon name={exerciseIcon(entry.exercise_id, entry.metric_type)} small={showCollapsed} />
              <Icon name="open" className={`size-5 text-muted ${showCollapsed ? "" : "rotate-180"}`} strokeWidth={2.4} />
            </button>
          </h2>
        ) : (
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-[3px]">
              <h2 id={headingId} className={`${exerciseName} wrap-anywhere`}>
                {entry.label}
                {targetSpan}
              </h2>
              <p className={mutedText}>{headline}</p>
              {cue ? (
                <p className="text-meta font-bold text-cue">{cue}</p>
              ) : null}
            </div>
            <ExerciseIcon name={exerciseIcon(entry.exercise_id, entry.metric_type)} />
          </div>
        )}
        {complete && !showCollapsed ? (
          <p className={mutedText}>{headline}</p>
        ) : null}
        {showCollapsed ? null : (
          <div role="group" aria-label={`Rest for ${entry.label}`} className="flex min-h-[50px] flex-wrap items-center gap-y-1">
            <p className="min-w-20 text-meta">
              Rest <span className="font-bold tabular-nums">{formatClock(entry.rest_sec)}</span>
            </p>
            <span className="flex gap-2">
              <button
                type="button"
                className={stepButton}
                aria-label={`Rest for ${entry.label}: ${REST_STEP_SEC} seconds less`}
                disabled={locked || entry.rest_sec <= MIN_REST_SEC}
                onClick={() => onRest(entry.rest_sec - REST_STEP_SEC)}
              >
                −{REST_STEP_SEC} s
              </button>
              <button
                type="button"
                className={stepButton}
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
          <UndoRow text={undoText} dispatch={dispatch} />
        ) : null
      ) : (
        <>
          {entry.sets.length === 0 ? (
            <>
              {undoText ? <UndoRow text={undoText} dispatch={dispatch} /> : null}
              <p className={mutedText}>No sets.</p>
            </>
          ) : (
            <>
              <ColumnLabels entry={entry} />
              <ol className="flex flex-col">
                {entry.sets.map((set, i) => (
                  <Fragment key={set.key}>
                    {removedHere && removedHere.index === i ? undoRow : null}
                    <SetRow
                      entry={entry}
                      set={set}
                      row={rows[i] ?? null}
                      open={openSet === set.key}
                      next={nextKey === set.key}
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
            <p className={`${mutedText} border-t border-line pt-2 tabular-nums`}>
              Also last time: {extra.map(({ position, set }) => `set ${position}: ${formatSet(entry.metric_type, set)}`).join(" · ")}
            </p>
          ) : null}
          <div className="-mx-2.5 flex min-h-[50px] items-center justify-between">
            <span className="flex">
              <button
                type="button"
                className={toolButton}
                aria-label={`Remove the last set of ${entry.label}`}
                onClick={() => lastSet && dispatch({ type: "remove_set", exercise: entry.key, set: lastSet.key })}
                disabled={locked || !lastSet}
              >
                <Icon name="minus" />
              </button>
              <button
                type="button"
                className={toolButton}
                aria-label={`Add a set to ${entry.label}`}
                onClick={() => dispatch({ type: "add_set", exercise: entry.key })}
                disabled={locked}
              >
                <Icon name="plus" />
              </button>
              <MoveButtons
                label={entry.label}
                first={first}
                last={last}
                locked={locked}
                onMove={(by) => dispatch({ type: "move_exercise", exercise: entry.key, by })}
              />
            </span>
            <span className="flex">
              {replaceable ? (
                <button
                  type="button"
                  className={toolButton}
                  aria-label={`Replace ${entry.label}`}
                  aria-expanded={panel === "replace"}
                  onClick={() => setPanel(panel === "replace" ? null : "replace")}
                  disabled={locked}
                >
                  <Icon name="swap" />
                </button>
              ) : null}
              <button
                type="button"
                className={`${trashButton} w-12`}
                aria-label={`Remove ${entry.label}`}
                aria-expanded={panel === "remove"}
                // Only opens: with a toggle, a double tap would show nothing.
                onClick={() => setPanel("remove")}
                disabled={locked}
              >
                <Icon name="trash" />
              </button>
            </span>
          </div>
          {panel === "remove" && !locked ? (
            <div className="pb-4">
              <ConfirmPanel
                confirmLabel="Remove exercise"
                onConfirm={() => dispatch({ type: "remove_exercise", exercise: entry.key })}
                onCancel={() => setPanel(null)}
              >
                <p>Remove {entry.label}?</p>
                {removedSets ? <p>{removedSets}</p> : null}
              </ConfirmPanel>
            </div>
          ) : null}
          {replaceable && panel === "replace" ? (
            <div className="pb-4">
              <ExercisePicker
                catalogue={LOGGABLE_CATALOGUE}
                customs={customs}
                replacing
                onAdd={(substitute) => {
                  setPanel(null);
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
