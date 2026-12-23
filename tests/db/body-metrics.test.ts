// Local Supabase integration & concurrency tests for Wave 2 Slice 2 (F6, R1-4,
// R2-NB-3): exercises the real Postgres `body_metrics_one_value` check
// constraint, RLS policies, and conditional `UPDATE` in `clearWeighInMetricWith`
// alongside partial upserts (`saveWeighInWith`). Invented data only.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createServerClient } from "@supabase/ssr";
import { resolveAccess, verifiedClaims, type AccessClient } from "../../src/lib/access-core.ts";
import { clearWeighInMetricWith, saveWeighInWith } from "../../src/lib/body-metrics-actions.ts";
import { loadBodyMetrics } from "../../src/lib/history.ts";

const REPO = join(import.meta.dirname, "..", "..");
const DB_CONTAINER = "supabase_db_lift-tracker";
const EMAIL_PATTERN = "metrics-test-%@example.test";
const STALE_AFTER = "1 hour";
const TODAY = "2026-12-20";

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
const owner = { id: randomUUID(), email: `metrics-test-owner-${tag}@example.test`, password: randomUUID() };
const second = { id: randomUUID(), email: `metrics-test-second-${tag}@example.test`, password: randomUUID() };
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

function newClient() {
  const jar = new Map<string, string>();
  return createServerClient(stack.url, stack.publishableKey, {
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
}

async function signedInClient(account: typeof owner) {
  const client = newClient();
  const signedIn = await client.auth.signInWithPassword({ email: account.email, password: account.password });
  assert.equal(signedIn.error, null);
  return client;
}

/** Access as a page of the client's current session asks for it. */
async function accessFromPage<C extends AccessClient>(client: C) {
  const claims = await verifiedClaims(client.auth);
  return resolveAccess(client, claims.state === "verified" ? claims.sessionId : randomUUID());
}

async function readRow(client: ReturnType<typeof newClient>, date: string) {
  const loaded = await loadBodyMetrics(client);
  assert.equal(loaded.ok, true);
  return loaded.ok ? loaded.rows.find((row) => row.logged_date === date) ?? null : null;
}

before(() => {
  stack = localStack();
  sql(`delete from auth.users where email like '${EMAIL_PATTERN}' and created_at < now() - interval '${STALE_AFTER}';`);
  sql(`
    ${createUserSql(owner)}
    ${createUserSql(second)}
    insert into lift_tracker.allowed_users (user_id) values (${quote(owner.id)});
  `);
});

after(() => {
  sql(`delete from auth.users where id in (${quote(owner.id)}, ${quote(second.id)});`);
});

test("F6 (local stack): clears weight (incl. legacy two-decimal numeric(5,2)) or waist while rejecting rounded mismatch", async () => {
  const client = await signedInClient(owner);
  sql(`
    insert into lift_tracker.body_metrics (owner_id, logged_date, weight_kg, waist_cm)
    values
      (${quote(owner.id)}, '2026-12-01', 80.25, 84.5),
      (${quote(owner.id)}, '2026-12-02', 81.40, 85.0);
  `);

  let revalidations = 0;
  const revalidate = () => {
    revalidations++;
  };

  // Rounded display value (80.3) must NOT match legacy raw 80.25.
  const roundedMismatch = await clearWeighInMetricWith(
    "2026-12-01",
    "weight",
    80.3,
    () => accessFromPage(client),
    revalidate,
  );
  assert.deepEqual(roundedMismatch, { status: "stale" });
  assert.equal(revalidations, 1);
  assert.deepEqual(await readRow(client, "2026-12-01"), {
    logged_date: "2026-12-01",
    weight_kg: 80.25,
    waist_cm: 84.5,
  });

  // Exact raw 80.25 clears weight_kg and keeps waist_cm intact.
  const clearedWeight = await clearWeighInMetricWith(
    "2026-12-01",
    "weight",
    80.25,
    () => accessFromPage(client),
    revalidate,
  );
  assert.deepEqual(clearedWeight, { status: "cleared", date: "2026-12-01", metric: "weight" });
  assert.equal(revalidations, 2);
  assert.deepEqual(await readRow(client, "2026-12-01"), {
    logged_date: "2026-12-01",
    weight_kg: null,
    waist_cm: 84.5,
  });

  // Exact waist_cm clears waist and keeps weight_kg intact.
  const clearedWaist = await clearWeighInMetricWith(
    "2026-12-02",
    "waist",
    85,
    () => accessFromPage(client),
    revalidate,
  );
  assert.deepEqual(clearedWaist, { status: "cleared", date: "2026-12-02", metric: "waist" });
  assert.equal(revalidations, 3);
  assert.deepEqual(await readRow(client, "2026-12-02"), {
    logged_date: "2026-12-02",
    weight_kg: 81.4,
    waist_cm: null,
  });
});

test("F6 (local stack, R1-4): opposite concurrent clears never breach body_metrics_one_value; one clears and one returns stale", async () => {
  const clientA = await signedInClient(owner);
  const clientB = await signedInClient(owner);
  const dates = ["2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07"];

  for (const date of dates) {
    sql(`
      insert into lift_tracker.body_metrics (owner_id, logged_date, weight_kg, waist_cm)
      values (${quote(owner.id)}, ${quote(date)}, 80.25, 84.5);
    `);

    let revalidations = 0;
    const [weightRes, waistRes] = await Promise.all([
      clearWeighInMetricWith(date, "weight", 80.25, () => accessFromPage(clientA), () => {
        revalidations++;
      }),
      clearWeighInMetricWith(date, "waist", 84.5, () => accessFromPage(clientB), () => {
        revalidations++;
      }),
    ]);

    const statuses = [weightRes.status, waistRes.status].sort();
    assert.deepEqual(
      statuses,
      ["cleared", "stale"],
      `concurrent opposite clears on ${date} must return one cleared and one stale, never error`,
    );
    assert.equal(revalidations, 2);

    const row = await readRow(clientA, date);
    assert.ok(row !== null, "row stays persisted");
    if (weightRes.status === "cleared") {
      assert.deepEqual(row, { logged_date: date, weight_kg: null, waist_cm: 84.5 });
    } else {
      assert.deepEqual(row, { logged_date: date, weight_kg: 80.25, waist_cm: null });
    }
  }
});

test("F6 (local stack, R1-4): stale clear after replacement save preserves newer value; duplicate/last-value clears return stale; partial upserts keep blank sibling", async () => {
  const client = await signedInClient(owner);
  sql(`
    insert into lift_tracker.body_metrics (owner_id, logged_date, weight_kg, waist_cm)
    values (${quote(owner.id)}, '2026-12-10', 80.25, 84.5);
  `);

  // Replace weight with 80.6 while leaving waist blank (blank-means-keep).
  let revalidations = 0;
  const savedWeight = await saveWeighInWith(
    { date: "2026-12-10", weight: "80,6", waist: "" },
    TODAY,
    () => accessFromPage(client),
    () => {
      revalidations++;
    },
  );
  assert.deepEqual(savedWeight, { status: "saved", date: "2026-12-10" });
  assert.deepEqual(await readRow(client, "2026-12-10"), {
    logged_date: "2026-12-10",
    weight_kg: 80.6,
    waist_cm: 84.5,
  });

  // Stale same-metric clear referencing old 80.25 returns stale and preserves newer 80.6.
  const staleAfterReplace = await clearWeighInMetricWith(
    "2026-12-10",
    "weight",
    80.25,
    () => accessFromPage(client),
    () => {
      revalidations++;
    },
  );
  assert.deepEqual(staleAfterReplace, { status: "stale" });
  assert.deepEqual(await readRow(client, "2026-12-10"), {
    logged_date: "2026-12-10",
    weight_kg: 80.6,
    waist_cm: 84.5,
  });

  // Clear current weight 80.6 succeeds.
  const firstClear = await clearWeighInMetricWith(
    "2026-12-10",
    "weight",
    80.6,
    () => accessFromPage(client),
    () => {
      revalidations++;
    },
  );
  assert.deepEqual(firstClear, { status: "cleared", date: "2026-12-10", metric: "weight" });

  // Duplicate second clear returns stale.
  const duplicateClear = await clearWeighInMetricWith(
    "2026-12-10",
    "weight",
    80.6,
    () => accessFromPage(client),
    () => {
      revalidations++;
    },
  );
  assert.deepEqual(duplicateClear, { status: "stale" });

  // Attempting to clear the sole remaining metric returns stale and never breaches body_metrics_one_value.
  const soleMetricClear = await clearWeighInMetricWith(
    "2026-12-10",
    "waist",
    84.5,
    () => accessFromPage(client),
    () => {
      revalidations++;
    },
  );
  assert.deepEqual(soleMetricClear, { status: "stale" });
  assert.deepEqual(await readRow(client, "2026-12-10"), {
    logged_date: "2026-12-10",
    weight_kg: null,
    waist_cm: 84.5,
  });

  // Partial upsert restores weight while keeping waist unchanged; then updates waist keeping weight unchanged.
  const restoreWeight = await saveWeighInWith(
    { date: "2026-12-10", weight: "80,8", waist: "" },
    TODAY,
    () => accessFromPage(client),
    () => {
      revalidations++;
    },
  );
  assert.deepEqual(restoreWeight, { status: "saved", date: "2026-12-10" });
  assert.deepEqual(await readRow(client, "2026-12-10"), {
    logged_date: "2026-12-10",
    weight_kg: 80.8,
    waist_cm: 84.5,
  });

  const updateWaist = await saveWeighInWith(
    { date: "2026-12-10", weight: "", waist: "84,0" },
    TODAY,
    () => accessFromPage(client),
    () => {
      revalidations++;
    },
  );
  assert.deepEqual(updateWaist, { status: "saved", date: "2026-12-10" });
  assert.deepEqual(await readRow(client, "2026-12-10"), {
    logged_date: "2026-12-10",
    weight_kg: 80.8,
    waist_cm: 84,
  });
  assert.equal(revalidations, 7);
});

test("F6 (local stack): off-list account is denied and RLS blocks direct conditional updates", async () => {
  const ownerClient = await signedInClient(owner);
  const outsiderClient = await signedInClient(second);
  sql(`
    insert into lift_tracker.body_metrics (owner_id, logged_date, weight_kg, waist_cm)
    values (${quote(owner.id)}, '2026-12-15', 79.5, 83.5);
  `);

  let revalidations = 0;
  const denied = await clearWeighInMetricWith(
    "2026-12-15",
    "weight",
    79.5,
    () => accessFromPage(outsiderClient),
    () => {
      revalidations++;
    },
  );
  assert.deepEqual(denied, { status: "denied", signedOut: false });
  assert.equal(revalidations, 0);

  // Even calling PostgREST update directly as the off-list user cannot touch owner rows.
  const direct = await outsiderClient
    .schema("lift_tracker")
    .from("body_metrics")
    .update({ weight_kg: null })
    .eq("logged_date", "2026-12-15")
    .eq("weight_kg", 79.5)
    .not("waist_cm", "is", null)
    .select("logged_date");
  assert.equal(direct.error, null);
  assert.deepEqual(direct.data, []);

  assert.deepEqual(await readRow(ownerClient, "2026-12-15"), {
    logged_date: "2026-12-15",
    weight_kg: 79.5,
    waist_cm: 83.5,
  });
});

test("F6 (local stack, R1-1): failing is_allowed RPC after live session verification returns error with zero writes/revalidations while signed-out stays denied", async () => {
  const ownerClient = await signedInClient(owner);
  sql(`
    insert into lift_tracker.body_metrics (owner_id, logged_date, weight_kg, waist_cm)
    values (${quote(owner.id)}, '2026-12-16', 80.90, 84.5);
  `);

  let writeAttempts = 0;
  let revalidations = 0;

  // Real local Auth getUser() succeeds, while is_allowed RPC fails as on HTTP 503.
  const unavailableClient = {
    auth: ownerClient.auth,
    schema(name: "lift_tracker") {
      const realSchema = ownerClient.schema(name);
      return {
        rpc(fn: "is_allowed") {
          assert.equal(fn, "is_allowed");
          return Promise.resolve({ data: null, error: { message: "503 Service Unavailable" } });
        },
        from(table: "body_metrics") {
          writeAttempts++;
          return realSchema.from(table);
        },
      };
    },
  };

  const unavailableRes = await clearWeighInMetricWith(
    "2026-12-16",
    "weight",
    80.9,
    () => accessFromPage(unavailableClient),
    () => {
      revalidations++;
    },
  );
  assert.deepEqual(unavailableRes, { status: "error" });
  assert.equal(writeAttempts, 0);
  assert.equal(revalidations, 0);
  assert.deepEqual(await readRow(ownerClient, "2026-12-16"), {
    logged_date: "2026-12-16",
    weight_kg: 80.9,
    waist_cm: 84.5,
  });

  // Signed-out client still returns denied (signedOut: true) without touching the row.
  const signedOutClient = newClient();
  const signedOutRes = await clearWeighInMetricWith(
    "2026-12-16",
    "weight",
    80.9,
    () => accessFromPage(signedOutClient),
    () => {
      revalidations++;
    },
  );
  assert.deepEqual(signedOutRes, { status: "denied", signedOut: true });
  assert.equal(revalidations, 0);
  assert.deepEqual(await readRow(ownerClient, "2026-12-16"), {
    logged_date: "2026-12-16",
    weight_kg: 80.9,
    waist_cm: 84.5,
  });
});
