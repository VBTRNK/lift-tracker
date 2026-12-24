"use client";

import { useState, type ChangeEvent } from "react";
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
  "grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-1.5 gap-y-1 @min-[19rem]:grid-cols-[2.75rem_minmax(0,1fr)_4.5rem_3.5rem_3rem]";
export const fieldsLine = "col-span-2 flex items-center gap-1.5 @min-[19rem]:contents";
export const loadWidth = "w-[4.5rem] @min-[19rem]:w-full";
export const countWidth = "w-[3.5rem] @min-[19rem]:w-full";
export const doneWidth = "w-12 @min-[19rem]:w-full";

const input =
  "min-h-[44px] min-w-0 rounded-md border border-neutral-400 bg-white px-1.5 text-right text-lg tabular-nums focus-visible:outline-3 focus-visible:outline-emerald-700 disabled:opacity-70 aria-invalid:border-red-700 aria-invalid:inset-ring-1 aria-invalid:inset-ring-red-700 dark:border-neutral-600 dark:bg-neutral-900 dark:focus-visible:outline-emerald-400 dark:aria-invalid:border-red-400 dark:aria-invalid:inset-ring-red-400";
const smallButton =
  "inline-flex min-h-[44px] items-center justify-center rounded-md border border-neutral-400 px-3 text-sm font-medium focus-visible:outline-3 focus-visible:outline-emerald-700 disabled:opacity-60 dark:border-neutral-600 dark:focus-visible:outline-emerald-400";
const holdButton =
  "inline-flex min-h-[44px] items-center justify-center rounded-md border text-base font-semibold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-50 dark:focus-visible:outline-emerald-400";
const holdIdleTone =
  "border-neutral-400 text-neutral-800 hover:bg-neutral-100 dark:border-neutral-600 dark:text-neutral-100 dark:hover:bg-neutral-800";
const holdActiveTone =
  "border-emerald-700 bg-emerald-50 text-emerald-800 disabled:opacity-90 dark:border-emerald-400 dark:bg-emerald-950 dark:text-emerald-300";

function PlayIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className="size-4"
      fill="currentColor"
    >
      <path d="M7 5v14l12-7z" />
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
export function comparisonText(entry: LocalExercise, row: RowComparison | null): string | null {
  if (!row) return null;
  const parts: string[] = [];
  if (row.position !== row.row_number) parts.push(`Compared with set ${row.position}`);
  const timed = entry.metric_type === "duration";
  switch (row.status) {
    case "exercise_record":
      parts.push("★ New PR");
      break;
    case "position_record":
      parts.push(`★ Best set ${row.position} yet`);
      break;
    case "first_at_load":
      if (!timed && row.load_kg !== null) parts.push(`First time at ${formatLoadWithUnit(entry.metric_type, row.load_kg)}`);
      break;
    case "first_at_position":
    case "none":
    case null:
      break;
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function SetRow({
  entry,
  set,
  row,
  open,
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
  const line = comparisonText(entry, row);
  const isRecord = row?.status === "exercise_record" || row?.status === "position_record";
  const previousText = !row ? "Warm-up" : row.previous ? formatSet(entry.metric_type, row.previous) : "–";
  const assisted = set.weight.trim().startsWith("-");
  const holdSec = holdDuration(entry, set);
  const holdOff = isHoldButtonDisabled(entry, set, { locked, restShowing, holdRunning });

  const rowSurface =
    rowState.status === "valid_done"
      ? "bg-emerald-50 dark:bg-emerald-950"
      : rowState.status === "invalid_done"
        ? "bg-amber-50 dark:bg-amber-950"
        : "";
  const doneSurface =
    rowState.status === "valid_done"
      ? "border-emerald-700 bg-emerald-700 text-white dark:border-emerald-500"
      : rowState.status === "invalid_done"
        ? "border-amber-700 bg-amber-700 text-white dark:border-amber-400 dark:bg-amber-400 dark:text-amber-950"
        : "border-neutral-500 text-neutral-500 dark:border-neutral-500 dark:text-neutral-400";
  const problemTone =
    rowState.status === "invalid_done"
      ? "text-amber-800 dark:text-amber-300"
      : "text-red-700 dark:text-red-400";

  return (
    <li id={`set-${set.key}`} className={`flex flex-col gap-1 rounded-lg px-1 py-1 ${rowSurface}`}>
      <div role="group" aria-label={name} className={rowGrid}>
        <button
          type="button"
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-neutral-200 px-2 font-semibold text-neutral-800 tabular-nums focus-visible:outline-3 focus-visible:outline-emerald-700 disabled:opacity-60 dark:bg-neutral-800 dark:text-neutral-100 dark:focus-visible:outline-emerald-400"
          aria-label={`${name}: more actions`}
          aria-expanded={open}
          onClick={onToggleActions}
          disabled={locked}
        >
          {row ? row.row_number : "W"}
        </button>
        <p className="min-w-0 text-sm tabular-nums text-neutral-700 dark:text-neutral-300">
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
                className={`${holdButton} ${loadWidth} ${holdActive ? holdActiveTone : holdIdleTone}`}
                aria-label={holdButtonLabel(entry, name, holdSec)}
                onClick={onStartHold}
                disabled={holdOff}
              >
                <PlayIcon />
              </button>
            )
          ) : (
            <input
              className={`${input} ${loadWidth}`}
              inputMode="decimal"
              enterKeyHint="next"
              autoComplete="off"
              aria-label={`${name} load, ${entry.unit_label}`}
              aria-invalid={rowState.loadInvalid}
              aria-describedby={rowState.problem ? problemId : undefined}
              value={set.weight}
              onFocus={() => setLoadFocused(true)}
              onBlur={() => setLoadFocused(false)}
              onChange={change("weight")}
              disabled={locked}
            />
          )}
          <input
            className={`${input} ${countWidth}`}
            inputMode="numeric"
            enterKeyHint="done"
            autoComplete="off"
            aria-label={`${name} ${timed ? `seconds, ${entry.unit_label}` : "reps"}`}
            aria-invalid={rowState.countInvalid}
            aria-describedby={rowState.problem ? problemId : undefined}
            value={countText}
            onChange={change(countField)}
            disabled={locked}
          />
          <button
            type="button"
            aria-pressed={set.done}
            aria-label={`${name} done`}
            className={`inline-flex min-h-[44px] items-center justify-center rounded-md border-2 text-xl font-bold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-60 dark:focus-visible:outline-emerald-400 ${doneWidth} ${doneSurface}`}
            onClick={() => {
              setRevealedByDone(true);
              dispatch({ type: "toggle_done", exercise: entry.key, set: set.key });
            }}
            disabled={locked}
          >
            {rowState.status === "invalid_done" ? "!" : "✓"}
          </button>
        </div>
      </div>
      {line ? (
        <p
          className={`pl-1 text-sm tabular-nums ${isRecord ? "font-semibold text-emerald-800 dark:text-emerald-300" : "text-neutral-700 dark:text-neutral-300"}`}
        >
          {line}
        </p>
      ) : null}
      {rowState.problem ? (
        <p id={problemId} className={`pl-1 text-sm font-medium ${problemTone}`}>
          {rowState.problem}
        </p>
      ) : null}
      {open && !locked ? (
        <div role="group" aria-label={`${name} actions`} className="flex flex-wrap gap-2 pt-1 pl-1">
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
              className={smallButton}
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
            className={`${smallButton} text-red-700 dark:text-red-400`}
            onClick={() => dispatch({ type: "remove_set", exercise: entry.key, set: set.key })}
          >
            Remove {name.toLowerCase()}
          </button>
        </div>
      ) : null}
    </li>
  );
}
