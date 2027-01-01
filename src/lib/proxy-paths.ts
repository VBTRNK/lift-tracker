// Static asset paths that skip Supabase session refresh in src/proxy.ts
// (ADR-002, ADR-009). Free of Next.js imports so unit tests load this file
// directly with `node --test` (ADR-011).

const SESSION_REFRESH_SKIP_PATHS: ReadonlySet<string> = new Set([
  "/sw.js",
  "/manifest.webmanifest",
  "/favicon.ico",
]);

/**
 * Whether `src/proxy.ts` skips `updateSession()` for this request pathname.
 * These static assets are fetched beside page loads or without credentials, so
 * refreshing the session on them adds extra Auth traffic and can race with the
 * page load. `config.matcher` stays unchanged, so every response (including
 * 404s under `/icons/`) still gets the CSP and `Cache-Control: private, no-store`.
 */
export function shouldSkipSessionRefresh(pathname: string): boolean {
  return SESSION_REFRESH_SKIP_PATHS.has(pathname) || pathname.startsWith("/icons/");
}
