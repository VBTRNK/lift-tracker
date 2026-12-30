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

/**
 * Monday to Sunday dated punchcard (ADR-015): done cells invert to ink with
 * paper text (and a red inset ring only when today is also done), open/active
 * today uses red text and a red inset ring, past rest days carry a diagonal
 * hatch, and coming days stay plain paper.
 */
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
      className="grid shrink-0 grid-cols-7 divide-x divide-line border-2 border-ink"
    >
      {weekDays(workouts, today).map((day, i) => {
        const isToday = day.when === "today";
        const busy = isToday ? draft : null;
        const isDone = day.letter !== null && busy === null;

        const cellClass = isDone
          ? `bg-ink text-paper${isToday ? " inset-ring-2 inset-ring-now" : ""}`
          : isToday
            ? "bg-paper text-now-text inset-ring-2 inset-ring-now"
            : day.when === "past"
              ? "rest-hatch text-muted"
              : "bg-paper text-muted";

        const numClass = isDone ? "opacity-75" : "";

        return (
          <li
            key={day.date}
            aria-current={isToday ? "date" : undefined}
            className={`flex h-12 flex-col justify-between px-1.5 py-1 ${cellClass}`}
          >
            <span className="sr-only">
              {WEEKDAYS[i]} {day.day}: {dayText(day, busy)}
            </span>
            <span
              aria-hidden="true"
              className="flex items-baseline justify-between gap-0.5 text-small leading-none tabular-nums"
            >
              <span className="font-extrabold">{WEEKDAYS[i][0]}</span>
              <span className={`font-normal ${numClass}`}>{day.day}</span>
            </span>
            {isDone ? (
              <span aria-hidden="true" className="self-end text-base leading-none font-extrabold">
                {day.letter}
              </span>
            ) : isToday ? (
              <span aria-hidden="true" className="self-end text-base leading-none font-extrabold">
                {busy ?? "·"}
              </span>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
