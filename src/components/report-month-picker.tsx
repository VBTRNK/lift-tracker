"use client";

import { useRouter } from "next/navigation";
import { useId, useOptimistic, useTransition } from "react";
import { useMayMove } from "@/components/move-guard";
import { reportHref } from "@/lib/history-navigation";

export interface ReportMonthOption {
  value: string;
  label: string;
}

const navButton =
  "inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-neutral-400 px-3 text-sm font-medium whitespace-nowrap hover:bg-neutral-100 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:hover:bg-transparent dark:border-neutral-600 dark:hover:bg-neutral-800 dark:focus-visible:outline-emerald-400 dark:aria-disabled:hover:bg-transparent";

/**
 * URL-backed month switcher for `/history/report?month=YYYY-MM` (#50, W4-18):
 * `← Prev`, native `<select>`, and `Next →` (`>= 44 px`, zero inline styles).
 * Keeping `month` in the URL ensures pressing Back from any workout or
 * exercise link returns to the exact month inspected.
 */
export function ReportMonthPicker({
  selectedMonth,
  prevMonth,
  nextMonth,
  options,
}: {
  selectedMonth: string;
  prevMonth: string | null;
  nextMonth: string | null;
  options: readonly ReportMonthOption[];
}) {
  const id = useId();
  const router = useRouter();
  const mayMove = useMayMove();
  const [pending, startTransition] = useTransition();
  const [shownMonth, showWhileLoading] = useOptimistic(selectedMonth);

  function go(month: string) {
    if (month === selectedMonth) return;
    if (!mayMove()) return;
    startTransition(() => {
      showWhileLoading(month);
      router.push(reportHref(month));
    });
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label="Previous month"
          aria-disabled={prevMonth === null || undefined}
          onClick={() => {
            if (prevMonth) go(prevMonth);
          }}
          className={navButton}
        >
          ← Prev
        </button>
        <label htmlFor={id} className="sr-only">
          Month
        </label>
        <select
          id={id}
          value={shownMonth}
          onChange={(event) => go(event.target.value)}
          className="min-h-[44px] min-w-0 flex-1 rounded-md border border-neutral-400 bg-white px-2 text-sm font-medium focus-visible:outline-3 focus-visible:outline-emerald-500 dark:border-neutral-600 dark:bg-neutral-900"
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-label="Next month"
          aria-disabled={nextMonth === null || undefined}
          onClick={() => {
            if (nextMonth) go(nextMonth);
          }}
          className={navButton}
        >
          Next →
        </button>
      </div>
      {pending ? (
        <p role="status" className="text-xs text-neutral-600 dark:text-neutral-400">
          Loading…
        </p>
      ) : null}
    </div>
  );
}
