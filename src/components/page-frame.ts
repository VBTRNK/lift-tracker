// The frame and tabs the live pages (page-shell.tsx) and `/offline` share.

import type { IconName } from "@/components/icon";

export type PrimaryTab = "home" | "history" | "progress" | "weight";

export const TABS: readonly { id: PrimaryTab; href: string; label: string; pending: string; icon: IconName }[] = [
  { id: "home", href: "/", label: "Home", pending: "Home…", icon: "home" },
  { id: "history", href: "/history", label: "History", pending: "History…", icon: "history" },
  { id: "progress", href: "/progress", label: "Progress", pending: "Progress…", icon: "progress" },
  { id: "weight", href: "/weight", label: "Weight", pending: "Weight…", icon: "weight" },
];

/**
 * Its room below keeps the last line clear of the pinned tabs. `relative`, so
 * a page's content can put a control in the header (the day on `/weight`).
 */
export const shellFrame =
  "relative mx-auto flex w-full max-w-xl flex-col gap-6 px-4 pb-[calc(6.5rem+env(safe-area-inset-bottom))]";
/** Home's single-screen frame (live and `/offline`): owns viewport height once, no `gap-6` (ADR-014). */
export const homeFrame =
  "relative mx-auto flex min-h-dvh w-full max-w-xl flex-col px-4 pb-[calc(72px+0.75rem+env(safe-area-inset-bottom))]";
export const pageHeader = "flex min-h-[62px] items-center justify-between gap-3";
export const homeHeader = "flex min-h-[48px] shrink-0 items-center justify-between gap-3";
export const pageTitle = "min-w-0 text-title font-extrabold tracking-[-0.02em] wrap-anywhere";
/** Home's title, the date: small, because the workout below it is the large one. */
export const pageDate = "min-w-0 text-control font-bold";
/** The title of a page one step below a tab. */
export const pageSubtitle = "min-w-0 text-subtitle font-extrabold tracking-[-0.01em] wrap-anywhere";

export const tabBar =
  "on-dark fixed inset-x-0 bottom-0 z-20 grid auto-cols-fr grid-flow-col bg-bar pb-[env(safe-area-inset-bottom)] text-on-bar";

export function tabClass(active: boolean): string {
  return `flex h-[72px] flex-col items-center justify-center gap-[5px] text-small focus-visible:-outline-offset-4 ${
    active ? "bg-on-bar font-bold text-bar-active [--focus:var(--bar-active)]" : "font-medium"
  }`;
}

export const tabStroke = (active: boolean): number => (active ? 2.4 : 1.9);
