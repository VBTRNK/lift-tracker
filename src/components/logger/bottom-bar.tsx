"use client";

import { useEffect } from "react";
import { restRemaining, TIMER_STEP_SEC, type DraftAction, type RestTimer } from "@/domain/draft";
import { formatClock } from "@/domain/format";
import { holdPhase, isActiveHoldStage, type HoldTimer } from "@/domain/hold-timer";

const barButton =
  "inline-flex min-h-[44px] w-full items-center justify-center rounded-lg border px-1 text-sm leading-tight font-semibold tabular-nums whitespace-nowrap focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 dark:focus-visible:outline-emerald-400";

const progressBase =
  "block h-3 w-full appearance-none overflow-hidden rounded-full border-0 bg-neutral-200 dark:bg-neutral-700 [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-neutral-200 dark:[&::-webkit-progress-bar]:bg-neutral-700";

const progressBar =
  `${progressBase} [&::-webkit-progress-value]:bg-emerald-700 dark:[&::-webkit-progress-value]:bg-emerald-400 [&::-moz-progress-bar]:bg-emerald-700 dark:[&::-moz-progress-bar]:bg-emerald-400`;

const pauseProgressBar =
  `${progressBase} [&::-webkit-progress-value]:bg-amber-600 dark:[&::-webkit-progress-value]:bg-amber-400 [&::-moz-progress-bar]:bg-amber-600 dark:[&::-moz-progress-bar]:bg-amber-400`;

const idleButtonTone =
  "border-neutral-400 hover:bg-neutral-100 dark:border-neutral-500 dark:hover:bg-neutral-800";
const emeraldButtonTone =
  "border-neutral-400 hover:bg-emerald-100 dark:border-neutral-500 dark:hover:bg-emerald-900";
const amberButtonTone =
  "border-neutral-400 hover:bg-amber-100 dark:border-neutral-500 dark:hover:bg-amber-900";

/**
 * The pinned bottom timer bar: rest timer (§4 "Timer", #26, F15) or timed-hold
 * countdown (#48). Rest counts to its stored deadline so a locked screen or
 * reload shows the time left, with buttons in fixed grid slots that change
 * only this rest (the exercise's own rest is set on its card). Rest and hold
 * never overlap: starting a hold is disabled while rest shows, and starting a
 * rest ends any hold.
 */
export function BottomBar({
  timer,
  hold,
  now,
  dispatch,
  onStopHold,
}: {
  timer: RestTimer | null;
  hold: HoldTimer | null;
  now: number;
  dispatch: (action: DraftAction) => void;
  onStopHold: () => void;
}) {
  const remaining = timer ? restRemaining(timer, now) : 0;
  const over = timer !== null && remaining <= 0;

  useEffect(() => {
    if (over && document.visibilityState === "visible") navigator.vibrate?.(200);
  }, [over]);

  if (timer) {
    const buttonTone = over ? emeraldButtonTone : idleButtonTone;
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

  if (!hold) return null;
  const phase = holdPhase(hold, now);
  if (phase.status === "done") return null;

  if (phase.status === "interrupted") {
    return (
      <div className="fixed inset-x-0 bottom-0 z-20 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        <div
          role="region"
          aria-label="Hold timer"
          className="mx-auto flex w-full max-w-xl flex-col gap-2 rounded-lg border border-amber-600 bg-amber-50 px-2 py-2 shadow-lg dark:border-amber-700 dark:bg-amber-950"
        >
          <div className="grid grid-cols-[minmax(0,1fr)_5.25rem] items-center gap-2">
            <div className="flex h-14 min-w-0 flex-col justify-center">
              <span
                role="status"
                className="text-2xl leading-none font-bold text-amber-800 dark:text-amber-300"
              >
                Interrupted
              </span>
              <span className="truncate text-sm leading-5 text-neutral-700 dark:text-neutral-300">
                {hold.exercise_label}
              </span>
            </div>
            <button
              type="button"
              className={`${barButton} ${amberButtonTone}`}
              onClick={onStopHold}
            >
              Close
            </button>
          </div>
          <progress className={`${progressBar} invisible`} max={1} value={0} aria-hidden="true" />
        </div>
      </div>
    );
  }

  const holding = isActiveHoldStage(phase.stage.kind);
  return (
    <div className="fixed inset-x-0 bottom-0 z-20 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <div
        role="region"
        aria-label="Hold timer"
        className={`mx-auto flex w-full max-w-xl flex-col gap-2 rounded-lg border px-2 py-2 shadow-lg ${
          holding
            ? "border-emerald-600 bg-emerald-50 dark:border-emerald-700 dark:bg-emerald-950"
            : "border-neutral-300 bg-white dark:border-neutral-700 dark:bg-neutral-900"
        }`}
      >
        <div className="grid grid-cols-[minmax(0,1fr)_5.25rem] items-center gap-2">
          <div className="flex h-14 min-w-0 flex-col justify-center">
            <div className="flex min-w-0 items-baseline gap-2.5">
              <span role="timer" className="shrink-0 text-4xl leading-none font-bold tabular-nums">
                {formatClock(phase.remaining_sec)}
              </span>
              <span
                className={`truncate text-lg leading-none font-semibold ${
                  holding
                    ? "text-emerald-800 dark:text-emerald-300"
                    : "text-amber-800 dark:text-amber-300"
                }`}
              >
                {phase.stage.label}
              </span>
            </div>
            <span className="truncate text-sm leading-5 text-neutral-700 dark:text-neutral-300">
              {hold.exercise_label}
            </span>
          </div>
          <button
            type="button"
            className={`${barButton} ${holding ? emeraldButtonTone : idleButtonTone}`}
            onClick={onStopHold}
          >
            Stop
          </button>
        </div>
        <progress
          className={holding ? progressBar : pauseProgressBar}
          max={phase.stage.duration_sec}
          value={Math.min(phase.remaining_sec, phase.stage.duration_sec)}
          aria-hidden="true"
        />
      </div>
    </div>
  );
}
