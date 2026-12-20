import {
  resolveAccess,
  resolveOwnerRead,
  type AccessState,
  type OwnerRead,
} from "@/lib/access-core";
import { createServerSupabaseClient, type ServerSupabaseClient } from "@/lib/supabase/server";

/** What the current request may see (ADR-005, ADR-009, ADR-012). */
export type Access = AccessState<ServerSupabaseClient>;
export type { OwnerRead };

/**
 * Identifies the user with `getUser()`, which asks Supabase Auth, never with
 * `getSession()`, whose contents come from the cookie unverified (ADR-009).
 * Then asks the database whether that user is on the allow-list. Used by
 * mutating Server Actions and `/login`.
 */
export async function getAccess(): Promise<Access> {
  return resolveAccess(await createServerSupabaseClient());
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
