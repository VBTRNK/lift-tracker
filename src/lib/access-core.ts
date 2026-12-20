// Core access resolution (ADR-005, ADR-009, ADR-012). Free of Next.js imports
// so unit tests drive every branch directly (ADR-011); src/lib/access.ts wires
// the request's Supabase server client into it.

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
  /** Signed in, but the allow-list couldn't be read (for example before the
   *  schema is live). Treated as no access, with an honest message. */
  | { state: "unavailable" }
  /** Signed in with an account that isn't on the allow-list. */
  | { state: "no_access" }
  | { state: "owner"; userId: string; supabase: C };

export type OwnerRead<T> =
  | Exclude<AccessState<never>, { state: "owner" }>
  | { state: "owner"; userId: string; data: T };

/**
 * Extracts a verified authenticated user ID using `getClaims()` (ADR-009):
 * validates JWT signature against the project's JWKS (cached in memory for
 * asymmetric ES256/RS256 tokens, falling back to `getUser()` for symmetric
 * HS* tokens) and rejects expired, non-authenticated, or malformed tokens.
 * Never reads `getSession()` directly.
 */
export async function verifiedClaimsUserId(
  auth: Pick<AccessClient["auth"], "getClaims">,
): Promise<string | null> {
  try {
    const { data, error } = await auth.getClaims();
    if (error || !data) return null;
    const { sub, role } = data.claims;
    if (role !== "authenticated") return null;
    return typeof sub === "string" && sub !== "" ? sub : null;
  } catch {
    // Unsupported JWT header `alg` throws a plain Error in auth-js; treat as signed out.
    return null;
  }
}

/**
 * Strict access check using `getUser()` (remote Auth check) followed by
 * `is_allowed()`. Used by mutating Server Actions and `/login` so server-side
 * session revocation takes effect before any write (ADR-009, ADR-012).
 */
export async function resolveAccess<C extends AccessClient>(
  supabase: C | null,
): Promise<AccessState<C>> {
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
 * allow-list).
 */
export async function resolveOwnerRead<C extends AccessClient, T>(
  supabase: C | null,
  load: (supabase: C) => Promise<T>,
): Promise<OwnerRead<T>> {
  if (!supabase) return { state: "unconfigured" };

  const claimsUserId = await verifiedClaimsUserId(supabase.auth);
  if (!claimsUserId) return { state: "signed_out" };

  const [userResult, allowedResult, dataResult] = await Promise.allSettled([
    supabase.auth.getUser(),
    supabase.schema("lift_tracker").rpc("is_allowed"),
    load(supabase),
  ]);

  if (
    userResult.status === "rejected" ||
    userResult.value.error ||
    !userResult.value.data.user ||
    userResult.value.data.user.id !== claimsUserId
  ) {
    return { state: "signed_out" };
  }
  if (allowedResult.status === "rejected" || allowedResult.value.error) {
    return { state: "unavailable" };
  }
  if (allowedResult.value.data !== true) {
    return { state: "no_access" };
  }
  if (dataResult.status === "rejected") {
    throw dataResult.reason;
  }
  return { state: "owner", userId: userResult.value.data.user.id, data: dataResult.value };
}
