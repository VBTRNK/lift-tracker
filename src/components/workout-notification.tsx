"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useMayMove } from "@/components/move-guard";
import { useGo } from "@/components/offline-mode";
import { useSession } from "@/components/session-gate";
import { mutedText } from "@/components/styles";
import { Switch } from "@/components/ui";
import {
  nameOwner,
  onWorkoutReturn,
  startWorkoutNotification,
  subscribeSwitch,
  switchState,
  turnOff,
  turnOn,
} from "@/lib/workout-notification";

/** In the root layout: every page says what it is, also one without a workout (#31). */
export function WorkoutNotification() {
  useEffect(() => startWorkoutNotification(), []);
  return null;
}

/** Names the verified user whose workout the notification is about, on Home, the logger and Settings. */
export function WorkoutOwner({ userId }: { userId: string }) {
  const { id } = useSession();
  useEffect(() => (id === null ? undefined : nameOwner({ userId, sessionId: id })), [id, userId]);
  return null;
}

/**
 * Carries out a tap on the notification, inside the session gate of every
 * owner page: to the workout, behind the same guard as any other move. `here`:
 * the logger is on screen already, so nothing happens.
 */
export function WorkoutReturn({ here = false }: { here?: boolean }) {
  const { id } = useSession();
  const mayMove = useMayMove();
  const go = useGo();
  useEffect(() => {
    if (id === null) return;
    return onWorkoutReturn(id, () => {
      if (!here && mayMove("/workout")) go.push("/workout");
    });
  }, [go, here, id, mayMove]);
  return null;
}

/** A line of Settings. Off until the owner turns it on; only then does Android ask (#31). */
export function NotificationSwitch({ userId }: { userId: string }) {
  const session = useSession();
  const state = useSyncExternalStore(subscribeSwitch, switchState, () => "off" as const);
  if (state === "none") return null;
  return (
    <div className="flex min-h-[58px] items-center justify-between gap-3 border-b border-line">
      <WorkoutOwner userId={userId} />
      <div>
        <p>Workout notification</p>
        {state === "blocked" ? <p className={mutedText}>Blocked in Android&apos;s settings.</p> : null}
      </div>
      <Switch
        label="Workout notification"
        checked={state === "on"}
        disabled={state === "blocked"}
        onToggle={() => {
          if (session.ended()) return;
          if (state === "on") turnOff();
          else void turnOn();
        }}
      />
    </div>
  );
}
