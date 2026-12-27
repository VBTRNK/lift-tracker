"use client";

import { useRouter } from "next/navigation";
import {
  useEffect,
  useOptimistic,
  useSyncExternalStore,
  useTransition,
  type ReactNode,
} from "react";
import { Icon } from "@/components/icon";
import { useMayMove } from "@/components/move-guard";
import { pageSubtitle } from "@/components/page-frame";
import { iconButton } from "@/components/styles";
import { reportHref } from "@/lib/history-navigation";

export interface ReportMonthOption {
  value: string;
  /** Full month and year for the `<select>` list (4d). */
  label: string;
  /** Title text: omits the current year, includes earlier years (4d). */
  headingLabel: string;
}

export interface ReportMonthTarget {
  value: string;
  label: string;
}

// Tiny store connecting the header picker (`gatedHeader`) with the report body
// (`ReportPendingBody`) so a slow month switch shows a visible "Loading…" bar
// and dims the outgoing month's figures until the new month arrives (B1).
let reportPending = false;
const pendingListeners = new Set<() => void>();

function setReportPending(next: boolean) {
  if (reportPending === next) return;
  reportPending = next;
  for (const listener of pendingListeners) listener();
}

function subscribeReportPending(listener: () => void) {
  pendingListeners.add(listener);
  return () => {
    pendingListeners.delete(listener);
  };
}

function useReportPending(): boolean {
  return useSyncExternalStore(
    subscribeReportPending,
    () => reportPending,
    () => false,
  );
}

/**
 * Wraps the report body on `/history/report`: while another month is loading,
 * shows a visible `Loading…` status directly above the top rule and dims the
 * outgoing month's figures with `aria-busy` so they never read as the new month.
 */
export function ReportPendingBody({ children }: { children: ReactNode }) {
  const pending = useReportPending();
  return (
    <div aria-busy={pending || undefined} className="flex flex-col">
      {pending ? (
        <p role="status" className="pb-3 text-meta text-muted">
          Loading…
        </p>
      ) : null}
      <div className={pending ? "flex flex-col opacity-40" : "flex flex-col"}>{children}</div>
    </div>
  );
}

/**
 * URL-backed month switcher in `/history/report`'s header (#50, #85, 4d):
 * the month in the `<h1>` opens the native `<select>` list (always with year),
 * while `‹` and `›` step one month back or forward (`>= 44 px`, zero inline
 * styles). Uses `aria-disabled` on boundary steppers so keyboard focus is never
 * dropped to `<body>`. Keeping `month` in the URL preserves the inspected month
 * across Back navigation from workout and lift links.
 */
export function ReportMonthPicker({
  selectedMonth,
  prevMonth,
  nextMonth,
  options,
}: {
  selectedMonth: string;
  prevMonth: ReportMonthTarget | null;
  nextMonth: ReportMonthTarget | null;
  options: readonly ReportMonthOption[];
}) {
  const router = useRouter();
  const mayMove = useMayMove();
  const [pending, startTransition] = useTransition();
  const [shownMonth, showWhileLoading] = useOptimistic(selectedMonth);

  useEffect(() => {
    setReportPending(pending);
    return () => setReportPending(false);
  }, [pending]);

  const currentOption = options.find((option) => option.value === shownMonth);
  const displayLabel = currentOption?.headingLabel ?? shownMonth;

  function go(month: string) {
    if (month === selectedMonth) return;
    if (!mayMove()) return;
    startTransition(() => {
      showWhileLoading(month);
      router.push(reportHref(month));
    });
  }

  return (
    <>
      <h1 className={`${pageSubtitle} flex-1`}>
        <span className="relative inline-flex min-h-[44px] min-w-[44px] max-w-full items-center gap-1.5 outline-offset-2 outline-ink has-[:focus-visible]:outline-3">
          <span aria-hidden="true" className="truncate">
            {displayLabel}
          </span>
          <Icon name="open" className="size-[18px]" strokeWidth={2.4} />
          <select
            aria-label={`${displayLabel}, choose a month`}
            value={shownMonth}
            onChange={(event) => go(event.target.value)}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
          >
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </span>
      </h1>
      <div className="-mr-2.5 flex shrink-0 items-center">
        <button
          type="button"
          aria-label={prevMonth ? `Previous month, ${prevMonth.label}` : "Previous month"}
          aria-disabled={prevMonth === null || undefined}
          onClick={() => {
            if (prevMonth) go(prevMonth.value);
          }}
          className={iconButton}
        >
          <Icon name="prev" className="size-6" strokeWidth={2} />
        </button>
        <button
          type="button"
          aria-label={nextMonth ? `Next month, ${nextMonth.label}` : "Next month"}
          aria-disabled={nextMonth === null || undefined}
          onClick={() => {
            if (nextMonth) go(nextMonth.value);
          }}
          className={iconButton}
        >
          <Icon name="next" className="size-6" strokeWidth={2} />
        </button>
      </div>
    </>
  );
}
