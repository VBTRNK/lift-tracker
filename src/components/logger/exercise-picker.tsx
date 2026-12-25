"use client";

import { useId, useState } from "react";
import { buttonSecondary } from "@/components/styles";
import { CUSTOM_ID_PREFIX, nameKey, newCustomExercise, type ExerciseDefinition } from "@/domain/exercises";
import type { MetricType, TimingConvention } from "@/domain/types";

const field =
  "min-h-[44px] rounded-md border border-neutral-400 bg-white px-2 focus-visible:outline-3 focus-visible:outline-emerald-500 dark:border-neutral-600 dark:bg-neutral-900";
const NEW = "__new__";

type Kind = "weight_reps" | "bw_plus" | "per_side" | "single";

const KINDS: { value: Kind; label: string }[] = [
  { value: "weight_reps", label: "Load (kg) × reps" },
  { value: "bw_plus", label: "Bodyweight ± kg × reps" },
  { value: "single", label: "Timed hold, seconds" },
  { value: "per_side", label: "Timed hold, seconds per side" },
];

function metricOf(kind: Kind): { metric: MetricType; timing?: TimingConvention } {
  return kind === "per_side" || kind === "single" ? { metric: "duration", timing: kind } : { metric: kind };
}

/**
 * Pick an exercise to add, or to put in another's place: one from the
 * catalogue, one of the owner's custom exercises found in finished workouts,
 * or a new one with a name and a metric (ADR-014).
 */
export function ExercisePicker({
  catalogue,
  customs,
  replacing = false,
  label,
  actionLabel,
  onAdd,
}: {
  catalogue: readonly ExerciseDefinition[];
  /**
   * Exercises outside the catalogue, from finished workouts and this draft:
   * the owner's own (`custom:`) and unmapped imported ones.
   */
  customs: readonly ExerciseDefinition[];
  /** Inside a card, where the choice takes that exercise's place. */
  replacing?: boolean;
  label?: string;
  actionLabel?: string;
  onAdd: (exercise: ExerciseDefinition) => void;
}) {
  const [adding, setAdding] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<Kind>("weight_reps");
  const [problem, setProblem] = useState<string | null>(null);
  const kindName = useId();
  const all = [...catalogue, ...customs];
  const own = customs.filter((entry) => entry.id.startsWith(CUSTOM_ID_PREFIX));
  const imported = customs.filter((entry) => !entry.id.startsWith(CUSTOM_ID_PREFIX));
  // Two entries with one name (say a timed and a loaded one) show their unit.
  const keyCount = new Map<string, number>();
  for (const entry of all) keyCount.set(nameKey(entry.label), (keyCount.get(nameKey(entry.label)) ?? 0) + 1);
  const optionText = (entry: ExerciseDefinition) =>
    (keyCount.get(nameKey(entry.label)) ?? 0) > 1 ? `${entry.label} (${entry.unit_label})` : entry.label;
  const group = (label: string, list: readonly ExerciseDefinition[]) =>
    list.length > 0 ? (
      <optgroup label={label}>
        {list.map((entry) => (
          <option key={entry.id} value={entry.id}>
            {optionText(entry)}
          </option>
        ))}
      </optgroup>
    ) : null;

  function addChosen() {
    const exercise = all.find((entry) => entry.id === adding);
    if (!exercise) return;
    onAdd(exercise);
    setAdding("");
  }

  function create() {
    const { metric, timing } = metricOf(kind);
    const result = newCustomExercise(name, metric, timing, all);
    if (!result.ok) {
      setProblem(result.message);
      // A name taken by one exercise: select it, so Add adds it. With
      // several, the owner picks the one they mean from the list.
      if (result.matches.length === 1) setAdding(result.matches[0].id);
      return;
    }
    onAdd(result.definition);
    setName("");
    setProblem(null);
    setAdding("");
  }

  // Beside the control the owner just used: under the list, or above the
  // form's button while the form is open.
  const message = (
    <p role="alert" className="font-medium text-red-700 dark:text-red-400">
      {problem}
    </p>
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-0 grow flex-col gap-1">
          <span className="font-medium">{label ?? (replacing ? "Replace with" : "Add an exercise")}</span>
          <select
            className={field}
            value={adding}
            onChange={(event) => {
              setAdding(event.target.value);
              setProblem(null);
            }}
          >
            <option value="">Choose…</option>
            {group("Your exercises", own)}
            {group("Catalogue", catalogue)}
            {group("Imported from Strong", imported)}
            <option value={NEW}>New exercise…</option>
          </select>
        </label>
        {adding === NEW ? null : (
          <button type="button" className={buttonSecondary} disabled={adding === ""} onClick={addChosen}>
            {actionLabel ?? (replacing ? "Replace" : "Add")}
          </button>
        )}
      </div>
      {problem && adding !== NEW ? message : null}
      {adding === NEW ? (
        <div className="flex flex-col gap-3 rounded-lg border border-neutral-300 p-3 dark:border-neutral-700">
          <label className="flex flex-col gap-1">
            <span className="font-medium">Name</span>
            <input
              className={field}
              value={name}
              autoComplete="off"
              aria-invalid={problem ? true : undefined}
              onChange={(event) => {
                setName(event.target.value);
                setProblem(null);
              }}
            />
          </label>
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 font-medium">Logged as</legend>
            {KINDS.map((option) => (
              <label key={option.value} className="flex min-h-[44px] items-center gap-3">
                <input
                  type="radio"
                  name={kindName}
                  className="size-5 accent-emerald-700"
                  checked={kind === option.value}
                  onChange={() => setKind(option.value)}
                />
                {option.label}
              </label>
            ))}
          </fieldset>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            The name and how it&apos;s logged keep its history together: use both again next time.
          </p>
          {problem ? message : null}
          <button type="button" className={`${buttonSecondary} self-start`} onClick={create}>
            {actionLabel ?? (replacing ? "Replace" : "Add new exercise")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
