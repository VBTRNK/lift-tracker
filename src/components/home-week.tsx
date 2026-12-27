"use client";

import { useSyncExternalStore } from "react";
import { localDate } from "@/domain/attendance";
import { formatToday } from "@/domain/format";
import { dayText, weekDays, type WeekWorkout } from "@/domain/home";

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function subscribeDay(listener: () => void): () => void {
  const timer = window.setInterval(listener, 60_000);
  document.addEventListener("visibilitychange", listener);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", listener);
  };
}

/**
 * Today in Amsterdam, YYYY-MM-DD. It follows the clock, because the installed
 * app can stay open overnight. `rendered` is the server's day, for hydration.
 */
export function useToday<T extends string | null>(rendered: T): string | T {
  return useSyncExternalStore<string | T>(
    subscribeDay,
    () => localDate(new Date()),
    () => rendered,
  );
}

/** Home's title. "Home" only on a loading screen whose script hasn't run. */
export function HomeDate({ rendered }: { rendered: string | null }) {
  const today = useToday(rendered);
  return today === null ? "Home" : formatToday(today);
}

const square = "flex size-7.5 items-center justify-center font-bold";

/** Monday to Sunday: black is done, the red outline is today. */
export function HomeWeek({
  workouts,
  rendered,
  draft = null,
}: {
  workouts: readonly WeekWorkout[];
  rendered: string;
  /** The letter of a workout in progress that started today. */
  draft?: string | null;
}) {
  const today = useToday(rendered);
  return (
    <ol
      aria-label="This week"
      className="grid grid-cols-7 justify-items-center border-t-3 border-b border-t-ink border-b-line pt-2.5 pb-3"
    >
      {weekDays(workouts, today).map((day, i) => {
        const { date, letter, when } = day;
        const isToday = when === "today";
        const busy = isToday ? draft : null;
        return (
          <li key={date} aria-current={isToday ? "date" : undefined} className="flex flex-col items-center gap-1.5">
            <span className={`text-meta font-semibold ${isToday ? "text-now-text" : "text-muted"}`}>
              <span aria-hidden="true">{WEEKDAYS[i][0]}</span>
              <span className="sr-only">
                {WEEKDAYS[i]}: {dayText(day, busy)}
              </span>
            </span>
            {letter !== null && busy === null ? (
              <span aria-hidden="true" className={`${square} bg-ink text-paper`}>
                {letter}
              </span>
            ) : isToday ? (
              <span aria-hidden="true" className={`${square} border-2 border-now text-now-text`}>
                {busy}
              </span>
            ) : (
              <span className={`h-7.5 w-px ${when === "past" ? "bg-muted" : ""}`} />
            )}
          </li>
        );
      })}
    </ol>
  );
}
