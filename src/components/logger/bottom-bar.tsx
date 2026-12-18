"use client";

import { useEffect } from "react";
import { restRemaining, TIMER_STEP_SEC, type DraftAction, type RestTimer } from "@/domain/draft";
import { formatClock } from "@/domain/format";

const barButton =
  "inline-flex min-h-[44px] min-w-[52px] items-center justify-center rounded-lg border border-neutral-400 px-2 text-sm leading-tight font-semibold tabular-nums focus-visible:outline-3 focus-visible:outline-emerald-500 dark:border-neutral-500";

/**
 * The rest timer, pinned to the bottom (§4 "Timer"). It counts to its
 * stored deadline, so a locked screen or a reload shows the time that is
 * really left; nothing rings while the screen is locked. Its buttons change
 * only this rest; the exercise's own rest is set on its card.
 */
export function BottomBar({
  timer,
  now,
  dispatch,
}: {
  timer: RestTimer | null;
  now: number;
  dispatch: (action: DraftAction) => void;
}) {
  const remaining = timer ? restRemaining(timer, now) : 0;
  const over = timer !== null && remaining <= 0;

  useEffect(() => {
    if (over && document.visibilityState === "visible") navigator.vibrate?.(200);
  }, [over]);

  if (!timer) return null;
  const after = timer.exercise_label ? ` after ${timer.exercise_label}` : "";
  return (
    <div className="fixed inset-x-0 bottom-0 z-20 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <div
        role="region"
        aria-label="Rest timer"
        className="mx-auto flex w-full max-w-xl flex-col gap-1 rounded-lg border border-neutral-300 bg-white px-2 py-1.5 shadow-lg dark:border-neutral-700 dark:bg-neutral-900"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <p className="min-w-0 grow basis-40 truncate leading-tight">
            <span role="timer" className="text-xl font-semibold tabular-nums">
              {over ? "Rest over" : formatClock(remaining)}
            </span>{" "}
            <span className="text-sm text-neutral-700 dark:text-neutral-300">rest{after}</span>
          </p>
          <span className="grid grow grid-cols-[auto_auto_minmax(0,1fr)] gap-1 [&>button:not(:last-child)]:whitespace-nowrap">
            <button
              type="button"
              className={barButton}
              aria-label={`This rest: ${TIMER_STEP_SEC} seconds less`}
              onClick={() => dispatch({ type: "timer_adjust", delta_sec: -TIMER_STEP_SEC })}
            >
              −{TIMER_STEP_SEC} s
            </button>
            <button
              type="button"
              className={barButton}
              aria-label={`This rest: ${TIMER_STEP_SEC} seconds more`}
              onClick={() => dispatch({ type: "timer_adjust", delta_sec: TIMER_STEP_SEC })}
            >
              +{TIMER_STEP_SEC} s
            </button>
            <button type="button" className={barButton} onClick={() => dispatch({ type: "timer_skip" })}>
              {over ? "Close" : "Skip rest"}
            </button>
          </span>
        </div>
        <progress
          className="h-1.5 w-full accent-emerald-700"
          max={timer.duration_sec}
          value={Math.min(remaining, timer.duration_sec)}
          aria-hidden="true"
        />
      </div>
    </div>
  );
}
