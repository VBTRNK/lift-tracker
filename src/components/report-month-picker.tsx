"use client";

import { useRouter } from "next/navigation";
import { useId, useOptimistic, useTransition } from "react";
import { Icon } from "@/components/icon";
import { useMayMove } from "@/components/move-guard";
import { buttonSecondary, field } from "@/components/styles";
import { reportHref } from "@/lib/history-navigation";

export interface ReportMonthOption {
  value: string;
  label: string;
}

const navButton = `${buttonSecondary} shrink-0 gap-1.5 text-meta whitespace-nowrap aria-disabled:opacity-55`;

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
          <Icon name="back" className="size-5" />
          Prev
        </button>
        <label htmlFor={id} className="sr-only">
          Month
        </label>
        <select
          id={id}
          value={shownMonth}
          onChange={(event) => go(event.target.value)}
          className={`${field} min-w-0 flex-1 text-meta font-semibold`}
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
          Next
          <Icon name="forward" className="size-5" />
        </button>
      </div>
      {pending ? (
        <p role="status" className="text-small text-muted">
          Loading…
        </p>
      ) : null}
    </div>
  );
}
