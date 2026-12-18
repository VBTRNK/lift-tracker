import { createServerSupabaseClient, type ServerSupabaseClient } from "@/lib/supabase/server";

/** What the current request may see (ADR-005, ADR-009, ADR-012). */
export type Access =
  /** No Supabase settings on this deployment: sign-in isn't available. */
  | { state: "unconfigured" }
  | { state: "signed_out" }
  /** Signed in, but the allow-list couldn't be read (for example before the
   *  schema is live). Treated as no access, with an honest message. */
  | { state: "unavailable" }
  /** Signed in with an account that isn't on the allow-list. */
  | { state: "no_access" }
  | { state: "owner"; userId: string; supabase: ServerSupabaseClient };

/**
 * Identifies the user with `getUser()`, which asks Supabase Auth, never with
 * `getSession()`, whose contents come from the cookie unverified (ADR-009).
 * Then asks the database whether that user is on the allow-list.
 */
export async function getAccess(): Promise<Access> {
  const supabase = await createServerSupabaseClient();
  if (!supabase) return { state: "unconfigured" };

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError || !user) return { state: "signed_out" };

  const { data, error } = await supabase.schema("lift_tracker").rpc("is_allowed");
  if (error) return { state: "unavailable" };
  if (data !== true) return { state: "no_access" };
  return { state: "owner", userId: user.id, supabase };
}
