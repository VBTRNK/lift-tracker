// Wave 2 Slice 1 (#16 + F14) unit tests: Home slim projection, `/history`
// metrics error isolation, canonical URLs & legacy redirects, `?saved=1`
// stripping, compact duration formatting, and bounded `?workout=` deep-target
// selection. Invented data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { missingChoices, presetPlan, templateFromPlan } from "../../src/domain/draft.ts";
import { formatDuration } from "../../src/domain/format.ts";
import { nextPreset } from "../../src/domain/rotation.ts";
import { ROUTINES } from "../../src/domain/routines.ts";
import type { BodyMetric, HomeWorkoutSummary } from "../../src/domain/types.ts";
import { resolveOwnerRead, type AccessClient } from "../../src/lib/access-core.ts";
import {
  HOME_WORKOUT_COLUMNS,
  loadHistoryPageData,
  loadHomeWorkouts,
  type HistoryRead,
  type PagedRead,
} from "../../src/lib/history.ts";
import {
  hasSavedParam,
  hashTargetId,
  historyHref,
  liftHref,
  oldLink,
  selectVisibleWorkouts,
  savedHref,
  stripSavedParam,
  workoutHref,
} from "../../src/lib/history-navigation.ts";
import { lift, sets, workout } from "./helpers.ts";

const SESSION = "5e551000-0000-4000-8000-000000000001";

function homeRow(
  id: string,
  started_at: string,
  exercises: HomeWorkoutSummary["exercises"],
  kind: "A" | "B" | "custom" | "import",
): HomeWorkoutSummary {
  if (kind === "A" || kind === "B") {
    return { id, started_at, ended_at: started_at, title: `Workout ${kind}`, source: "preset", routine_key: kind, exercises };
  }
  return {
    id,
    started_at,
    ended_at: started_at,
    title: "Made up",
    source: kind === "custom" ? "custom" : "strong_import",
    routine_key: null,
    exercises,
  };
}

function ownerClient(overrides: {
  getUser?: AccessClient["auth"]["getUser"];
  isAllowed?: () => PromiseLike<{ data: unknown; error: unknown }>;
} = {}): AccessClient {
  return {
    auth: {
      getUser:
        overrides.getUser ??
        (async () => ({ data: { user: { id: "owner-1" } }, error: null })),
      getClaims: async () => ({
        data: { claims: { sub: "owner-1", role: "authenticated", session_id: SESSION } },
        error: null,
      }),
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

test("#16: HomeWorkoutSummary covers rotation, remembered variants, and cross-source prefill without full Workout fields", () => {
  const rows: HomeWorkoutSummary[] = [
    homeRow("w1", "2026-01-05T17:00:00Z", [lift("chest_dip_bw", sets(0, 10, 9), "bw_plus")], "B"),
    homeRow("w2", "2026-01-07T17:00:00Z", [lift("incline_db_press", sets(20, 10, 9))], "A"),
    homeRow("w3", "2026-01-08T17:00:00Z", [lift("incline_db_press", sets(22.5, 8))], "custom"),
    homeRow("w4", "2026-01-09T17:00:00Z", [lift("chest_dip_bw", sets(5, 8), "bw_plus")], "import"),
  ];
  assert.equal(nextPreset(rows), "B");

  const planA = presetPlan(ROUTINES.A, rows);
  assert.equal(planA.prefill, true);
  assert.deepEqual(planA.previous.incline_db_press?.sets.map((s) => s.weight_kg), [22.5], "prefills from custom workout");

  const planB = presetPlan(ROUTINES.B, rows);
  assert.equal(planB.prefill, true);
  assert.equal(planB.choices[0].remembered, "chest_dip_bw");
  assert.deepEqual(planB.previous.chest_dip_bw?.sets.map((s) => s.weight_kg), [5], "prefills from strong_import workout");

  const firstB = presetPlan(ROUTINES.B, [rows[1]]);
  assert.equal(firstB.prefill, false);
  assert.deepEqual(missingChoices(firstB, {}).map((c) => c.label), ["Dip"]);
  assert.equal(templateFromPlan(ROUTINES.B, firstB, {}), null);
});

test("#16: loadHomeWorkouts reads the 7-column projection across all sources in (started_at, id) order", async () => {
  assert.equal(HOME_WORKOUT_COLUMNS, "id, started_at, ended_at, title, routine_key, source, exercises");
  const rows: HomeWorkoutSummary[] = [
    homeRow("a1", "2026-01-01T10:00:00Z", [lift("leg_press", sets(100, 10))], "A"),
    homeRow("c1", "2026-01-02T10:00:00Z", [lift("leg_press", sets(105, 10))], "custom"),
    homeRow("i1", "2026-01-03T10:00:00Z", [lift("leg_press", sets(110, 10))], "import"),
  ];
  const calls: { columns: string; count: string | undefined; orders: [string, boolean][]; range: [number, number] }[] = [];

  const fakeSupabase = {
    schema(schemaName: string) {
      assert.equal(schemaName, "lift_tracker");
      return {
        from(tableName: string) {
          assert.equal(tableName, "workouts");
          return {
            select(columns: string, options?: { count?: string }) {
              const orders: [string, boolean][] = [];
              const builder = {
                order(col: string, opts: { ascending: boolean }) {
                  orders.push([col, opts.ascending]);
                  return builder;
                },
                async range(from: number, to: number) {
                  calls.push({ columns, count: options?.count, orders, range: [from, to] });
                  return {
                    data: rows.slice(from, to + 1),
                    error: null,
                    count: options?.count === "exact" ? rows.length : null,
                  };
                },
              };
              return builder;
            },
          };
        },
      };
    },
  } as unknown as SupabaseClient;

  const read = await loadHomeWorkouts(fakeSupabase, 2);
  assert.deepEqual(read, { ok: true, rows, requests: 2 });
  assert.deepEqual(calls, [
    {
      columns: HOME_WORKOUT_COLUMNS,
      count: "exact",
      orders: [["started_at", true], ["id", true]],
      range: [0, 1],
    },
    {
      columns: HOME_WORKOUT_COLUMNS,
      count: undefined,
      orders: [["started_at", true], ["id", true]],
      range: [2, 3],
    },
  ]);
});

test("#16 (R1-1): loadHistoryPageData isolates returned, rejected, and thrown metrics failures without breaking owner reads", async () => {
  const sample = [workout("2026-02-01T10:00:00Z", [lift("incline_db_press", sets(20, 10))], "A")];
  const okHistory: HistoryRead = { ok: true, workouts: sample, requests: 1 };
  const okMetrics: PagedRead<BodyMetric> = {
    ok: true,
    rows: [{ logged_date: "2026-02-01", weight_kg: 80, waist_cm: null }],
    requests: 1,
  };

  // Both start concurrently.
  const order: string[] = [];
  let releaseHistory!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseHistory = resolve;
  });
  const concurrent = await loadHistoryPageData(
    async () => {
      order.push("history:start");
      await gate;
      order.push("history:end");
      return okHistory;
    },
    async () => {
      order.push("metrics:start");
      releaseHistory();
      return okMetrics;
    },
  );
  assert.deepEqual(order.slice(0, 2), ["history:start", "metrics:start"]);
  assert.deepEqual(concurrent, { history: okHistory, metrics: okMetrics });

  // Returned { ok: false } metrics read keeps owner state and workouts intact.
  const returnedFail = await resolveOwnerRead(ownerClient(), () =>
    loadHistoryPageData(
      async () => okHistory,
      async () => ({ ok: false }),
    ),
  );
  assert.deepEqual(returnedFail, {
    state: "owner",
    userId: "owner-1",
    sessionId: SESSION,
    data: { history: okHistory, metrics: { ok: false } },
  });

  // Rejected metrics promise is caught and mapped to { ok: false }.
  const rejectedMetrics = await resolveOwnerRead(ownerClient(), () =>
    loadHistoryPageData(
      async () => okHistory,
      async () => {
        throw new Error("body_metrics timeout");
      },
    ),
  );
  assert.deepEqual(rejectedMetrics, {
    state: "owner",
    userId: "owner-1",
    sessionId: SESSION,
    data: { history: okHistory, metrics: { ok: false } },
  });

  // Synchronous throw inside readMetrics is also isolated.
  const syncThrowMetrics = await resolveOwnerRead(ownerClient(), () =>
    loadHistoryPageData(
      async () => okHistory,
      () => {
        throw new Error("sync metrics crash");
      },
    ),
  );
  assert.deepEqual(syncThrowMetrics, {
    state: "owner",
    userId: "owner-1",
    sessionId: SESSION,
    data: { history: okHistory, metrics: { ok: false } },
  });

  // Unexpected history throw still propagates once access succeeds (#54).
  const boom = new Error("history crashed");
  await assert.rejects(
    resolveOwnerRead(ownerClient(), () =>
      loadHistoryPageData(
        async () => {
          throw boom;
        },
        async () => okMetrics,
      ),
    ),
    (err) => err === boom,
  );

  // Auth and allow-list failures still win cleanly even when both reads reject.
  const denied = await resolveOwnerRead(
    ownerClient({ isAllowed: async () => ({ data: false, error: null }) }),
    () =>
      loadHistoryPageData(
        async () => {
          throw new Error("history failed");
        },
        async () => {
          throw new Error("metrics failed");
        },
      ),
  );
  assert.deepEqual(denied, { state: "no_access", sessionId: SESSION });
});

test("#16 (R1-3), #85: canonical /history, /progress/lift, full-session links, and old-link redirects preserve encoded punctuation", () => {
  assert.equal(historyHref(), "/history#history");
  assert.equal(historyHref({ all: true }), "/history?history=all#history");
  assert.equal(
    liftHref("custom:reps:café+curl/1"),
    "/progress/lift?exercise=custom%3Areps%3Acaf%C3%A9%2Bcurl%2F1",
  );
  assert.equal(
    liftHref("custom:reps:café+curl/1", true),
    "/progress/lift?exercise=custom%3Areps%3Acaf%C3%A9%2Bcurl%2F1&history=all",
  );

  const id = "22222222-2222-4222-8222-000000000001";
  assert.equal(workoutHref(id), `/history?workout=${id}#workout-${id}`);
  assert.equal(workoutHref("w/1+2"), "/history?workout=w%2F1%2B2#workout-w%2F1%2B2");

  assert.equal(hashTargetId(""), null);
  assert.equal(hashTargetId("#"), null);
  assert.equal(hashTargetId("history"), null);
  assert.equal(hashTargetId("#history"), "history");
  assert.equal(hashTargetId(`#workout-${id}`), `workout-${id}`);
  assert.equal(hashTargetId("#workout-w%2F1%2B2"), "workout-w/1+2");
  assert.equal(hashTargetId("#%E0%A4%A"), "%E0%A4%A", "malformed percent encoding does not throw");

  assert.equal(oldLink("/", {}), null);
  assert.equal(oldLink("/", { saved: "1" }), null);
  assert.equal(oldLink("/", { history: "recent" }), null);
  assert.equal(oldLink("/", { history: "all" }), "/history?history=all#history");
  assert.equal(oldLink("/", { exercise: "" }), "/history#history");
  assert.equal(
    oldLink("/", { exercise: "custom:reps:café+curl/1" }),
    "/progress/lift?exercise=custom%3Areps%3Acaf%C3%A9%2Bcurl%2F1",
  );
  assert.equal(
    oldLink("/", { exercise: "incline_db_press", history: "all" }),
    "/progress/lift?exercise=incline_db_press&history=all",
  );
  assert.equal(oldLink("/history", { exercise: "" }), null);
  assert.equal(oldLink("/history", { exercise: "incline_db_press" }), "/progress/lift?exercise=incline_db_press");
});

test("F14 (NB-2), #44, #33: saved=<id> helper detects arrival flag and strips saved and rev while preserving other params and hash", () => {
  assert.equal(savedHref("0f-a"), "/?saved=0f-a");
  assert.equal(savedHref("0f-a", 0), "/?saved=0f-a&rev=0");
  assert.equal(hasSavedParam("?saved=0f-a"), true);
  assert.equal(hasSavedParam("?saved=0f-a&rev=2"), true);
  assert.equal(hasSavedParam("?foo=bar&saved=1"), true, "a page opened before #44 still sends 1");
  assert.equal(hasSavedParam("?saved="), false);
  assert.equal(hasSavedParam(""), false);

  assert.equal(stripSavedParam("/", "?saved=0f-a", ""), "/");
  assert.equal(stripSavedParam("/", "?saved=0f-a&rev=2", ""), "/");
  assert.equal(stripSavedParam("/", "?saved=1", "#top"), "/#top");
  assert.equal(stripSavedParam("/", "?foo=a+b&saved=1&rev=0&bar=2", "#section"), "/?foo=a+b&bar=2#section");
  assert.equal(stripSavedParam("/", "?foo=1", "#top"), null);
  assert.equal(stripSavedParam("/", "", ""), null);
});

test("F14 (NB-2, R2-NB-2): formatDuration omits zero-length Strong imports and floors elapsed time", () => {
  const start = "2026-03-01T17:00:00.000Z";
  const endAfter = (ms: number) => new Date(Date.parse(start) + ms).toISOString();

  // Zero-length strong_import (src/import/strong.ts:304 duration ?? 0) returns null.
  assert.equal(formatDuration(start, start, "strong_import"), null);
  assert.equal(formatDuration(start, "2026-03-01T17:00:00+00:00", "strong_import"), null);
  // Real Strong durations format normally.
  assert.equal(formatDuration(start, endAfter(45_000), "strong_import"), "<1m");
  assert.equal(formatDuration(start, endAfter(42 * 60_000 + 59_000), "strong_import"), "42m");

  // Non-import workouts floor elapsed seconds cleanly.
  assert.equal(formatDuration(start, start, "preset"), "0m");
  assert.equal(formatDuration(start, endAfter(500), "custom"), "0m");
  assert.equal(formatDuration(start, endAfter(1_000), "preset"), "<1m");
  assert.equal(formatDuration(start, endAfter(59_999), "preset"), "<1m");
  assert.equal(formatDuration(start, endAfter(60_000), "preset"), "1m");
  assert.equal(formatDuration(start, endAfter(42 * 60_000 + 30_000), "preset"), "42m");
  assert.equal(formatDuration(start, endAfter(59 * 60_000 + 59_000), "custom"), "59m");
  assert.equal(formatDuration(start, endAfter(60 * 60_000), "preset"), "1h");
  assert.equal(formatDuration(start, endAfter(75 * 60_000 + 40_000), "preset"), "1h 15m");
  assert.equal(formatDuration(start, endAfter(125 * 60_000), "custom"), "2h 5m");

  // Invalid or inverted timestamps return null safely.
  assert.equal(formatDuration(start, endAfter(-1_000), "preset"), null);
  assert.equal(formatDuration("not-a-date", start, "preset"), null);
});

test("F14 (R1-3), #85 M3/M5: selectVisibleWorkouts shows whole months up to 20, brings a linked older month whole, and puts Later on top", () => {
  const TODAY = "2026-12-27";
  // Build 32 workouts across 4 months: Sep (3), Oct (7), Nov (10), Dec (12) + 1 Later (28 Dec).
  const make = (prefix: string, month: string, count: number) =>
    Array.from({ length: count }, (_, i) => ({
      id: `${prefix}-${String(i + 1).padStart(2, "0")}`,
      started_at: `${month}-${String(i + 1).padStart(2, "0")}T17:00:00Z`,
    }));
  const sep = make("sep", "2026-09", 3);
  const oct = make("oct", "2026-10", 7);
  const nov = make("nov", "2026-11", 10);
  const dec = make("dec", "2026-12", 12);
  const later = { id: "later-01", started_at: "2026-12-27T23:30:00Z" }; // 28 Dec in Amsterdam
  const all = [...sep, ...oct, ...nov, ...dec];

  // Default preview: Dec (12) + Nov (10) = 22 whole-month workouts (>= 20), Show all 32 available.
  const base = selectVisibleWorkouts(all, TODAY, false, null);
  assert.deepEqual(base.months.map((m) => [m.month, m.count]), [["2026-12", 12], ["2026-11", 10]]);
  assert.equal(base.later.length, 0);
  assert.equal(base.shown.length, 22);
  assert.equal(base.shown[0].id, "dec-12");
  assert.equal(base.total, 32);
  assert.equal(base.hasMore, true);
  assert.equal(base.missingTarget, false);
  assert.equal(base.expandedId, null);

  // Target inside preview: keeps Dec + Nov, opens target.
  const inside = selectVisibleWorkouts(all, TODAY, false, "nov-05");
  assert.deepEqual(inside.months.map((m) => m.month), ["2026-12", "2026-11"]);
  assert.equal(inside.expandedId, "nov-05");
  assert.equal(inside.hasMore, true);
  assert.equal(inside.missingTarget, false);

  // Target in an older month: brings its whole month (Sep = 3), still skipping Oct, keeping Show all 32.
  const deep = selectVisibleWorkouts(all, TODAY, false, "sep-02");
  assert.deepEqual(deep.months.map((m) => [m.month, m.count]), [["2026-12", 12], ["2026-11", 10], ["2026-09", 3]]);
  assert.equal(deep.shown.length, 25);
  assert.equal(deep.expandedId, "sep-02");
  assert.equal(deep.total, 32);
  assert.equal(deep.hasMore, true);
  assert.equal(deep.missingTarget, false);

  // Missing/deleted target: shows preview months + missingTarget flag.
  const missing = selectVisibleWorkouts(all, TODAY, false, "w-deleted");
  assert.equal(missing.shown.length, 22);
  assert.equal(missing.expandedId, null);
  assert.equal(missing.hasMore, true);
  assert.equal(missing.missingTarget, true);

  // showAll: renders all 4 months without duplicating deep target.
  const full = selectVisibleWorkouts(all, TODAY, true, "sep-02");
  assert.deepEqual(full.months.map((m) => m.month), ["2026-12", "2026-11", "2026-10", "2026-09"]);
  assert.equal(full.shown.length, 32);
  assert.equal(full.shown.filter((w) => w.id === "sep-02").length, 1);
  assert.equal(full.expandedId, "sep-02");
  assert.equal(full.hasMore, false);

  // M5: Later workout stands on top, doesn't count toward the 20, is always shown, and opens like any other.
  const withLater = selectVisibleWorkouts([...all, later], TODAY, false, "later-01");
  assert.deepEqual(withLater.later.map((w) => w.id), ["later-01"]);
  assert.deepEqual(withLater.months.map((m) => [m.month, m.count]), [["2026-12", 12], ["2026-11", 10]]);
  assert.equal(withLater.shown[0].id, "later-01");
  assert.equal(withLater.shown.length, 23);
  assert.equal(withLater.total, 33);
  assert.equal(withLater.hasMore, true);
  assert.equal(withLater.expandedId, "later-01");
  assert.equal(withLater.missingTarget, false);

  // Only a Later workout and no counted workouts: shown is 1, months is empty, hasMore is false.
  const onlyLater = selectVisibleWorkouts([later], TODAY, false, null);
  assert.deepEqual(onlyLater.later.map((w) => w.id), ["later-01"]);
  assert.equal(onlyLater.months.length, 0);
  assert.equal(onlyLater.total, 1);
  assert.equal(onlyLater.hasMore, false);

  // When linked older month completes all workouts, hasMore is false.
  const twoMonthsPlusOne = [...sep, ...nov, ...dec];
  const completeByLink = selectVisibleWorkouts(twoMonthsPlusOne, TODAY, false, "sep-01");
  assert.equal(completeByLink.hasMore, false);

  // Empty history with missing target stays safe.
  const emptyMissing = selectVisibleWorkouts([], TODAY, false, "w-deleted");
  assert.deepEqual(emptyMissing, {
    later: [],
    months: [],
    shown: [],
    total: 0,
    hasMore: false,
    missingTarget: true,
    expandedId: null,
  });
});
