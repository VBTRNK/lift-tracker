"use client";

import { useEffect, type ReactNode } from "react";
import { restRemaining, TIMER_STEP_SEC, type RestTimer } from "@/domain/draft";
import { formatClock } from "@/domain/format";
import { holdPhase, isActiveHoldStage, type HoldTimer } from "@/domain/hold-timer";

const barButton =
  "inline-flex h-11 w-full items-center @min-[22rem]:h-14 justify-center px-1 leading-tight font-bold tabular-nums whitespace-nowrap";

const progressBar =
  "block h-1.5 w-full appearance-none overflow-hidden border-0 bg-bar-track [&::-webkit-progress-bar]:bg-bar-track";
const progressTone = "[&::-moz-progress-bar]:bg-on-bar [&::-webkit-progress-value]:bg-on-bar";
const pauseTone = "[&::-moz-progress-bar]:bg-bar-muted [&::-webkit-progress-value]:bg-bar-muted";

/**
 * Black while it counts, red when it needs the owner. With large text the
 * buttons go under the countdown, so it and the hold's stage have their room.
 */
function Bar({ label, now = false, children }: { label: string; now?: boolean; children: ReactNode }) {
  return (
    <div
      role="region"
      aria-label={label}
      className={`on-dark fixed inset-x-0 bottom-0 z-20 pb-[env(safe-area-inset-bottom)] ${now ? "bg-now text-on-now" : "bg-bar text-on-bar"}`}
    >
      <div className="mx-auto w-full max-w-xl px-4">
        <div className="@container flex min-h-28 flex-col gap-4 pt-[18px] pb-4">{children}</div>
      </div>
    </div>
  );
}

const holdGrid = "grid items-center gap-x-2 gap-y-1 @min-[22rem]:grid-cols-[minmax(0,1fr)_5.25rem]";

/** The big line and the exercise under it. */
const countdown = "-mt-1 mb-1 shrink-0 text-countdown font-extrabold tracking-[-0.02em] tabular-nums";
const alarm = "text-notice font-extrabold tracking-[-0.01em]";
const exerciseLine = "truncate text-meta";

/**
 * The pinned bottom timer bar: rest timer (§4 "Timer", #26, F15) or timed-hold
 * countdown (#48). Rest counts to its stored deadline so a locked screen or
 * reload shows the time left, with buttons in fixed grid slots that change
 * only this rest; the exercise's own rest is set on its card (#90). Rest and
 * hold never overlap: starting a hold is disabled while rest shows, and
 * starting a rest ends any hold.
 */
export function BottomBar({
  timer,
  hold,
  now,
  onAdjust,
  onSkip,
  onStopHold,
}: {
  timer: RestTimer | null;
  hold: HoldTimer | null;
  now: number;
  onAdjust: (seconds: number) => void;
  onSkip: () => void;
  onStopHold: () => void;
}) {
  const remaining = timer ? restRemaining(timer, now) : 0;
  const over = timer !== null && remaining <= 0;

  useEffect(() => {
    if (over && document.visibilityState === "visible") navigator.vibrate?.(200);
  }, [over]);

  if (timer) {
    const button = `${barButton} ${over ? "bg-now-button" : "bg-bar-button"}`;
    return (
      <Bar label="Rest timer" now={over}>
        <div className="grid grid-cols-[1fr_1fr_1.5fr] items-center gap-1 @min-[22rem]:grid-cols-[minmax(0,1fr)_3.5rem_3.5rem_5.25rem]">
          <div className="col-span-3 flex h-14 min-w-0 flex-col justify-center @min-[22rem]:col-span-1 @min-[22rem]:mr-1">
            {over ? (
              <span role="timer" className={alarm}>
                Rest over
              </span>
            ) : (
              <>
                <span role="timer" className={countdown}>
                  {formatClock(remaining)}
                </span>
                {timer.exercise_label ? (
                  <span className={`${exerciseLine} text-bar-muted`}>{timer.exercise_label}</span>
                ) : null}
              </>
            )}
          </div>
          <button
            type="button"
            className={button}
            aria-label={`Rest: ${TIMER_STEP_SEC} seconds less`}
            onClick={() => onAdjust(-TIMER_STEP_SEC)}
          >
            −{TIMER_STEP_SEC} s
          </button>
          <button
            type="button"
            className={button}
            aria-label={`Rest: ${TIMER_STEP_SEC} seconds more`}
            onClick={() => onAdjust(TIMER_STEP_SEC)}
          >
            +{TIMER_STEP_SEC} s
          </button>
          <button type="button" className={button} onClick={onSkip}>
            {over ? "Close" : "Skip rest"}
          </button>
        </div>
        <progress
          className={`${progressBar} ${progressTone} ${over ? "invisible" : ""}`}
          max={timer.duration_sec}
          value={Math.min(remaining, timer.duration_sec)}
          aria-hidden="true"
        />
      </Bar>
    );
  }

  if (!hold) return null;
  const phase = holdPhase(hold, now);
  if (phase.status === "done") return null;

  if (phase.status === "interrupted") {
    return (
      <Bar label="Hold timer" now>
        <div className={holdGrid}>
          <div className="flex h-14 min-w-0 flex-col justify-center gap-1">
            <span role="status" className={alarm}>
              Interrupted
            </span>
            <span className={exerciseLine}>{hold.exercise_label}</span>
          </div>
          <button type="button" className={`${barButton} bg-now-button`} onClick={onStopHold}>
            Close
          </button>
        </div>
      </Bar>
    );
  }

  return (
    <Bar label="Hold timer">
      <div className={holdGrid}>
        <div className="flex h-14 min-w-0 flex-col justify-center">
          <div className="flex min-w-0 items-baseline gap-2.5">
            <span role="timer" className={countdown}>
              {formatClock(phase.remaining_sec)}
            </span>
            <span className="truncate text-heading font-bold">{phase.stage.label}</span>
          </div>
          <span className={`${exerciseLine} text-bar-muted`}>{hold.exercise_label}</span>
        </div>
        <button type="button" className={`${barButton} bg-bar-button`} onClick={onStopHold}>
          Stop
        </button>
      </div>
      <progress
        className={`${progressBar} ${isActiveHoldStage(phase.stage.kind) ? progressTone : pauseTone}`}
        max={phase.stage.duration_sec}
        value={Math.min(phase.remaining_sec, phase.stage.duration_sec)}
        aria-hidden="true"
      />
    </Bar>
  );
}
