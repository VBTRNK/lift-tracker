"use client";

import { useState, type ChangeEvent, type ReactNode } from "react";
import { Icon } from "@/components/icon";
import { selectOnEntry } from "@/components/select-on-entry";
import { buttonSecondary, errorText, numberField, toggleButton } from "@/components/styles";
import type { RowComparison } from "@/domain/comparisons";
import {
  setRowState,
  shouldDeferPartialLoad,
  type DraftAction,
  type LocalExercise,
  type LocalSet,
} from "@/domain/draft";
import { holdDuration, isHoldButtonDisabled } from "@/domain/hold-timer";
import { formatLoadWithUnit, formatSet } from "@/domain/format";

// One grid for the column labels and every row: Set, Previous, load, count,
// Done. In a narrow container (large text) it becomes two lines, Set and
// Previous above the fields, with the same widths as the labels.
export const rowGrid =
  "grid grid-cols-[2.25rem_minmax(0,1fr)] items-center gap-x-2 gap-y-1 @min-[19rem]:grid-cols-[2.25rem_minmax(0,1fr)_5.375rem_4.125rem_3.25rem]";
export const fieldsLine = "col-span-2 flex items-center gap-2 @min-[19rem]:contents";
export const loadWidth = "w-[5.375rem] @min-[19rem]:w-full";
export const countWidth = "w-[4.125rem] @min-[19rem]:w-full";
export const doneWidth = "w-[3.25rem] @min-[19rem]:w-full";
/** Lines under a row start where Previous does. */
const underRow = "pb-1 pl-11 text-meta";

const smallButton = `${buttonSecondary} text-meta`;

function PlayIcon() {
  return (
    <svg viewBox="0 0 16 18" aria-hidden="true" focusable="false" className="h-[18px] w-4" fill="currentColor">
      <path d="M1 0L16 9L1 18z" />
    </svg>
  );
}

function holdButtonLabel(entry: LocalExercise, name: string, seconds: number | null): string {
  if (seconds === null || entry.metric_type !== "duration") return `Start ${name} hold`;
  return entry.timing === "per_side"
    ? `Start ${name} hold, ${seconds} seconds per side`
    : `Start ${name} hold, ${seconds} seconds`;
}

/** The line under a row once it is done: a record, or a first at this load. The PR to beat sits in the card header. */
function Comparison({ entry, row }: { entry: LocalExercise; row: RowComparison }) {
  const compared = row.position !== row.row_number ? `Compared with set ${row.position}` : null;
  let result: ReactNode = null;
  if (row.status === "exercise_record") {
    result = <span className="inline-block bg-ink px-1.5 py-1 text-small leading-none font-bold text-paper">New PR</span>;
  } else if (row.status === "position_record") {
    result = <span className="font-semibold text-ink">Best set {row.position} yet</span>;
  } else if (row.status === "first_at_load" && entry.metric_type !== "duration" && row.load_kg !== null) {
    result = `First time at ${formatLoadWithUnit(entry.metric_type, row.load_kg)}`;
  }
  if (!compared && !result) return null;
  return (
    <p className={`${underRow} text-muted tabular-nums`}>
      {compared}
      {compared && result ? " · " : null}
      {result}
    </p>
  );
}

export function SetRow({
  entry,
  set,
  row,
  open,
  next,
  locked,
  restShowing,
  holdRunning,
  holdActive,
  finishAttempt,
  dispatch,
  onStartHold,
  onToggleActions,
}: {
  entry: LocalExercise;
  set: LocalSet;
  row: RowComparison | null;
  open: boolean;
  /** The set to do next. */
  next: boolean;
  locked: boolean;
  restShowing: boolean;
  holdRunning: boolean;
  holdActive: boolean;
  finishAttempt: number;
  dispatch: (action: DraftAction) => void;
  onStartHold: () => void;
  onToggleActions: () => void;
}) {
  const [loadFocused, setLoadFocused] = useState(false);
  const [revealedAtFinish, setRevealedAtFinish] = useState(finishAttempt);
  const [revealedByDone, setRevealedByDone] = useState(false);

  const timed = entry.metric_type === "duration";
  const name = row ? `Set ${row.row_number}` : "Warm-up set";
  const change = (field: "weight" | "reps" | "duration") => (event: ChangeEvent<HTMLInputElement>) => {
    if (field === "weight") {
      setRevealedByDone(false);
      setRevealedAtFinish(finishAttempt);
    }
    dispatch({ type: "set_value", exercise: entry.key, set: set.key, field, text: event.target.value });
  };
  const countField = timed ? "duration" : "reps";
  const countText = timed ? set.duration : set.reps;
  const deferPartialLoad = shouldDeferPartialLoad({
    locked,
    focused: loadFocused,
    revealedByDone,
    revealedAtFinish,
    finishAttempt,
  });
  const rowState = setRowState(entry, set, { deferPartialLoad });
  const problemId = `${set.key}-problem`;
  const previousText = !row ? "Warm-up" : row.previous ? formatSet(entry.metric_type, row.previous) : "–";
  const assisted = set.weight.trim().startsWith("-");
  const holdSec = holdDuration(entry, set);
  const holdOff = isHoldButtonDisabled(entry, set, { locked, restShowing, holdRunning });

  const invalid = rowState.status === "invalid_done";
  const doneSurface =
    rowState.status === "valid_done"
      ? "bg-ink text-paper"
      : invalid
        ? "bg-now text-on-now"
        : next
          ? "border-2 border-now text-now-text"
          : "border-2 border-muted text-muted";

  return (
    <li
      id={`set-${set.key}`}
      aria-current={next ? "step" : undefined}
      className="flex flex-col gap-1 border-t border-line py-[5px]"
    >
      <div role="group" aria-label={name} className={rowGrid}>
        <button
          type="button"
          className={`-mr-2 flex min-h-[44px] w-11 items-stretch text-control font-bold tabular-nums disabled:opacity-60 ${next || invalid ? "text-now-text" : ""}`}
          aria-label={`${name}: more actions`}
          aria-expanded={open}
          onClick={onToggleActions}
          disabled={locked}
        >
          <span className="flex w-9 items-center justify-center bg-fill">{row ? row.row_number : "W"}</span>
        </button>
        <p className="min-w-0 text-meta text-muted tabular-nums">
          <span className="sr-only">Previous: </span>
          {previousText}
        </p>
        <div className={fieldsLine}>
          {timed ? (
            set.done ? (
              <span aria-hidden="true" className="hidden @min-[19rem]:block" />
            ) : (
              <button
                type="button"
                className={`inline-flex min-h-[44px] items-center justify-center border border-ink ${loadWidth} ${holdActive ? "bg-ink text-paper disabled:opacity-90" : "disabled:opacity-50"}`}
                aria-label={holdButtonLabel(entry, name, holdSec)}
                onClick={onStartHold}
                disabled={holdOff}
              >
                <PlayIcon />
              </button>
            )
          ) : (
            <input
              className={`${numberField} ${loadWidth}`}
              inputMode="decimal"
              enterKeyHint="next"
              autoComplete="off"
              aria-label={`${name} load, ${entry.unit_label}`}
              aria-invalid={rowState.loadInvalid}
              aria-describedby={rowState.problem ? problemId : undefined}
              value={set.weight}
              {...selectOnEntry}
              onFocus={(event) => {
                selectOnEntry.onFocus(event);
                setLoadFocused(true);
              }}
              onBlur={() => setLoadFocused(false)}
              onChange={change("weight")}
              disabled={locked}
            />
          )}
          <input
            className={`${numberField} ${countWidth}`}
            inputMode="numeric"
            enterKeyHint="done"
            autoComplete="off"
            aria-label={`${name} ${timed ? `seconds, ${entry.unit_label}` : "reps"}`}
            aria-invalid={rowState.countInvalid}
            aria-describedby={rowState.problem ? problemId : undefined}
            value={countText}
            {...selectOnEntry}
            onChange={change(countField)}
            disabled={locked}
          />
          <button
            type="button"
            aria-pressed={set.done}
            aria-label={`${name} done`}
            className={`inline-flex min-h-[44px] items-center justify-center text-subtitle font-extrabold disabled:opacity-60 ${doneWidth} ${doneSurface}`}
            onClick={() => {
              setRevealedByDone(true);
              dispatch({ type: "toggle_done", exercise: entry.key, set: set.key });
            }}
            disabled={locked}
          >
            {invalid ? "!" : <Icon name="check" className="size-[26px]" strokeWidth={2.8} />}
          </button>
        </div>
      </div>
      {row ? <Comparison entry={entry} row={row} /> : null}
      {rowState.problem ? (
        <p id={problemId} className={`${underRow} ${errorText}`}>
          {rowState.problem}
        </p>
      ) : null}
      {open && !locked ? (
        <div role="group" aria-label={`${name} actions`} className="flex flex-wrap gap-2 py-1">
          <button
            type="button"
            className={smallButton}
            onClick={() => dispatch({ type: "toggle_warmup", exercise: entry.key, set: set.key })}
          >
            {set.is_warmup ? "Make it a working set" : "Mark as warm-up"}
          </button>
          {entry.metric_type === "bw_plus" ? (
            <button
              type="button"
              className={`${toggleButton} text-meta`}
              aria-pressed={assisted}
              onClick={() =>
                dispatch({
                  type: "set_value",
                  exercise: entry.key,
                  set: set.key,
                  field: "weight",
                  text: assisted ? set.weight.trim().slice(1) : `-${set.weight.trim()}`,
                })
              }
            >
              Assisted (load counts as −)
            </button>
          ) : null}
          <button
            type="button"
            className={smallButton}
            onClick={() => dispatch({ type: "remove_set", exercise: entry.key, set: set.key })}
          >
            Remove {name.toLowerCase()}
          </button>
        </div>
      ) : null}
    </li>
  );
}
