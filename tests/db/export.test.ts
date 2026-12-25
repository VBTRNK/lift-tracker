// Local Supabase integration tests for Wave 4 Slice 1 (#37, R1-1):
// Verifies complete 1,001-row multi-page JSON export across both `workouts`
// and `body_metrics` against real PostgREST, and proves strict export reads
// fail closed when a row is deleted or shifted between pages on either table.
// Invented data only.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveAccess, verifiedClaims } from "../../src/lib/access-core.ts";
import { exportReaders, exportWith } from "../../src/lib/export-action.ts";

const REPO = join(import.meta.dirname, "..", "..");
const DB_CONTAINER = "supabase_db_lift-tracker";
const EMAIL_PATTERN = "export-test-%@example.test";
const STALE_AFTER = "1 hour";
const NOW = new Date("2026-12-25T12:00:00Z");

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
const owner = { id: randomUUID(), email: `export-test-owner-${tag}@example.test`, password: randomUUID() };
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
let stack: { url: string; publishableKey: string };
let client: SupabaseClient;
let sessionId: string;

function createUserSql(account: typeof owner): string {
  return `insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token,
      email_change_token_new, email_change, email_change_token_current, phone_change, phone_change_token,
      reauthentication_token)
    values (${quote(account.id)}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
      ${quote(account.email)}, extensions.crypt(${quote(account.password)}, extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', '', '', '', '');`;
}

function seed1001Rows() {
  sql(`
    delete from lift_tracker.workouts where owner_id = ${quote(owner.id)};
    delete from lift_tracker.body_metrics where owner_id = ${quote(owner.id)};

    insert into lift_tracker.workouts (id, owner_id, started_at, ended_at, title, note, routine_key, source, import_key, exercises)
    select
      gen_random_uuid(),
      ${quote(owner.id)},
      timestamptz '2020-01-01T10:00:00Z' + (g * interval '1 hour'),
      timestamptz '2020-01-01T10:45:00Z' + (g * interval '1 hour'),
      'Synthetic ' || g,
      null,
      'A',
      'preset',
      null,
      '[{"exercise_id":"incline_db_press","label":"Incline DB press","metric_type":"weight_reps","sets":[{"weight_kg":20,"reps":10,"duration_sec":null,"is_warmup":false}]}]'::jsonb
    from generate_series(1, 1001) as g;

    insert into lift_tracker.body_metrics (owner_id, logged_date, weight_kg, waist_cm)
    select
      ${quote(owner.id)},
      date '2020-01-01' + (g - 1),
      80.25,
      84.5
    from generate_series(1, 1001) as g;
  `);
}

/** Wraps a Supabase client to run `onPage(table, pageIndex)` right before each PostgREST query. */
function interceptPages(
  base: SupabaseClient,
  onPage: (table: string, pageIndex: number) => void,
): SupabaseClient {
  const counts = new Map<string, number>();
  return new Proxy(base, {
    get(target, prop, receiver) {
      if (prop !== "schema") return Reflect.get(target, prop, receiver);
      return (schemaName: string) => {
        const schemaClient = target.schema(schemaName);
        return new Proxy(schemaClient, {
          get(sTarget, sProp, sReceiver) {
            if (sProp !== "from") return Reflect.get(sTarget, sProp, sReceiver);
            return (table: string) => {
              const next = (counts.get(table) ?? 0) + 1;
              counts.set(table, next);
              onPage(table, next);
              return sTarget.from(table);
            };
          },
        });
      };
    },
  });
}

before(async () => {
  stack = localStack();
  sql(`delete from auth.users where email like '${EMAIL_PATTERN}' and created_at < now() - interval '${STALE_AFTER}';`);
  sql(`
    ${createUserSql(owner)}
    insert into lift_tracker.allowed_users (user_id) values (${quote(owner.id)});
  `);
  const jar = new Map<string, string>();
  client = createServerClient(stack.url, stack.publishableKey, {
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
  const signedIn = await client.auth.signInWithPassword({ email: owner.email, password: owner.password });
  assert.equal(signedIn.error, null);
  const claims = await verifiedClaims(client.auth);
  assert.equal(claims.state, "verified");
  sessionId = claims.sessionId;
});

after(() => {
  sql(`delete from auth.users where id = ${quote(owner.id)};`);
});

test("#37 R1-1 (local stack): stable 1,001-row export returns all 1,001 workouts and 1,001 body metrics", async () => {
  seed1001Rows();

  const result = await exportWith(
    { format: "json" },
    NOW,
    () => resolveAccess(client, sessionId),
    exportReaders,
  );

  assert.equal(result.status, "ok");
  const parsed = JSON.parse(result.content);
  assert.equal(parsed.schema_version, 1);
  assert.equal(parsed.workouts.length, 1001);
  assert.equal(parsed.workouts[0].title, "Synthetic 1");
  assert.equal(parsed.workouts[1000].title, "Synthetic 1001");
  assert.equal(parsed.body_metrics.length, 1001);
  assert.equal(parsed.body_metrics[0].logged_date, "2020-01-01");
  assert.equal(parsed.body_metrics[0].weight_kg, 80.25);
});

test("#37 R1-1 (local stack): deleting workout 1 between page 1 and page 2 fails export closed", async () => {
  seed1001Rows();

  const interleaved = interceptPages(client, (table, pageIndex) => {
    if (table === "workouts" && pageIndex === 2) {
      sql(`delete from lift_tracker.workouts where owner_id = ${quote(owner.id)} and title = 'Synthetic 1';`);
    }
  });

  const result = await exportWith(
    { format: "json" },
    NOW,
    () => resolveAccess(interleaved, sessionId),
    exportReaders,
  );

  assert.deepEqual(result, { status: "error" });
});

test("#37 R1-1 (local stack): deleting weigh-in 1 between page 1 and page 2 fails export closed", async () => {
  seed1001Rows();

  const interleaved = interceptPages(client, (table, pageIndex) => {
    if (table === "body_metrics" && pageIndex === 2) {
      sql(`delete from lift_tracker.body_metrics where owner_id = ${quote(owner.id)} and logged_date = '2020-01-01';`);
    }
  });

  const result = await exportWith(
    { format: "json" },
    NOW,
    () => resolveAccess(interleaved, sessionId),
    exportReaders,
  );

  assert.deepEqual(result, { status: "error" });
});

test("#37 R1-1 (local stack): simultaneous delete of workout 1 + insert of workout 1002 (same count) fails export closed", async () => {
  seed1001Rows();

  const interleaved = interceptPages(client, (table, pageIndex) => {
    if (table === "workouts" && pageIndex === 2) {
      sql(`
        delete from lift_tracker.workouts where owner_id = ${quote(owner.id)} and title = 'Synthetic 1';
        insert into lift_tracker.workouts (id, owner_id, started_at, ended_at, title, note, routine_key, source, import_key, exercises)
        values (
          gen_random_uuid(), ${quote(owner.id)},
          timestamptz '2020-01-01T10:00:00Z' + interval '1002 hours',
          timestamptz '2020-01-01T10:45:00Z' + interval '1002 hours',
          'Synthetic 1002', null, 'A', 'preset', null,
          '[{"exercise_id":"incline_db_press","label":"Incline DB press","metric_type":"weight_reps","sets":[{"weight_kg":20,"reps":10,"duration_sec":null,"is_warmup":false}]}]'::jsonb
        );
      `);
    }
  });

  const result = await exportWith(
    { format: "json" },
    NOW,
    () => resolveAccess(interleaved, sessionId),
    exportReaders,
  );

  assert.deepEqual(result, { status: "error" });
});
