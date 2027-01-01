// What the server's Auth client fetches with (ADR-009). Relative imports only:
// unit tests load this file with `node --test` (ADR-011).

import { isSessionId } from "../signed-out.ts";

/** Unpadded base64url, which auth-js requires of all three parts of a token. */
const BASE64URL = /^(?:[\w-]{4})*(?:[\w-]{2,3})?$/;

/** Whether a refresh answer holds a session that auth-js and `verifiedClaims` would both take. */
function hasSession(body: unknown): boolean {
  const { access_token, refresh_token, expires_in } = (body ?? {}) as Record<string, unknown>;
  return (
    isToken(access_token) &&
    typeof refresh_token === "string" &&
    refresh_token !== "" &&
    typeof expires_in === "number" &&
    Number.isFinite(expires_in) &&
    expires_in > 0
  );
}

/** Whether a value is an unexpired access token that names a signed-in user and a session. Its signature is checked later. */
function isToken(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const parts = value.split(".");
  if (parts.length !== 3 || parts.some((part) => part === "" || !BASE64URL.test(part))) return false;
  try {
    const utf8 = new TextDecoder("utf-8", { fatal: true });
    const [header, claims] = parts.slice(0, 2).map((part) => JSON.parse(utf8.decode(Buffer.from(part, "base64url"))));
    return (
      typeof header.alg === "string" &&
      header.alg !== "" &&
      typeof claims.sub === "string" &&
      claims.sub !== "" &&
      claims.role === "authenticated" &&
      isSessionId(claims.session_id) &&
      typeof claims.exp === "number" &&
      claims.exp > Math.floor(Date.now() / 1000)
    );
  } catch {
    return false;
  }
}

/** How auth-js imports each kind of signing key it knows. */
const KEY_ALGORITHMS: ReadonlyMap<unknown, EcKeyImportParams | RsaHashedImportParams> = new Map([
  ["EC", { name: "ECDSA", namedCurve: "P-256" }],
  ["RSA", { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }],
]);

async function isUsableKey(key: unknown): Promise<boolean> {
  const { kid, kty } = (key ?? {}) as Record<string, unknown>;
  const algorithm = KEY_ALGORITHMS.get(kty);
  if (typeof kid !== "string" || kid === "" || !algorithm) return false;
  try {
    await crypto.subtle.importKey("jwk", key as JsonWebKey, algorithm, true, ["verify"]);
    return true;
  } catch {
    return false;
  }
}

/** The keys of a key set that auth-js can import; null when it isn't a key set. */
async function usableKeys(body: unknown): Promise<unknown[] | null> {
  const keys = (body as { keys?: unknown } | null)?.keys;
  if (!Array.isArray(keys)) return null;
  const usable = await Promise.all(keys.map(isUsableKey));
  return keys.filter((_, index) => usable[index]);
}

/** A server error that auth-js doesn't repeat. */
function unusable(what: string): Response {
  return Response.json({ message: `Unusable ${what} answer` }, { status: 599 });
}

type AuthDiagnosticReason = "non_json_error" | "unusable_refresh" | "unusable_jwks";

type AuthDiagnostic = {
  reason: AuthDiagnosticReason;
  pathname: string;
  status: number;
  contentType: string | null;
  cfRay?: string;
  cfMitigated?: string;
};

function parseUrl(input: RequestInfo | URL): URL | null {
  try {
    return new URL(input instanceof Request ? input.url : input);
  } catch {
    return null;
  }
}

/** Whether a request pathname targets Supabase Auth (`/auth/v1/...`). */
function isAuthPath(pathname: string): boolean {
  return /(?:^|\/)auth\/v1(?:\/|$)/.test(pathname);
}

/** Whether a Content-Type header declares JSON (`application/json` or a `+json` media type). */
function isJsonContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  const mediaType = contentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return mediaType === "application/json" || /^[^/\s]+\/[^/\s]+\+json$/.test(mediaType);
}

/**
 * Logs one structured warning with a strict allow-list of non-sensitive fields
 * so gateway challenges and unusable Auth answers stay diagnosable without
 * leaking secrets, headers, query parameters, bodies, or user data (ADR-003).
 */
function logAuthDiagnostic(
  reason: AuthDiagnosticReason,
  pathname: string,
  response: Response,
): void {
  const diagnostic: AuthDiagnostic = {
    reason,
    pathname,
    status: response.status,
    contentType: response.headers.get("content-type"),
  };
  const cfRay = response.headers.get("cf-ray")?.trim();
  if (cfRay) diagnostic.cfRay = cfRay;
  const cfMitigated = response.headers.get("cf-mitigated")?.trim();
  if (cfMitigated) diagnostic.cfMitigated = cfMitigated;
  console.warn("[auth-fetch]", JSON.stringify(diagnostic));
}

/**
 * auth-js trusts two successful answers without looking inside. A refresh
 * without a usable session signs the owner out, or replaces a good cookie: it
 * becomes a server error here, before auth-js stores it. A key auth-js can't
 * use is remembered, and fails every later check in this process: it is left
 * out here, and auth-js asks Auth about a token whose key it doesn't have.
 */
export async function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const response = await fetch(input, init);
  const url = parseUrl(input);
  if (!response.ok) {
    if (url && isAuthPath(url.pathname) && !isJsonContentType(response.headers.get("content-type"))) {
      logAuthDiagnostic("non_json_error", url.pathname, response);
    }
    return response;
  }
  if (!url) return response;
  const { pathname, searchParams } = url;
  const body = (): Promise<unknown> =>
    response
      .clone()
      .json()
      .catch(() => null);
  if (pathname.endsWith("/auth/v1/token") && searchParams.get("grant_type") === "refresh_token") {
    if (hasSession(await body())) return response;
    logAuthDiagnostic("unusable_refresh", pathname, response);
    return unusable("refresh");
  }
  if (pathname.endsWith("/auth/v1/.well-known/jwks.json")) {
    const keys = await usableKeys(await body());
    if (keys) return Response.json({ keys });
    logAuthDiagnostic("unusable_jwks", pathname, response);
    return unusable("signing-key");
  }
  return response;
}
