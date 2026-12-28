"use client";

import { useEffect, type ReactNode } from "react";
import { restRemaining, TIMER_STEP_SEC, type RestTimer } from "@/domain/draft";
import { formatClock } from "@/domain/format";
import { HOLD_PREP_SEC, holdPhase, type HoldTimer } from "@/domain/hold-timer";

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
const holdGridOfTwo =
  "grid grid-cols-2 items-center gap-x-1 gap-y-1 @min-[22rem]:grid-cols-[minmax(0,1fr)_5.25rem_5.25rem]";

/** What the buttons on a hold's bar do. `cancel` never saves. */
export type HoldTap = "cancel" | "stop" | "side_2";

/** The big line and the exercise under it. */
const countdown = "-mt-1 mb-1 shrink-0 text-countdown font-extrabold tracking-[-0.02em] tabular-nums";
const alarm = "text-notice font-extrabold tracking-[-0.01em]";
const exerciseLine = "truncate text-meta";

/** A hold's time with what it is beside it. */
function BigLine({ role, time, label }: { role: "timer" | "status"; time: string; label: string }) {
  return (
    <div className="flex min-w-0 items-baseline gap-2.5">
      <span role={role} className={countdown}>
        {time}
      </span>
      <span className="truncate text-heading font-bold">{label}</span>
    </div>
  );
}

/**
 * The pinned bottom timer bar: rest timer (§4 "Timer", #26, F15) or timed hold
 * (#48, #91). Rest counts to its stored deadline so a locked screen or reload
 * shows the time left, with buttons in fixed grid slots that change only this
 * rest; the exercise's own rest is set on its card (#90). A hold counts down,
 * then up, and waits for its taps. Rest and hold never overlap: starting a
 * hold is disabled while rest shows, and starting a rest ends any hold.
 */
export function BottomBar({
  timer,
  hold,
  now,
  onAdjust,
  onSkip,
  onHold,
}: {
  timer: RestTimer | null;
  hold: HoldTimer | null;
  now: number;
  onAdjust: (seconds: number) => void;
  onSkip: () => void;
  onHold: (tap: HoldTap) => void;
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
  /** Red once the phone waits for the owner: past the set time, between the sides, interrupted (ADR-016). */
  const waits = phase.status !== "prep" && phase.status !== "countdown";
  const button = `${barButton} ${waits ? "bg-now-button" : "bg-bar-button"}`;
  const exercise = <span className={`${exerciseLine} ${waits ? "" : "text-bar-muted"}`}>{hold.exercise_label}</span>;
  const cancel = (text: "Cancel" | "Close") => (
    <button type="button" className={button} onClick={() => onHold("cancel")}>
      {text}
    </button>
  );

  if (phase.status === "waiting" || phase.status === "interrupted") {
    const goesOn = hold.side_1_sec !== null;
    return (
      <Bar label="Hold timer" now>
        <div className={goesOn ? holdGridOfTwo : holdGrid}>
          {phase.status === "waiting" ? (
            <div className="col-span-2 flex h-14 min-w-0 flex-col justify-center @min-[22rem]:col-span-1">
              <BigLine role="status" time={formatClock(phase.side_1_sec)} label="Side 1" />
              {exercise}
            </div>
          ) : (
            <div
              className={`flex h-14 min-w-0 flex-col justify-center gap-1 ${goesOn ? "col-span-2 @min-[22rem]:col-span-1" : ""}`}
            >
              <span role="status" className={alarm}>
                Interrupted
              </span>
              {exercise}
            </div>
          )}
          {cancel(goesOn ? "Cancel" : "Close")}
          {goesOn ? (
            <button type="button" className={button} aria-label="Start side 2" onClick={() => onHold("side_2")}>
              Side 2
            </button>
          ) : null}
        </div>
      </Bar>
    );
  }

  const side = hold.timing !== "per_side" ? "Hold" : hold.side_1_sec === null ? "Side 1" : "Side 2";
  const time =
    phase.status === "overtime" ? `+${formatClock(phase.over_sec)}` : formatClock(phase.left_sec);
  return (
    <Bar label="Hold timer" now={waits}>
      <div className={holdGrid}>
        <div className="flex h-14 min-w-0 flex-col justify-center">
          <BigLine role="timer" time={time} label={phase.status === "prep" ? "Get ready" : side} />
          {exercise}
        </div>
        {phase.status === "prep" ? (
          cancel("Cancel")
        ) : (
          <button type="button" className={button} onClick={() => onHold("stop")}>
            Stop
          </button>
        )}
      </div>
      <progress
        className={`${progressBar} ${phase.status === "prep" ? pauseTone : progressTone} ${phase.status === "overtime" ? "invisible" : ""}`}
        max={phase.status === "prep" ? HOLD_PREP_SEC : hold.duration_sec}
        value={phase.status === "prep" ? phase.left_sec : phase.status === "countdown" ? phase.exact_left_sec : 0}
        aria-hidden="true"
      />
    </Bar>
  );
}
