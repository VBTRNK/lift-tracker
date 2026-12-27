// What `/offline#<path>` shows (ADR-013). The path comes from the address, so
// only the app's own known pages are accepted from it.

export interface OfflineView {
  /** `none`: a page that needs signal. */
  view: "home" | "workout" | "none";
  /** The live page Retry opens. */
  path: string;
}

const LIVE_ONLY: ReadonlySet<string> = new Set([
  "/history",
  "/history/edit",
  "/history/report",
  "/progress",
  "/progress/lift",
  "/routines",
  "/settings",
  "/weight",
]);

export function offlineView(hash: string): OfflineView {
  const wanted = hash.replace(/^#/, "") || "/";
  const base = "https://app.invalid";
  const url = URL.canParse(wanted, base) ? new URL(wanted, base) : null;
  if (!wanted.startsWith("/") || url?.origin !== base) return { view: "none", path: "/" };
  if (url.pathname === "/") return { view: "home", path: "/" };
  if (url.pathname === "/workout") return { view: "workout", path: "/workout" };
  return { view: "none", path: LIVE_ONLY.has(url.pathname) ? url.pathname + url.search : "/" };
}
