import {
  resolveAccess,
  resolveOwnerRead,
  resolveSession,
  type AccessState,
  type OwnerRead,
  type SessionState,
} from "@/lib/access-core";
import { createServerSupabaseClient, type ServerSupabaseClient } from "@/lib/supabase/server";

/** What the current request may see (ADR-005, ADR-009, ADR-012). */
export type Access = AccessState<ServerSupabaseClient>;
export type { OwnerRead };

/**
 * Access for a mutating Server Action, bound to the session its page was
 * rendered for. Identifies the user with `getClaims()` and `getUser()`, never
 * with `getSession()`, whose contents come from the cookie unverified
 * (ADR-009), then asks the database whether that user is on the allow-list.
 */
export async function getAccess(pageSessionId: unknown): Promise<Access> {
  return resolveAccess(await createServerSupabaseClient(), pageSessionId);
}

/**
 * Read-only owner page access (#30): pre-checks verified JWT claims via
 * `getClaims()`, then runs live-session verification (`getUser()`),
 * `is_allowed()`, and RLS-protected reads in parallel, discarding read
 * results unless both the session is live and `is_allowed()` returns `true`.
 */
export async function readAsOwner<T>(
  load: (supabase: ServerSupabaseClient) => Promise<T>,
): Promise<OwnerRead<T>> {
  return resolveOwnerRead(await createServerSupabaseClient(), load);
}

/** The live session behind this request, whoever it belongs to. Used by `/login`. */
export async function getCurrentSession(): Promise<SessionState> {
  return resolveSession(await createServerSupabaseClient());
}
