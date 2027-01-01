// What the notification during a workout says (#31, ADR-013). Pure: the page
// reads the draft, and public/sw.js shows the result.

import type { LocalDraft } from "./draft.ts";

export interface NotificationText {
  title: string;
  body: string;
}

/** "18:05", or "18:42:30" with seconds, in the phone's own time zone. */
export function clock(at: number, seconds: boolean, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    ...(seconds ? { second: "2-digit" } : {}),
    hourCycle: "h23",
    timeZone,
  }).format(at);
}

/**
 * The notification for this draft at `now`, or null: no workout, a frozen
 * finish, or a start time that can't be read. It compares `now` with the
 * rest's end itself, so what it says never depends on a timer having run.
 * Times are in the phone's own time zone, like the clock beside them.
 */
export function notificationFor(draft: LocalDraft | null, now: number, timeZone?: string): NotificationText | null {
  if (!draft || draft.submission) return null;
  const started = Date.parse(draft.started_at);
  if (Number.isNaN(started)) return null;
  const title = draft.title.trim() || "Workout";
  if (!draft.timer) return { title, body: `Started ${clock(started, false, timeZone)}` };
  const { ends_at } = draft.timer;
  if (now >= ends_at) return { title, body: "Rest over" };
  // Up to a whole second, as the bar counts it.
  return { title, body: `Rest until ${clock(Math.ceil(ends_at / 1000) * 1000, true, timeZone)}` };
}
