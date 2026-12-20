// Access resolution unit tests (ADR-005, ADR-009, ADR-012, #30).

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  resolveAccess,
  resolveOwnerRead,
  verifiedClaimsUserId,
  type AccessClient,
} from "../../src/lib/access-core.ts";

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
