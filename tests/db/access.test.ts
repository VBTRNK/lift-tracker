// Local Supabase integration test for #30 (R1-1):
// Verifies that retaining an unexpired synthetic JWT cookie after server-side
// sign-out is rejected by BOTH resolveOwnerRead (Home and /workout read path)
// and resolveAccess (write path), while live allow-listed sessions read data
// and off-list accounts receive no_access with zero rows.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createServerClient } from "@supabase/ssr";
import { endSession, resolveAccess, resolveOwnerRead, resolveSession } from "../../src/lib/access-core.ts";
import {
  loadBodyMetrics,
  loadHistory,
  loadHistoryPageData,
  loadHomeWorkouts,
  loadWorkoutSummaries,
} from "../../src/lib/history.ts";

const REPO = join(import.meta.dirname, "..", "..");
const DB_CONTAINER = "supabase_db_lift-tracker";
const EMAIL_PATTERN = "access-test-%@example.test";
const STALE_AFTER = "1 hour";

function sql(query: string): string {
  const run = spawnSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-At", "-q"],
    { input: query, encoding: "utf8" },
  );
  if (run.status !== 0) throw new Error(`psql failed: ${run.stderr}`);
  return run.stdout.trim();
}

function localStack(): { url: string; publishableKey: string } {
  const cli = join(REPO, "node_modules", "supabase", "dist", "supabase.js");
  const run = spawnSync(process.execPath, [cli, "status", "-o", "env"], { cwd: REPO, encoding: "utf8" });
  const read = (name: string) => new RegExp(`^${name}="?([^"\\r\\n]*)"?`, "m").exec(run.stdout)?.[1] ?? "";
  const url = read("API_URL");
  const publishableKey = read("PUBLISHABLE_KEY");
  if (run.status !== 0 || !url || !publishableKey) throw new Error("The local stack isn't running: npm run db:start");
  return { url, publishableKey };
}

const tag = randomUUID().slice(0, 8);
const owner = { id: randomUUID(), email: `access-test-owner-${tag}@example.test`, password: randomUUID() };
const second = { id: randomUUID(), email: `access-test-second-${tag}@example.test`, password: randomUUID() };
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
let stack: { url: string; publishableKey: string };

function createUserSql(account: typeof owner): string {
  return `insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token,
      email_change_token_new, email_change, email_change_token_current, phone_change, phone_change_token,
      reauthentication_token)
    values (${quote(account.id)}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
      ${quote(account.email)}, extensions.crypt(${quote(account.password)}, extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', '', '', '', '');`;
}

function clientFromCookies(initial: ReadonlyMap<string, string>) {
  const jar = new Map(initial);
  const client = createServerClient(stack.url, stack.publishableKey, {
    cookies: {
      getAll: () => [...jar.entries()].map(([name, value]) => ({ name, value })),
      setAll: (list) => {
        for (const { name, value } of list) {
          if (value === "") jar.delete(name);
          else jar.set(name, value);
        }
      },
    },
  });
  return { client, jar };
}

before(() => {
  stack = localStack();
  sql(`delete from auth.users where email like '${EMAIL_PATTERN}' and created_at < now() - interval '${STALE_AFTER}';`);
  sql(`
    ${createUserSql(owner)}
    ${createUserSql(second)}
    insert into lift_tracker.allowed_users (user_id) values (${quote(owner.id)});
    insert into lift_tracker.workouts (id, owner_id, started_at, ended_at, title, note, routine_key, source, import_key, exercises)
    values (
      ${quote(randomUUID())}, ${quote(owner.id)},
      '2026-01-10T17:00:00.000Z', '2026-01-10T18:00:00.000Z',
      'Synthetic A', null, 'A', 'preset', null,
      '[{"exercise_id":"incline_db_press","label":"Incline DB press","metric_type":"weight_reps","sets":[{"weight_kg":20,"reps":10,"duration_sec":null,"is_warmup":false}]}]'::jsonb
    );
  `);
});

after(() => {
  sql(`delete from auth.users where id in (${quote(owner.id)}, ${quote(second.id)});`);
});

test("#30 R1-1 (local stack): ended session with retained unexpired JWT is rejected on Home, /workout and write gates", async () => {
  // Sign in as owner and snapshot the unexpired SSR cookie jar before signing out.
  const { client: liveClient, jar: liveJar } = clientFromCookies(new Map());
  const signedIn = await liveClient.auth.signInWithPassword({ email: owner.email, password: owner.password });
  assert.equal(signedIn.error, null);
  const retainedCookies = new Map(liveJar);
  const live = await resolveSession(liveClient);
  assert.ok(live.state === "active");
  const { sessionId } = live;
  assert.equal(sessionId, sql(`select id from auth.sessions where user_id = ${quote(owner.id)};`));

  // Before sign-out: Home, /history, /weight, /workout reads and write gate all allow the owner.
  const homeBefore = await resolveOwnerRead(liveClient, (s) => loadHomeWorkouts(s));
  assert.equal(homeBefore.state, "owner");
  if (homeBefore.state === "owner") {
    assert.equal(homeBefore.data.ok && homeBefore.data.rows.length, 1);
  }
  const historyBefore = await resolveOwnerRead(liveClient, (s) =>
    loadHistoryPageData(
      () => loadHistory(s),
      () => loadBodyMetrics(s),
    ),
  );
  assert.equal(historyBefore.state, "owner");
  if (historyBefore.state === "owner") {
    assert.equal(historyBefore.data.history.ok && historyBefore.data.history.workouts.length, 1);
    assert.equal(historyBefore.data.metrics.ok, true);
  }
  const weightBefore = await resolveOwnerRead(liveClient, (s) => loadBodyMetrics(s));
  assert.equal(weightBefore.state, "owner");
  const workoutBefore = await resolveOwnerRead(liveClient, (s) => loadWorkoutSummaries(s));
  assert.equal(workoutBefore.state, "owner");
  if (workoutBefore.state === "owner") {
    assert.equal(workoutBefore.data.ok && workoutBefore.data.rows.length, 1);
  }
  assert.equal((await resolveAccess(liveClient, sessionId)).state, "owner");

  // End the session via normal local sign-out (removes row from auth.sessions).
  const signOut = await liveClient.auth.signOut({ scope: "local" });
  assert.equal(signOut.error, null);
  assert.equal(Number(sql(`select count(*) from auth.sessions where user_id = ${quote(owner.id)};`)), 0);

  // Replay the retained unexpired pre-sign-out cookies on fresh SSR clients:
  // all owner read gates (/, /history, /weight, /workout) and the write gate must return signed_out!
  const replayHome = await resolveOwnerRead(clientFromCookies(retainedCookies).client, (s) =>
    loadHomeWorkouts(s),
  );
  assert.deepEqual(replayHome, { state: "signed_out", sessionId });

  const replayHistory = await resolveOwnerRead(clientFromCookies(retainedCookies).client, (s) =>
    loadHistoryPageData(
      () => loadHistory(s),
      () => loadBodyMetrics(s),
    ),
  );
  assert.deepEqual(replayHistory, { state: "signed_out", sessionId });

  const replayWeight = await resolveOwnerRead(clientFromCookies(retainedCookies).client, (s) =>
    loadBodyMetrics(s),
  );
  assert.deepEqual(replayWeight, { state: "signed_out", sessionId });

  const replayWorkout = await resolveOwnerRead(clientFromCookies(retainedCookies).client, (s) =>
    loadWorkoutSummaries(s),
  );
  assert.deepEqual(replayWorkout, { state: "signed_out", sessionId });

  const replayWrite = await resolveAccess(clientFromCookies(retainedCookies).client, sessionId);
  assert.deepEqual(replayWrite, { state: "signed_out" });
});

test("#30 (local stack): live session off the allow-list receives no_access and zero rows", async () => {
  const { client } = clientFromCookies(new Map());
  const signedIn = await client.auth.signInWithPassword({ email: second.email, password: second.password });
  assert.equal(signedIn.error, null);

  let observedRows = -1;
  const read = await resolveOwnerRead(client, async (s) => {
    const res = await loadWorkoutSummaries(s);
    observedRows = res.ok ? res.rows.length : -1;
    return res;
  });
  assert.equal(read.state, "no_access");
  assert.equal(observedRows, 0, "RLS hides owner rows even during the parallel read");
  const session = await resolveSession(client);
  assert.ok(session.state === "active");
  assert.deepEqual(await resolveAccess(client, session.sessionId), { state: "no_access" });
});

test("sign-out (local stack): an old page's session id never ends the newer session", async () => {
  const signIn = async () => {
    const { client, jar } = clientFromCookies(new Map());
    const { error } = await client.auth.signInWithPassword({ email: owner.email, password: owner.password });
    assert.equal(error, null);
    const session = await resolveSession(client);
    assert.ok(session.state === "active");
    return { jar, sessionId: session.sessionId };
  };
  const a = await signIn();
  const signingOut = clientFromCookies(a.jar);
  assert.equal(await endSession(signingOut.client.auth, a.sessionId), true);
  // The cookies stay (R1-3), and Auth no longer accepts them.
  assert.deepEqual(await resolveSession(clientFromCookies(a.jar).client), {
    state: "signed_out",
    sessionId: a.sessionId,
  });

  // The same browser signs in again; a page left open from A then asks to end A.
  const b = await signIn();
  assert.notEqual(a.sessionId, b.sessionId);
  const late = clientFromCookies(b.jar);
  assert.equal(await endSession(late.client.auth, a.sessionId), true);
  assert.deepEqual(await resolveSession(clientFromCookies(late.jar).client), {
    state: "active",
    userId: owner.id,
    sessionId: b.sessionId,
  });
  // Nor can that page write through the newer session (R1-2).
  assert.deepEqual(await resolveAccess(clientFromCookies(b.jar).client, a.sessionId), { state: "signed_out" });
  assert.equal((await resolveAccess(clientFromCookies(b.jar).client, b.sessionId)).state, "owner");
  assert.equal(await endSession(clientFromCookies(b.jar).client.auth, b.sessionId), true);
  assert.equal(Number(sql(`select count(*) from auth.sessions where id = ${quote(b.sessionId)};`)), 0);
});
