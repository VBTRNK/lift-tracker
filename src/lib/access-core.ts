// Core access resolution (ADR-005, ADR-009, ADR-012). Free of Next.js imports
// so unit tests drive every branch directly (ADR-011); src/lib/access.ts wires
// the request's Supabase server client into it.

import { isAuthApiError, isAuthError } from "@supabase/supabase-js";
import { isSessionId } from "./signed-out.ts";

/** Minimal Supabase client surface needed to verify access. */
export interface AccessClient {
  auth: {
    getUser(): PromiseLike<{ data: { user: { id: string } | null }; error: unknown }>;
    getClaims(): PromiseLike<{
      data: { claims: Record<string, unknown> } | null;
      error: unknown;
    }>;
  };
  schema(name: "lift_tracker"): {
    rpc(fn: "is_allowed"): PromiseLike<{ data: unknown; error: unknown }>;
  };
}

/** What the current request may see (ADR-005, ADR-009, ADR-012). */
export type AccessState<C = AccessClient> =
  /** No Supabase settings on this deployment: sign-in isn't available. */
  | { state: "unconfigured" }
  | { state: "signed_out" }
  /** No clear answer: Auth couldn't be reached, or the allow-list couldn't be
   *  read (for example before the schema is live). No data is shown, and it
   *  never counts as signed out. */
  | { state: "unavailable" }
  /** Signed in with an account that isn't on the allow-list. */
  | { state: "no_access" }
  | { state: "owner"; userId: string; supabase: C };

/**
 * An owner page's read. `sessionId` names the sign-in the answer is about
 * (null when no token could be verified), so a late answer only ever affects
 * that session (ADR-009).
 */
export type OwnerRead<T> =
  | { state: "unconfigured" }
  | { state: "signed_out"; sessionId: string | null }
  | { state: "unavailable"; sessionId: string | null }
  | { state: "no_access"; sessionId: string }
  | { state: "owner"; userId: string; sessionId: string; data: T };

/** Auth's error codes that say this session, or its user, is no longer accepted. */
const SESSION_REFUSED: ReadonlySet<string> = new Set([
  "bad_jwt",
  "refresh_token_already_used",
  "refresh_token_not_found",
  "session_expired",
  "session_not_found",
  "user_banned",
  "user_not_found",
]);

/**
 * Whether Auth failed to answer, rather than answering "signed out". Only its
 * own verdict on this session counts as signed out: a missing session, an
 * invalid token, or one of the codes above. Everything else (unreachable, any
 * 5xx, rate limited, timed out, a gateway's own error) says nothing about it.
 */
export function isAuthOutage(error: unknown): boolean {
  if (!error) return false;
  if (!isAuthError(error)) return true;
  if (error.name === "AuthSessionMissingError" || error.name === "AuthInvalidJwtError") return false;
  return !(isAuthApiError(error) && error.status < 500 && SESSION_REFUSED.has(error.code ?? ""));
}

export type VerifiedClaims =
  | { state: "verified"; userId: string; sessionId: string }
  | { state: "signed_out" }
  | { state: "unavailable" };

/**
 * The user and session of a verified token, using `getClaims()` (ADR-009):
 * validates JWT signature against the project's JWKS (cached in memory for
 * asymmetric ES256/RS256 tokens, falling back to `getUser()` for symmetric
 * HS* tokens) and rejects expired, non-authenticated, or malformed tokens.
 * Never reads `getSession()` directly.
 */
export async function verifiedClaims(
  auth: Pick<AccessClient["auth"], "getClaims" | "getUser">,
): Promise<VerifiedClaims> {
  try {
    const { data, error } = await auth.getClaims();
    if (isAuthOutage(error)) return { state: "unavailable" };
    if (error || !data) return { state: "signed_out" };
    const { sub, role, session_id: sessionId } = data.claims;
    if (role !== "authenticated" || typeof sub !== "string" || sub === "" || !isSessionId(sessionId)) {
      return { state: "signed_out" };
    }
    return { state: "verified", userId: sub, sessionId };
  } catch {
    // auth-js throws a plain Error when it can't check the token here, over its
    // keys or its format. Auth is asked instead: only its refusal is a sign-out.
    try {
      const { error } = await auth.getUser();
      return { state: error && !isAuthOutage(error) ? "signed_out" : "unavailable" };
    } catch {
      return { state: "unavailable" };
    }
  }
}

export type SessionState =
  | { state: "unconfigured" }
  /** `sessionId`: the ended session the request still carried, if its token could be verified. */
  | { state: "signed_out"; sessionId: string | null }
  | { state: "unavailable" }
  | { state: "active"; userId: string; sessionId: string };

/**
 * Asks Auth itself whether this user's session is live. Only its answer that
 * names the user confirms it; a success that doesn't is no answer.
 */
async function checkLive(
  auth: Pick<AccessClient["auth"], "getUser">,
  userId: string,
): Promise<"live" | "signed_out" | "unavailable"> {
  try {
    const { data, error } = await auth.getUser();
    if (error) return isAuthOutage(error) ? "unavailable" : "signed_out";
    return data.user?.id === userId ? "live" : "unavailable";
  } catch {
    // auth-js returns Auth's answers and throws only what it couldn't make sense of.
    return "unavailable";
  }
}

/** Reads `is_allowed()`: only a clear "false" is no access, which hides the session's pages for good. */
function allowance({ data, error }: { data: unknown; error: unknown }): "owner" | "no_access" | "unavailable" {
  if (error || typeof data !== "boolean") return "unavailable";
  return data ? "owner" : "no_access";
}

/** The request's session: named by its verified token, and confirmed live by Auth. */
export async function resolveSession(supabase: AccessClient | null): Promise<SessionState> {
  if (!supabase) return { state: "unconfigured" };
  const claims = await verifiedClaims(supabase.auth);
  if (claims.state === "unavailable") return claims;
  if (claims.state === "signed_out") return { state: "signed_out", sessionId: null };
  const { userId, sessionId } = claims;
  const live = await checkLive(supabase.auth, userId);
  if (live === "unavailable") return { state: "unavailable" };
  if (live === "signed_out") return { state: "signed_out", sessionId };
  return { state: "active", userId, sessionId };
}

/**
 * Ends the named session at Auth, and only that one: a page left open from an
 * earlier sign-in never ends a newer session. False when it may still be
 * live. Give it a client that writes no cookies: its answer may arrive after
 * a newer sign-in, whose cookies it must leave alone (ADR-009).
 */
export async function endSession(
  auth: Pick<AccessClient["auth"], "getClaims" | "getUser"> & {
    signOut(options: { scope: "local" }): PromiseLike<{ error: unknown }>;
  },
  sessionId: string,
): Promise<boolean> {
  const claims = await verifiedClaims(auth);
  if (claims.state === "unavailable") return false;
  if (claims.state === "signed_out" || claims.sessionId !== sessionId) return true;
  // Local scope only (ADR-009): Auth is shared by every VibeTrunk tool, and
  // a global sign-out would end the owner's sessions in the others.
  const { error } = await auth.signOut({ scope: "local" });
  return !error;
}

/**
 * Strict access check of every mutating Server Action: the live session
 * (a remote Auth check, so revocation takes effect before any write), that it
 * is the one the calling page was rendered for, then `is_allowed()` (ADR-009,
 * ADR-012). A page whose session was replaced by a newer sign-in is signed
 * out: it may not write through that one. A page that names no session, open
 * since before pages did, gets no clear answer and writes nothing.
 */
export async function resolveAccess<C extends AccessClient>(
  supabase: C | null,
  pageSessionId: unknown,
): Promise<AccessState<C>> {
  if (!supabase) return { state: "unconfigured" };
  if (!isSessionId(pageSessionId)) return { state: "unavailable" };

  const session = await resolveSession(supabase);
  if (session.state === "signed_out") return { state: "signed_out" };
  if (session.state !== "active") return session;
  if (session.sessionId !== pageSessionId) return { state: "signed_out" };

  const state = allowance(await supabase.schema("lift_tracker").rpc("is_allowed"));
  return state === "owner" ? { state, userId: session.userId, supabase } : { state };
}

/**
 * Read-only owner page access check (#30): first verifies JWT claims via
 * `getClaims()` so rejected or missing claims never reach the parallel
 * application reads (warm asymmetric ES256/RS256 requests verify locally
 * against cached JWKS; `getClaims()` itself may still fetch JWKS on cold
 * start, refresh an expiring session, or fall back to `getUser()` for
 * symmetric tokens). For verified claims, runs the live-session check
 * (`getUser()`), allow-list check (`is_allowed()`), and RLS-protected
 * first-page reads concurrently in one wave (`readAllPages()` fetches later
 * pages sequentially if present). Read results are discarded unless
 * `getUser()` confirms an active session matching the verified claims AND
 * `is_allowed()` returns `true` (RLS also returns zero rows off the
 * allow-list). A `getUser()` that fails without an answer is an outage, not
 * a sign-out.
 */
export async function resolveOwnerRead<C extends AccessClient, T>(
  supabase: C | null,
  load: (supabase: C) => Promise<T>,
): Promise<OwnerRead<T>> {
  if (!supabase) return { state: "unconfigured" };

  const claims = await verifiedClaims(supabase.auth);
  if (claims.state !== "verified") return { state: claims.state, sessionId: null };
  const { userId, sessionId } = claims;

  const [liveResult, allowedResult, dataResult] = await Promise.allSettled([
    checkLive(supabase.auth, userId),
    supabase.schema("lift_tracker").rpc("is_allowed"),
    load(supabase),
  ]);

  const live = liveResult.status === "fulfilled" ? liveResult.value : "unavailable";
  if (live !== "live") return { state: live, sessionId };
  const allowed = allowedResult.status === "fulfilled" ? allowance(allowedResult.value) : "unavailable";
  if (allowed !== "owner") return { state: allowed, sessionId };
  if (dataResult.status === "rejected") {
    throw dataResult.reason;
  }
  return { state: "owner", userId, sessionId, data: dataResult.value };
}
