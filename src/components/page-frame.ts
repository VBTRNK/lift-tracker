// The frame and tabs the live pages (page-shell.tsx) and `/offline` share.

export type PrimaryTab = "home" | "history" | "weight";

export const TABS: readonly { id: PrimaryTab; href: string; label: string; pending: string }[] = [
  { id: "home", href: "/", label: "Home", pending: "Home…" },
  { id: "history", href: "/history", label: "History", pending: "History…" },
  { id: "weight", href: "/weight", label: "Weight", pending: "Weight…" },
];

export const shellFrame = "mx-auto flex w-full max-w-xl flex-col gap-6 px-3 pt-4 pb-16";

const tabBase =
  "inline-flex min-h-[44px] items-center justify-center rounded-lg px-3 text-base focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 dark:focus-visible:outline-emerald-400";
const tabActive =
  "border-2 border-emerald-700 bg-emerald-50 font-semibold text-emerald-950 dark:border-emerald-400 dark:bg-emerald-950 dark:text-emerald-100";
const tabInactive =
  "border border-neutral-400 font-medium hover:bg-neutral-100 dark:border-neutral-600 dark:hover:bg-neutral-800";

export function tabClass(active: boolean): string {
  return `${tabBase} ${active ? tabActive : tabInactive}`;
}
