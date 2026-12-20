"use client";

import { useEffect } from "react";
import { restRemaining, TIMER_STEP_SEC, type DraftAction, type RestTimer } from "@/domain/draft";
import { formatClock } from "@/domain/format";

const barButton =
  "inline-flex min-h-[44px] w-full items-center justify-center rounded-lg border px-1 text-sm leading-tight font-semibold tabular-nums whitespace-nowrap focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 dark:focus-visible:outline-emerald-400";

const progressBar =
  "block h-3 w-full appearance-none overflow-hidden rounded-full border-0 bg-neutral-200 dark:bg-neutral-700 [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-neutral-200 dark:[&::-webkit-progress-bar]:bg-neutral-700 [&::-webkit-progress-value]:bg-emerald-700 dark:[&::-webkit-progress-value]:bg-emerald-400 [&::-moz-progress-bar]:bg-emerald-700 dark:[&::-moz-progress-bar]:bg-emerald-400";

/**
 * The rest timer, pinned to the bottom (§4 "Timer", #26, F15). It counts to
 * its stored deadline, so a locked screen or a reload shows the time that is
 * really left; nothing rings while the screen is locked. Its buttons stay in
 * fixed grid slots across every state and change only this rest; the
 * exercise's own rest is set on its card.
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
  const buttonTone = over
    ? "border-neutral-400 hover:bg-emerald-100 dark:border-neutral-500 dark:hover:bg-emerald-900"
    : "border-neutral-400 hover:bg-neutral-100 dark:border-neutral-500 dark:hover:bg-neutral-800";

  return (
    <div className="fixed inset-x-0 bottom-0 z-20 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <div
        role="region"
        aria-label="Rest timer"
        className={`mx-auto flex w-full max-w-xl flex-col gap-2 rounded-lg border px-2 py-2 shadow-lg ${
          over
            ? "border-emerald-600 bg-emerald-50 dark:border-emerald-700 dark:bg-emerald-950"
            : "border-neutral-300 bg-white dark:border-neutral-700 dark:bg-neutral-900"
        }`}
      >
        <div className="grid grid-cols-[minmax(0,1fr)_3.5rem_3.5rem_5.25rem] items-center gap-1">
          <div className="mr-1 flex h-14 min-w-0 flex-col justify-center">
            {over ? (
              <span
                role="timer"
                className="text-2xl leading-none font-bold text-emerald-800 dark:text-emerald-300"
              >
                Rest over
              </span>
            ) : (
              <>
                <span role="timer" className="text-4xl leading-none font-bold tabular-nums">
                  {formatClock(remaining)}
                </span>
                {timer.exercise_label ? (
                  <span className="truncate text-sm leading-5 text-neutral-700 dark:text-neutral-300">
                    {timer.exercise_label}
                  </span>
                ) : null}
              </>
            )}
          </div>
          <button
            type="button"
            className={`${barButton} ${buttonTone}`}
            aria-label={`This rest: ${TIMER_STEP_SEC} seconds less`}
            onClick={() => dispatch({ type: "timer_adjust", delta_sec: -TIMER_STEP_SEC })}
          >
            −{TIMER_STEP_SEC} s
          </button>
          <button
            type="button"
            className={`${barButton} ${buttonTone}`}
            aria-label={`This rest: ${TIMER_STEP_SEC} seconds more`}
            onClick={() => dispatch({ type: "timer_adjust", delta_sec: TIMER_STEP_SEC })}
          >
            +{TIMER_STEP_SEC} s
          </button>
          <button
            type="button"
            className={`${barButton} ${buttonTone}`}
            onClick={() => dispatch({ type: "timer_skip" })}
          >
            {over ? "Close" : "Skip rest"}
          </button>
        </div>
        <progress
          className={over ? `${progressBar} invisible` : progressBar}
          max={timer.duration_sec}
          value={Math.min(remaining, timer.duration_sec)}
          aria-hidden="true"
        />
      </div>
    </div>
  );
}
