// Access resolution unit tests (ADR-005, ADR-009, ADR-012, #30).

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AuthApiError,
  AuthInvalidJwtError,
  AuthRetryableFetchError,
  AuthSessionMissingError,
  AuthUnknownError,
  createClient,
} from "@supabase/supabase-js";
import {
  endSession,
  isAuthOutage,
  resolveAccess,
  resolveOwnerRead,
  resolveSession,
  verifiedClaims,
  type AccessClient,
} from "../../src/lib/access-core.ts";
import { authFetch } from "../../src/lib/supabase/auth-fetch.ts";
import { retryButtonProps, startRetry } from "../../src/lib/retry.ts";
import { writeRefusal } from "../../src/lib/write-refusal.ts";

const SESSION = "5e551000-0000-4000-8000-000000000001";
const OTHER_SESSION = "5e551000-0000-4000-8000-000000000002";

function fakeClient(overrides: {
  getUser?: AccessClient["auth"]["getUser"];
  getClaims?: AccessClient["auth"]["getClaims"];
  isAllowed?: () => PromiseLike<{ data: unknown; error: unknown }>;
}): AccessClient {
  return {
    auth: {
      getUser:
        overrides.getUser ??
        (async () => ({ data: { user: { id: "user-1" } }, error: null })),
      getClaims:
        overrides.getClaims ??
        (async () => ({
          data: { claims: { sub: "user-1", role: "authenticated", session_id: SESSION } },
          error: null,
        })),
    },
    schema(name) {
      assert.equal(name, "lift_tracker");
      return {
        rpc(fn) {
          assert.equal(fn, "is_allowed");
          return (overrides.isAllowed ?? (async () => ({ data: true, error: null })))();
        },
      };
    },
  };
}

test("verifiedClaims requires authenticated claims with a sub and a session id", async () => {
  const claims = { sub: "owner-1", role: "authenticated", session_id: SESSION };
  const from = (data: { claims: Record<string, unknown> } | null, error: unknown = null) =>
    verifiedClaims({ ...fakeClient({}).auth, getClaims: async () => ({ data, error }) });
  assert.deepEqual(await from({ claims }), { state: "verified", userId: "owner-1", sessionId: SESSION });
  const signedOut = { state: "signed_out" };
  assert.deepEqual(await from(null), signedOut);
  assert.deepEqual(await from({ claims }, new AuthInvalidJwtError("JWT has expired")), signedOut);
  assert.deepEqual(await from({ claims: { ...claims, role: "anon" } }), signedOut);
  assert.deepEqual(await from({ claims: { ...claims, sub: "" } }), signedOut);
  assert.deepEqual(await from({ claims: { ...claims, session_id: undefined } }), signedOut);
  // A check that throws gives no verdict; Auth's own answer about the token does (R3-2).
  const unchecked = (getUser: AccessClient["auth"]["getUser"]) =>
    verifiedClaims({
      getClaims: async () => {
        throw new Error("Invalid alg claim");
      },
      getUser,
    });
  const refused = new AuthApiError("bad jwt", 403, "bad_jwt");
  assert.deepEqual(await unchecked(async () => ({ data: { user: null }, error: refused })), signedOut);
  assert.deepEqual(await unchecked(async () => ({ data: { user: { id: "owner-1" } }, error: null })), { state: "unavailable" });
  assert.deepEqual(
    await unchecked(async () => {
      throw new Error("down");
    }),
    { state: "unavailable" },
  );
  assert.deepEqual(await from(null, new AuthRetryableFetchError("down", 503)), { state: "unavailable" });
});

test("only a failure to answer is an Auth outage", () => {
  assert.equal(isAuthOutage(new AuthRetryableFetchError("fetch failed", 0)), true);
  assert.equal(isAuthOutage(new AuthRetryableFetchError("bad gateway", 502)), true);
  assert.equal(isAuthOutage(new AuthApiError("slow down", 429, "over_request_rate_limit")), true);
  assert.equal(isAuthOutage(new AuthUnknownError("not JSON", null)), true);
  // Any server error, also the ones the Auth client doesn't call retryable (R1-4).
  for (const status of [500, 501, 505, 507, 508, 511, 599]) {
    assert.equal(isAuthOutage(new AuthApiError("server", status, "unexpected_failure")), true, String(status));
  }
  assert.equal(isAuthOutage(new AuthApiError("timeout", 408, "request_timeout")), true);
  assert.equal(isAuthOutage(new AuthApiError("a gateway's own 403", 403, undefined)), true);
  assert.equal(isAuthOutage(new Error("anything unexpected")), true);
  // A code that gives no verdict about the session (R2-2).
  for (const code of ["request_timeout", "validation_failed", "no_authorization", "hook_timeout", "conflict"]) {
    for (const status of [400, 401, 403, 404]) {
      assert.equal(isAuthOutage(new AuthApiError("no verdict", status, code)), true, `${status} ${code}`);
    }
  }
  for (const code of ["session_expired", "refresh_token_already_used", "user_not_found", "user_banned"]) {
    assert.equal(isAuthOutage(new AuthApiError("refused", 403, code)), false, code);
  }
  assert.equal(isAuthOutage(new AuthApiError("bad jwt", 403, "bad_jwt")), false);
  assert.equal(isAuthOutage(new AuthApiError("refresh token gone", 400, "refresh_token_not_found")), false);
  assert.equal(isAuthOutage(new AuthSessionMissingError()), false);
  assert.equal(isAuthOutage(new AuthInvalidJwtError("expired")), false);
  assert.equal(isAuthOutage(null), false);
});

test("an outage in either access step shows no data, isn't a sign-out, and fails a save", async () => {
  const down = new AuthRetryableFetchError("fetch failed", 0);
  const noClaims = fakeClient({ getClaims: async () => ({ data: null, error: down }) });
  const noUser = fakeClient({ getUser: async () => ({ data: { user: null }, error: down }) });
  const load = async () => ["private"];
  assert.deepEqual(await resolveOwnerRead(noClaims, load), { state: "unavailable", sessionId: null });
  assert.deepEqual(await resolveOwnerRead(noUser, load), { state: "unavailable", sessionId: SESSION });
  assert.deepEqual(await resolveAccess(noUser, SESSION), { state: "unavailable" });
  assert.deepEqual(await resolveSession(noUser), { state: "unavailable" });
  assert.deepEqual(await resolveSession(noClaims), { state: "unavailable" });
  // What the Server Actions answer.
  assert.deepEqual(writeRefusal("unavailable"), { status: "error" });
  assert.deepEqual(writeRefusal("unconfigured"), { status: "error" });
  assert.deepEqual(writeRefusal("signed_out"), { status: "denied", signedOut: true });
  assert.deepEqual(writeRefusal("no_access"), { status: "denied", signedOut: false });
});

test("the real Auth client: refused, 503 and HTML answers are outages, an ended session isn't", async () => {
  const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const token = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "user-1", role: "authenticated", session_id: SESSION, exp })}.c2ln`;
  const stored = JSON.stringify({ access_token: token, refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: exp, user: { id: "user-1" } });
  const clientWith = (answer: () => Promise<Response>) =>
    createClient("http://auth.test", "key", {
      auth: { storage: { getItem: () => stored, setItem: () => {}, removeItem: () => {} }, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: answer },
    }) as unknown as AccessClient;
  const json = (status: number, body: unknown) => async () =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "x-supabase-api-version": "2024-01-01" } });
  const cases: [string, () => Promise<Response>, string][] = [
    ["refused", async () => { throw new TypeError("fetch failed"); }, "unavailable"],
    ["503", json(503, { message: "down" }), "unavailable"],
    ["507 (R1-4)", json(507, { code: "unexpected_failure", message: "full" }), "unavailable"],
    ["403 JSON from a gateway", json(403, { message: "forbidden" }), "unavailable"],
    ["403 HTML from a gateway", async () => new Response("<html>", { status: 403 }), "unavailable"],
    ["200 without a user (R2-2)", json(200, { message: "ok" }), "unavailable"],
    ["200 null", json(200, {}), "unavailable"],
    ["200 naming another user", json(200, { id: "user-2" }), "unavailable"],
    ["400 timeout (R2-2)", json(400, { code: "request_timeout", message: "slow" }), "unavailable"],
    ["session ended", json(403, { code: "session_not_found", message: "gone" }), "signed_out"],
    ["bad token", json(403, { code: "bad_jwt", message: "bad" }), "signed_out"],
  ];
  for (const [name, answer, state] of cases) {
    assert.equal((await resolveAccess(clientWith(answer), SESSION)).state, state, name);
    assert.equal((await resolveOwnerRead(clientWith(answer), async () => "private")).state, state, name);
  }
});

test("a getUser that throws gave no answer, on every path", async () => {
  const throwing = fakeClient({
    getUser: async () => {
      throw new Error("unexpected");
    },
  });
  assert.deepEqual(await resolveAccess(throwing, SESSION), { state: "unavailable" });
  assert.deepEqual(await resolveSession(throwing), { state: "unavailable" });
});

test("a write runs only through the session its page was rendered for (R1-2)", async () => {
  let asked = 0;
  const current = fakeClient({
    isAllowed: async () => {
      asked++;
      return { data: true, error: null };
    },
  });
  // The page of an ended session, under a newer sign-in: denied as signed out, so it hides.
  assert.deepEqual(await resolveAccess(current, OTHER_SESSION), { state: "signed_out" });
  // A page from before pages named their session: no write and no verdict on it.
  for (const none of [undefined, null, "", "not-an-id", { sessionId: SESSION }]) {
    assert.deepEqual(await resolveAccess(current, none), { state: "unavailable" });
  }
  assert.equal(asked, 0);
  assert.equal((await resolveAccess(current, SESSION)).state, "owner");
});

test("only a clear false from is_allowed is no access (R2-2)", async () => {
  for (const [data, state] of [[false, "no_access"], [null, "unavailable"], [{ message: "ok" }, "unavailable"], ["true", "unavailable"]] as const) {
    const client = fakeClient({ isAllowed: async () => ({ data, error: null }) });
    assert.deepEqual(await resolveAccess(client, SESSION), { state }, String(data));
    assert.deepEqual(await resolveOwnerRead(client, async () => "private"), { state, sessionId: SESSION });
  }
});

test("a refresh that succeeds without a session is an outage, asked once; a refused one is signed out (R2-2)", async () => {
  const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) - 60;
  const token = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "user-1", role: "authenticated", session_id: SESSION, exp })}.c2ln`;
  const stored = JSON.stringify({ access_token: token, refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: exp, user: { id: "user-1" } });
  const original = globalThis.fetch;
  try {
    for (const [status, body, state] of [
      [200, { message: "ok" }, "unavailable"],
      [200, { access_token: "x" }, "unavailable"],
      [200, { access_token: "not-a-token", refresh_token: "placeholder", expires_in: 3600 }, "unavailable"],
      [200, { access_token: "a.b.c", refresh_token: "placeholder", expires_in: 3600 }, "unavailable"],
      [200, { access_token: `${b64({ alg: "HS256" })}.${b64({ sub: "user-1" })}.c2ln`, refresh_token: "r2", expires_in: 3600 }, "unavailable"],
      [400, { code: "refresh_token_not_found", message: "gone" }, "signed_out"],
    ] as const) {
      let calls = 0;
      let writes = 0;
      globalThis.fetch = async () => {
        calls++;
        return Response.json(body, { status, headers: { "x-supabase-api-version": "2024-01-01" } });
      };
      const client = createClient("http://auth.test", "key", {
        auth: { storage: { getItem: () => stored, setItem: () => void writes++, removeItem: () => {} }, autoRefreshToken: false, detectSessionInUrl: false },
        global: { fetch: authFetch },
      }) as unknown as AccessClient;
      assert.equal((await resolveAccess(client, SESSION)).state, state, JSON.stringify(body));
      assert.deepEqual([calls, writes], [1, 0], "asked once, and the stored session is untouched (R3-1)");
    }
  } finally {
    globalThis.fetch = original;
  }
});

test("a key answer that can't be read is an outage and isn't remembered (R3-2)", async () => {
  const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const key = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "k1", alg: "ES256", use: "sig" };
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const body = `${b64({ alg: "ES256", typ: "JWT", kid: "k1" })}.${b64({ sub: "user-1", role: "authenticated", session_id: SESSION, exp })}`;
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, Buffer.from(body));
  const token = `${body}.${Buffer.from(signature).toString("base64url")}`;
  const stored = JSON.stringify({ access_token: token, refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: exp, user: { id: "user-1" } });
  let keys: unknown;
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (input) =>
      Response.json(String(input).endsWith("jwks.json") ? { keys } : String(input).includes("/rpc/") ? true : { id: "user-1" });
    // A new client per request, sharing the process's key cache, as on the server.
    const state = async () =>
      (
        await resolveAccess(
          createClient("http://keys.test", "key", {
            auth: { storageKey: "keys-test", storage: { getItem: () => stored, setItem: () => {}, removeItem: () => {} }, autoRefreshToken: false, detectSessionInUrl: false },
            global: { fetch: authFetch },
          }) as unknown as AccessClient,
          SESSION,
        )
      ).state;
    for (keys of [{}, "x", [null], ["k1"]]) assert.equal(await state(), "unavailable", JSON.stringify(keys));
    keys = [key];
    assert.equal(await state(), "owner", "the same process recovers");
  } finally {
    globalThis.fetch = original;
  }
});

test("sign-out ends only the session it names, and nothing when Auth can't say", async () => {
  let signOuts = 0;
  const auth = (getClaims: AccessClient["auth"]["getClaims"]) => ({
    getClaims,
    getUser: fakeClient({}).auth.getUser,
    signOut: async (options: { scope: "local" }) => {
      assert.deepEqual(options, { scope: "local" });
      signOuts++;
      return { error: null };
    },
  });
  const current = auth(fakeClient({}).auth.getClaims);
  assert.equal(await endSession(current, OTHER_SESSION), true, "that one is no longer current");
  assert.equal(signOuts, 0);
  assert.equal(await endSession(current, SESSION), true);
  assert.equal(signOuts, 1);
  assert.equal(await endSession(auth(async () => ({ data: null, error: null })), SESSION), true);
  const down = new AuthRetryableFetchError("down", 503);
  assert.equal(await endSession(auth(async () => ({ data: null, error: down })), SESSION), false);
  assert.equal(signOuts, 1);
  const refused = { ...current, signOut: async () => ({ error: down }) };
  assert.equal(await endSession(refused, SESSION), false, "it may still be live");
});

test("resolveSession names the live session for /login", async () => {
  assert.deepEqual(await resolveSession(null), { state: "unconfigured" });
  assert.deepEqual(await resolveSession(fakeClient({})), { state: "active", userId: "user-1", sessionId: SESSION });
  const ended = fakeClient({ getUser: async () => ({ data: { user: null }, error: new AuthSessionMissingError() }) });
  assert.deepEqual(await resolveSession(ended), { state: "signed_out", sessionId: SESSION });
  const none = fakeClient({ getClaims: async () => ({ data: null, error: null }) });
  assert.deepEqual(await resolveSession(none), { state: "signed_out", sessionId: null });
});

test("resolveAccess (write path) checks the session, getUser, then is_allowed sequentially", async () => {
  assert.deepEqual(await resolveAccess(null, SESSION), { state: "unconfigured" });

  let rpcCalls = 0;
  const signedOut = fakeClient({
    getUser: async () => ({ data: { user: null }, error: new AuthSessionMissingError() }),
    isAllowed: async () => {
      rpcCalls++;
      return { data: true, error: null };
    },
  });
  assert.deepEqual(await resolveAccess(signedOut, SESSION), { state: "signed_out" });
  assert.equal(rpcCalls, 0);

  const unavailable = fakeClient({
    isAllowed: async () => ({ data: null, error: new Error("schema missing") }),
  });
  assert.deepEqual(await resolveAccess(unavailable, SESSION), { state: "unavailable" });

  const notAllowed = fakeClient({
    isAllowed: async () => ({ data: false, error: null }),
  });
  assert.deepEqual(await resolveAccess(notAllowed, SESSION), { state: "no_access" });

  const okClient = fakeClient({});
  const access = await resolveAccess(okClient, SESSION);
  assert.equal(access.state, "owner");
  if (access.state === "owner") {
    assert.equal(access.userId, "user-1");
    assert.equal(access.supabase, okClient);
  }
});

test("resolveOwnerRead pre-checks claims before network and runs getUser, is_allowed and reads in parallel", async () => {
  let loadCalls = 0;
  assert.deepEqual(
    await resolveOwnerRead(null, async () => {
      loadCalls++;
      return "data";
    }),
    { state: "unconfigured" },
  );
  assert.equal(loadCalls, 0);

  let getUserCalls = 0;
  let rpcCalls = 0;
  const unverified = fakeClient({
    getClaims: async () => ({ data: null, error: new AuthInvalidJwtError("Invalid JWT signature") }),
    getUser: async () => {
      getUserCalls++;
      return { data: { user: { id: "user-1" } }, error: null };
    },
    isAllowed: async () => {
      rpcCalls++;
      return { data: true, error: null };
    },
  });
  assert.deepEqual(
    await resolveOwnerRead(unverified, async () => {
      loadCalls++;
      return "data";
    }),
    { state: "signed_out", sessionId: null },
  );
  assert.equal(getUserCalls, 0);
  assert.equal(rpcCalls, 0);
  assert.equal(loadCalls, 0);

  // Concurrency proof: getUser, is_allowed, and load all start before any resolves.
  const order: string[] = [];
  let releaseUser!: () => void;
  let releaseAllowed!: () => void;
  const userGate = new Promise<void>((resolve) => {
    releaseUser = resolve;
  });
  const allowedGate = new Promise<void>((resolve) => {
    releaseAllowed = resolve;
  });
  const ownerClient = fakeClient({
    getUser: async () => {
      order.push("getUser:start");
      await userGate;
      order.push("getUser:end");
      return { data: { user: { id: "user-1" } }, error: null };
    },
    isAllowed: async () => {
      order.push("is_allowed:start");
      await allowedGate;
      order.push("is_allowed:end");
      return { data: true, error: null };
    },
  });
  const result = await resolveOwnerRead(ownerClient, async () => {
    order.push("load:start");
    releaseUser();
    releaseAllowed();
    return { count: 42 };
  });
  assert.deepEqual(result, { state: "owner", userId: "user-1", sessionId: SESSION, data: { count: 42 } });
  assert.deepEqual(order.slice(0, 3), ["getUser:start", "is_allowed:start", "load:start"]);
});

test("resolveOwnerRead rejects ended sessions and discards loaded data (R1-1)", async () => {
  // Unexpired valid claims, but Auth reports the session was ended (getUser fails).
  const endedSession = fakeClient({
    getClaims: async () => ({ data: { claims: { sub: "user-1", role: "authenticated", session_id: SESSION } }, error: null }),
    getUser: async () => ({ data: { user: null }, error: new AuthSessionMissingError() }),
    isAllowed: async () => ({ data: true, error: null }),
  });
  assert.deepEqual(
    await resolveOwnerRead(endedSession, async () => ["private-workout-must-be-discarded"]),
    { state: "signed_out", sessionId: SESSION },
  );

  // A user other than the claims' isn't confirmed: no data, and no verdict on the session (R2-2).
  const mismatchedUser = fakeClient({
    getClaims: async () => ({ data: { claims: { sub: "user-1", role: "authenticated", session_id: SESSION } }, error: null }),
    getUser: async () => ({ data: { user: { id: "user-2" } }, error: null }),
  });
  assert.deepEqual(
    await resolveOwnerRead(mismatchedUser, async () => ["private-workout"]),
    { state: "unavailable", sessionId: SESSION },
  );

  // A getUser that throws gave no answer, so it isn't a sign-out; it still wins over a rejected load.
  const rejectedUser = fakeClient({
    getUser: async () => {
      throw new Error("auth down");
    },
  });
  assert.deepEqual(
    await resolveOwnerRead(rejectedUser, async () => {
      throw new Error("load failed");
    }),
    { state: "unavailable", sessionId: SESSION },
  );
});

test("resolveOwnerRead discards loaded data when off the allow-list or when is_allowed fails", async () => {
  const deniedClient = fakeClient({
    isAllowed: async () => ({ data: false, error: null }),
  });
  assert.deepEqual(
    await resolveOwnerRead(deniedClient, async () => ["should-be-discarded"]),
    { state: "no_access", sessionId: SESSION },
  );

  // Even if load rejects while is_allowed fails or denies, access error wins without crashing.
  const unavailableClient = fakeClient({
    isAllowed: async () => ({ data: null, error: new Error("db unreachable") }),
  });
  assert.deepEqual(
    await resolveOwnerRead(unavailableClient, async () => {
      throw new Error("query failed too");
    }),
    { state: "unavailable", sessionId: SESSION },
  );
  assert.deepEqual(
    await resolveOwnerRead(deniedClient, async () => {
      throw new Error("denied query threw");
    }),
    { state: "no_access", sessionId: SESSION },
  );
});

test("#54: resolveOwnerRead rethrows unexpected thrown reads once access succeeds and supports clean retries", async () => {
  const unexpected = new Error("unexpected load crash");
  await assert.rejects(
    resolveOwnerRead(fakeClient({}), async () => {
      throw unexpected;
    }),
    (err) => err === unexpected,
  );

  // First attempt fails allow-list check ("unavailable"), retry re-runs every check and recovers.
  let attempt = 0;
  const counts = { claims: 0, user: 0, allowed: 0, load: 0 };
  const recoveringClient = fakeClient({
    getClaims: async () => {
      counts.claims++;
      return { data: { claims: { sub: "user-1", role: "authenticated", session_id: SESSION } }, error: null };
    },
    getUser: async () => {
      counts.user++;
      return { data: { user: { id: "user-1" } }, error: null };
    },
    isAllowed: async () => {
      counts.allowed++;
      return attempt === 1 ? { data: null, error: new Error("temporary blip") } : { data: true, error: null };
    },
  });

  attempt = 1;
  assert.deepEqual(
    await resolveOwnerRead(recoveringClient, async () => {
      counts.load++;
      return { history: { ok: true }, metrics: { ok: true } };
    }),
    { state: "unavailable", sessionId: SESSION },
  );

  // Second attempt succeeds with weight-only read failure still returning owner state (distinct from DataUnavailable).
  attempt = 2;
  assert.deepEqual(
    await resolveOwnerRead(recoveringClient, async () => {
      counts.load++;
      return { history: { ok: true }, metrics: { ok: false } };
    }),
    { state: "owner", userId: "user-1", sessionId: SESSION, data: { history: { ok: true }, metrics: { ok: false } } },
  );
  assert.deepEqual(counts, { claims: 2, user: 2, allowed: 2, load: 2 });

  // Retry after session revocation routes to signed_out rather than bypassing access.
  const revokedClient = fakeClient({
    getUser: async () => ({ data: { user: null }, error: new AuthSessionMissingError() }),
  });
  assert.deepEqual(await resolveOwnerRead(revokedClient, async () => ({ ok: true })), { state: "signed_out", sessionId: SESSION });
});

test("#54: RetryButton state reflects pending feedback and ignores double taps while pending", () => {
  assert.deepEqual(retryButtonProps(false), { label: "Retry", disabled: false, ariaBusy: undefined });
  assert.deepEqual(retryButtonProps(true), { label: "Retrying…", disabled: true, ariaBusy: true });

  let refreshes = 0;
  let transitions = 0;
  const runTransition = (fn: () => void) => {
    transitions++;
    fn();
  };
  assert.equal(startRetry(false, runTransition, () => refreshes++), true);
  assert.equal(startRetry(true, runTransition, () => refreshes++), false);
  assert.deepEqual({ transitions, refreshes }, { transitions: 1, refreshes: 1 });
});
