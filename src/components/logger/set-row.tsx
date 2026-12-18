"use client";

import type { ChangeEvent } from "react";
import type { RowComparison } from "@/domain/comparisons";
import { doneRowProblem, fieldProblem, type DraftAction, type LocalExercise, type LocalSet } from "@/domain/draft";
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
  "min-h-[44px] min-w-0 rounded-md border border-neutral-400 bg-white px-1.5 text-right text-lg tabular-nums focus-visible:outline-3 focus-visible:outline-emerald-500 disabled:opacity-70 aria-invalid:border-2 aria-invalid:border-red-700 dark:border-neutral-600 dark:bg-neutral-900 dark:aria-invalid:border-red-400";
const smallButton =
  "inline-flex min-h-[44px] items-center justify-center rounded-md border border-neutral-400 px-3 text-sm font-medium focus-visible:outline-3 focus-visible:outline-emerald-500 disabled:opacity-60 dark:border-neutral-600";

/** The line under a row: what it is compared with, and the result once done. */
export function comparisonText(entry: LocalExercise, row: RowComparison | null): string | null {
  if (!row) return null;
  const parts: string[] = [];
  if (row.position !== row.row_number) parts.push(`Compares with previous set ${row.position}`);
  const timed = entry.metric_type === "duration";
  const at = timed || row.load_kg === null ? "" : ` at ${formatLoadWithUnit(entry.metric_type, row.load_kg)}`;
  const unit = timed ? " s" : "";
  switch (row.status) {
    case "exercise_record":
      parts.push(`★ New exercise record${at}`);
      break;
    case "position_record":
      parts.push(`★ New set ${row.position} record${at}`);
      break;
    case "first_at_load":
      parts.push(`First set${at}`);
      break;
    case "first_at_position":
      parts.push(`First set ${row.position}${at}`);
      break;
    case "none":
      break;
    case null:
      // Before Done: what beats the exercise at this exact load, and this
      // set's place when its best there is lower.
      if (row.exercise_best !== null && (timed || row.load_kg !== null)) {
        parts.push(`Exercise best${at}: ${row.exercise_best}${unit}`);
        if (row.position_best !== null && row.position_best !== row.exercise_best) {
          parts.push(`set ${row.position} best: ${row.position_best}${unit}`);
        }
      }
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function SetRow({
  entry,
  set,
  row,
  open,
  locked,
  dispatch,
  onToggleActions,
}: {
  entry: LocalExercise;
  set: LocalSet;
  row: RowComparison | null;
  open: boolean;
  locked: boolean;
  dispatch: (action: DraftAction) => void;
  onToggleActions: () => void;
}) {
  const timed = entry.metric_type === "duration";
  const name = row ? `Set ${row.row_number}` : "Warm-up set";
  const change = (field: "weight" | "reps" | "duration") => (event: ChangeEvent<HTMLInputElement>) =>
    dispatch({ type: "set_value", exercise: entry.key, set: set.key, field, text: event.target.value });
  const weightProblem = timed ? null : fieldProblem(entry.metric_type, "weight", set.weight);
  const countField = timed ? "duration" : "reps";
  const countText = timed ? set.duration : set.reps;
  const countProblem = fieldProblem(entry.metric_type, countField, countText);
  const problem = weightProblem ?? countProblem ?? (set.done ? doneRowProblem(entry, set) : null);
  const problemId = `${set.key}-problem`;
  const line = comparisonText(entry, row);
  const isRecord = row?.status === "exercise_record" || row?.status === "position_record";
  const previousText = !row ? "Warm-up" : row.previous ? formatSet(entry.metric_type, row.previous) : "–";
  const assisted = set.weight.trim().startsWith("-");

  return (
    <li
      id={`set-${set.key}`}
      className={`flex flex-col gap-1 rounded-lg px-1 py-1 ${set.done ? "bg-emerald-50 dark:bg-emerald-950" : ""}`}
    >
      <div role="group" aria-label={name} className={rowGrid}>
        <button
          type="button"
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-neutral-300 px-2 font-semibold tabular-nums focus-visible:outline-3 focus-visible:outline-emerald-500 disabled:opacity-60 dark:border-neutral-700"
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
            <span aria-hidden="true" className="hidden @min-[19rem]:block" />
          ) : (
            <input
              className={`${input} ${loadWidth}`}
              inputMode="decimal"
              enterKeyHint="next"
              autoComplete="off"
              aria-label={`${name} load, ${entry.unit_label}`}
              aria-invalid={weightProblem !== null || (set.done && problem !== null && set.weight.trim() === "")}
              aria-describedby={problem ? problemId : undefined}
              value={set.weight}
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
            aria-invalid={countProblem !== null || (set.done && problem !== null && countText.trim() === "")}
            aria-describedby={problem ? problemId : undefined}
            value={countText}
            onChange={change(countField)}
            disabled={locked}
          />
          <button
            type="button"
            aria-pressed={set.done}
            aria-label={`${name} done`}
            className={`inline-flex min-h-[44px] items-center justify-center rounded-md border-2 text-xl font-bold focus-visible:outline-3 focus-visible:outline-emerald-500 disabled:opacity-60 ${doneWidth} ${
              set.done
                ? "border-emerald-700 bg-emerald-700 text-white dark:border-emerald-500 dark:bg-emerald-600"
                : "border-neutral-400 text-neutral-400 dark:border-neutral-500"
            }`}
            onClick={() => dispatch({ type: "toggle_done", exercise: entry.key, set: set.key })}
            disabled={locked}
          >
            ✓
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
      {problem ? (
        <p id={problemId} className="pl-1 text-sm font-medium text-red-700 dark:text-red-400">
          {problem}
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
