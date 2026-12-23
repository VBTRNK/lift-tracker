// Auth cookie hygiene (ADR-009), as VBTRNK/tfh-admin `src/lib/supabase/cookies.ts`.
// Relative imports only: unit tests load this file with `node --test` (ADR-011).
import type { CookieOptions } from "@supabase/ssr";

/**
 * Whether Set-Cookie headers carry the Secure attribute: always on Vercel or
 * behind any HTTPS terminator; never on plain-HTTP loopback (`next dev`,
 * `next start` on 127.0.0.1), where Secure cookies would not be sent back.
 */
export function shouldUseSecureCookies(
  forwardedProto: string | null,
  protocol?: string,
  isVercel = process.env.VERCEL === "1",
): boolean {
  if (isVercel) return true;
  if (forwardedProto?.split(",")[0]?.trim().toLowerCase() === "https") return true;
  if (protocol === "https:") return true;
  return false;
}

/**
 * Whether the Auth client only wants its cookies gone. No response does that
 * (ADR-009): it may arrive after a newer sign-in and would remove that one's
 * cookies, which share the name. The session itself is ended at Auth, and the
 * next sign-in overwrites what is left.
 */
export function onlyRemovesCookies(cookies: readonly { value: string }[]): boolean {
  return cookies.every(({ value }) => value === "");
}

/**
 * Every auth cookie the server writes is host-only (no domain, so no sibling
 * VibeTrunk subdomain receives it), HttpOnly (browser scripts never read the
 * session), SameSite=Lax, and Secure on HTTPS.
 */
export function hardenAuthCookieOptions(
  options: CookieOptions | undefined,
  isSecure: boolean,
): CookieOptions {
  const safe: CookieOptions = { ...(options ?? {}) };
  delete safe.domain;
  return {
    ...safe,
    httpOnly: true,
    sameSite: "lax",
    secure: isSecure,
    path: safe.path ?? "/",
  };
}
