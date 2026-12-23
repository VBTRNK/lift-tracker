"use client";

import { useRouter } from "next/navigation";
import { useId, useOptimistic, useTransition } from "react";
import { useMayMove } from "@/components/move-guard";
import type { ExerciseGroup } from "@/domain/lift-graph";
import { historyHref } from "@/lib/history-navigation";

/**
 * History's exercise picker (#21, ADR-015): choosing opens that exercise at
 * once. The URL owns the choice, so `selectedId` is what the select shows and
 * Back/Forward keep it right; only while a choice loads does it show that
 * choice instead of jumping back to the previous one.
 */
export function ExercisePicker({
  groups,
  selectedId,
}: {
  groups: readonly ExerciseGroup[];
  /** The exercise the page shows; "" for all workouts. */
  selectedId: string;
}) {
  const id = useId();
  const router = useRouter();
  const mayMove = useMayMove();
  const [pending, startTransition] = useTransition();
  const [shownId, showWhileLoading] = useOptimistic(selectedId);

  function choose(exercise: string) {
    if (!mayMove()) return;
    startTransition(() => {
      showWhileLoading(exercise);
      router.push(historyHref({ exercise }), { scroll: false });
    });
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium">
          Exercise
        </label>
        <span role="status" className="text-sm text-neutral-600 dark:text-neutral-400">
          {pending ? "Loading…" : ""}
        </span>
      </div>
      <select
        id={id}
        value={shownId}
        onChange={(event) => choose(event.target.value)}
        className="min-h-[44px] w-full rounded-md border border-neutral-400 bg-white px-2 focus-visible:outline-3 focus-visible:outline-emerald-500 dark:border-neutral-600 dark:bg-neutral-900"
      >
        <option value="">All workouts</option>
        {groups.map((group) => (
          <optgroup key={group.label} label={group.label}>
            {group.options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </div>
  );
}
