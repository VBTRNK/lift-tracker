// Access resolution unit tests (ADR-005, ADR-009, ADR-012, #30).

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  resolveAccess,
  resolveOwnerRead,
  verifiedClaimsUserId,
  type AccessClient,
} from "../../src/lib/access-core.ts";
import { retryButtonProps, startRetry } from "../../src/lib/retry.ts";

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
          data: { claims: { sub: "user-1", role: "authenticated" } },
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

test("verifiedClaimsUserId requires verified authenticated claims with a non-empty sub", async () => {
  assert.equal(
    await verifiedClaimsUserId({
      getClaims: async () => ({ data: { claims: { sub: "owner-1", role: "authenticated" } }, error: null }),
    }),
    "owner-1",
  );
  assert.equal(
    await verifiedClaimsUserId({
      getClaims: async () => ({ data: null, error: null }),
    }),
    null,
  );
  assert.equal(
    await verifiedClaimsUserId({
      getClaims: async () => ({ data: { claims: { sub: "owner-1", role: "authenticated" } }, error: new Error("expired") }),
    }),
    null,
  );
  assert.equal(
    await verifiedClaimsUserId({
      getClaims: async () => ({ data: { claims: { sub: "owner-1", role: "anon" } }, error: null }),
    }),
    null,
  );
  assert.equal(
    await verifiedClaimsUserId({
      getClaims: async () => ({ data: { claims: { sub: "", role: "authenticated" } }, error: null }),
    }),
    null,
  );
  assert.equal(
    await verifiedClaimsUserId({
      getClaims: async () => {
        throw new Error("Invalid alg claim");
      },
    }),
    null,
  );
});

test("resolveAccess (write path) checks getUser then is_allowed sequentially", async () => {
  assert.deepEqual(await resolveAccess(null), { state: "unconfigured" });

  let rpcCalls = 0;
  const signedOut = fakeClient({
    getUser: async () => ({ data: { user: null }, error: null }),
    isAllowed: async () => {
      rpcCalls++;
      return { data: true, error: null };
    },
  });
  assert.deepEqual(await resolveAccess(signedOut), { state: "signed_out" });
  assert.equal(rpcCalls, 0);

  const unavailable = fakeClient({
    isAllowed: async () => ({ data: null, error: new Error("schema missing") }),
  });
  assert.deepEqual(await resolveAccess(unavailable), { state: "unavailable" });

  const notAllowed = fakeClient({
    isAllowed: async () => ({ data: false, error: null }),
  });
  assert.deepEqual(await resolveAccess(notAllowed), { state: "no_access" });

  let claimsCalled = 0;
  const okClient = fakeClient({
    getClaims: async () => {
      claimsCalled++;
      return { data: null, error: null };
    },
  });
  const access = await resolveAccess(okClient);
  assert.equal(access.state, "owner");
  if (access.state === "owner") {
    assert.equal(access.userId, "user-1");
    assert.equal(access.supabase, okClient);
  }
  assert.equal(claimsCalled, 0, "write path uses getUser, never getClaims");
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
    getClaims: async () => ({ data: null, error: new Error("bad signature") }),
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
    { state: "signed_out" },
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
  assert.deepEqual(result, { state: "owner", userId: "user-1", data: { count: 42 } });
  assert.deepEqual(order.slice(0, 3), ["getUser:start", "is_allowed:start", "load:start"]);
});

test("resolveOwnerRead rejects ended sessions and discards loaded data (R1-1)", async () => {
  // Unexpired valid claims, but Auth reports the session was ended (getUser fails).
  const endedSession = fakeClient({
    getClaims: async () => ({ data: { claims: { sub: "user-1", role: "authenticated" } }, error: null }),
    getUser: async () => ({ data: { user: null }, error: new Error("session_not_found") }),
    isAllowed: async () => ({ data: true, error: null }),
  });
  assert.deepEqual(
    await resolveOwnerRead(endedSession, async () => ["private-workout-must-be-discarded"]),
    { state: "signed_out" },
  );

  // Mismatched user ID between claims and getUser fails closed.
  const mismatchedUser = fakeClient({
    getClaims: async () => ({ data: { claims: { sub: "user-1", role: "authenticated" } }, error: null }),
    getUser: async () => ({ data: { user: { id: "user-2" } }, error: null }),
  });
  assert.deepEqual(
    await resolveOwnerRead(mismatchedUser, async () => ["private-workout"]),
    { state: "signed_out" },
  );

  // Rejected getUser wins over a rejected load or allow-list error.
  const rejectedUser = fakeClient({
    getUser: async () => {
      throw new Error("auth down");
    },
  });
  assert.deepEqual(
    await resolveOwnerRead(rejectedUser, async () => {
      throw new Error("load failed");
    }),
    { state: "signed_out" },
  );
});

test("resolveOwnerRead discards loaded data when off the allow-list or when is_allowed fails", async () => {
  const deniedClient = fakeClient({
    isAllowed: async () => ({ data: false, error: null }),
  });
  assert.deepEqual(
    await resolveOwnerRead(deniedClient, async () => ["should-be-discarded"]),
    { state: "no_access" },
  );

  // Even if load rejects while is_allowed fails or denies, access error wins without crashing.
  const unavailableClient = fakeClient({
    isAllowed: async () => ({ data: null, error: new Error("db unreachable") }),
  });
  assert.deepEqual(
    await resolveOwnerRead(unavailableClient, async () => {
      throw new Error("query failed too");
    }),
    { state: "unavailable" },
  );
  assert.deepEqual(
    await resolveOwnerRead(deniedClient, async () => {
      throw new Error("denied query threw");
    }),
    { state: "no_access" },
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
      return { data: { claims: { sub: "user-1", role: "authenticated" } }, error: null };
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
    { state: "unavailable" },
  );

  // Second attempt succeeds with weight-only read failure still returning owner state (distinct from DataUnavailable).
  attempt = 2;
  assert.deepEqual(
    await resolveOwnerRead(recoveringClient, async () => {
      counts.load++;
      return { history: { ok: true }, metrics: { ok: false } };
    }),
    { state: "owner", userId: "user-1", data: { history: { ok: true }, metrics: { ok: false } } },
  );
  assert.deepEqual(counts, { claims: 2, user: 2, allowed: 2, load: 2 });

  // Retry after session revocation routes to signed_out rather than bypassing access.
  const revokedClient = fakeClient({
    getUser: async () => ({ data: { user: null }, error: new Error("revoked") }),
  });
  assert.deepEqual(await resolveOwnerRead(revokedClient, async () => ({ ok: true })), { state: "signed_out" });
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
