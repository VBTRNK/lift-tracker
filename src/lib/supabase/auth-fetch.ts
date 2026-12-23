// What the server's Auth client fetches with (ADR-009). Relative imports only:
// unit tests load this file with `node --test` (ADR-011).

import { isSessionId } from "../signed-out.ts";

function hasSession(body: unknown): boolean {
  if (typeof body !== "object" || body === null) return false;
  const { access_token, refresh_token, expires_in } = body as Record<string, unknown>;
  return isToken(access_token) && typeof refresh_token === "string" && refresh_token !== "" && typeof expires_in === "number";
}

/** Whether a value parses as an access token that names a user and a session. Its signature is checked later. */
function isToken(value: unknown): boolean {
  if (typeof value !== "string" || value.split(".").length !== 3) return false;
  try {
    const [header, claims] = value.split(".").slice(0, 2).map((part) => JSON.parse(Buffer.from(part, "base64url").toString()));
    return typeof header.alg === "string" && typeof claims.sub === "string" && isSessionId(claims.session_id);
  } catch {
    return false;
  }
}

/** Whether a value is a set of signing keys. */
function hasKeys(body: unknown): boolean {
  const keys = (body as { keys?: unknown } | null)?.keys;
  return Array.isArray(keys) && keys.every((key) => typeof key === "object" && key !== null);
}

/**
 * auth-js trusts two successful answers without looking inside. A refresh
 * without a usable session signs the owner out, or replaces a good cookie. A
 * key set it can't read is remembered, and fails every later check in this
 * process. Both become a server error here, before auth-js stores them, and
 * one that it doesn't repeat.
 */
export async function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const response = await fetch(input, init);
  const url = input instanceof Request ? input.url : String(input);
  const isUsable = url.includes("/auth/v1/token?grant_type=refresh_token")
    ? hasSession
    : url.endsWith("/auth/v1/.well-known/jwks.json")
      ? hasKeys
      : null;
  if (!response.ok || !isUsable) return response;
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => null);
  return isUsable(body) ? response : Response.json({ message: "Malformed refresh answer" }, { status: 599 });
}
