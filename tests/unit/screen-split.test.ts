// Wave 2 Slice 1 (#16 + F14) unit tests: Home slim projection, `/history`
// metrics error isolation, interim `bw_plus` outage message, canonical URLs &
// legacy redirects, `?saved=1` stripping, compact duration formatting, and
// bounded `?workout=` deep-target selection. Invented data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { missingChoices, presetPlan, templateFromPlan } from "../../src/domain/draft.ts";
import { formatDuration } from "../../src/domain/format.ts";
import { e1rmPoints, liftPoints } from "../../src/domain/lift-graph.ts";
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
  e1rmEmptyMessage,
  hasSavedParam,
  hashTargetId,
  historyHref,
  legacyHistoryRedirect,
  selectVisibleWorkouts,
  stripSavedParam,
  workoutHref,
} from "../../src/lib/history-navigation.ts";
import { hold, lift, sets, timed, workout } from "./helpers.ts";

function homeRow(
  id: string,
  started_at: string,
  exercises: HomeWorkoutSummary["exercises"],
  kind: "A" | "B" | "custom" | "import",
): HomeWorkoutSummary {
  if (kind === "A" || kind === "B") {
    return { id, started_at, source: "preset", routine_key: kind, exercises };
  }
  return {
    id,
    started_at,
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
        data: { claims: { sub: "owner-1", role: "authenticated" } },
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

test("#16: loadHomeWorkouts reads the 5-column projection across all sources in (started_at, id) order", async () => {
  assert.equal(HOME_WORKOUT_COLUMNS, "id, started_at, routine_key, source, exercises");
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
  assert.deepEqual(denied, { state: "no_access" });
});

test("#16 (R1-1): metrics === null shows unavailable notice on bw_plus while weight_reps and duration charts still plot", () => {
  const bwExercise = { label: "Pull-up", metric_type: "bw_plus" as const };
  assert.equal(
    e1rmEmptyMessage(bwExercise, null),
    "Weigh-ins couldn't be loaded, so this estimate isn't available right now.",
  );
  assert.equal(
    e1rmEmptyMessage(bwExercise, []),
    "Save a weigh-in to estimate this lift: its 1RM counts body weight.",
  );
  assert.equal(
    e1rmEmptyMessage(bwExercise, [{ logged_date: "2026-02-01", weight_kg: null, waist_cm: 84 }]),
    "Save a weigh-in to estimate this lift: its 1RM counts body weight.",
  );
  assert.equal(
    e1rmEmptyMessage(bwExercise, [{ logged_date: "2026-02-01", weight_kg: 80, waist_cm: null }]),
    "No set of Pull-up has both a load and reps yet.",
  );
  assert.equal(
    e1rmEmptyMessage({ label: "Incline DB press", metric_type: "weight_reps" }, null),
    "No set of Incline DB press has both a load and reps yet.",
  );

  const history = [
    workout("2026-02-01T10:00:00Z", [
      lift("incline_db_press", sets(22.5, 8)),
      lift("pull_up", sets(0, 9), "bw_plus"),
      timed("copenhagen_plank", [hold(24)]),
    ], "A"),
  ];
  assert.equal(e1rmPoints(history, "incline_db_press", "weight_reps", () => null).length, 1);
  assert.equal(e1rmPoints(history, "pull_up", "bw_plus", () => null).length, 0);
  assert.deepEqual(
    liftPoints(history, "copenhagen_plank", "none").map((p) => p.best),
    [24],
  );
});

test("#16 (R1-3): canonical /history URLs, full-session links, and legacy / redirects preserve encoded punctuation", () => {
  assert.equal(historyHref(), "/history#history");
  assert.equal(historyHref({ all: true }), "/history?history=all#history");
  assert.equal(
    historyHref({ exercise: "custom:reps:café+curl/1" }),
    "/history?exercise=custom%3Areps%3Acaf%C3%A9%2Bcurl%2F1#history",
  );
  assert.equal(
    historyHref({ exercise: "custom:reps:café+curl/1", all: true }),
    "/history?exercise=custom%3Areps%3Acaf%C3%A9%2Bcurl%2F1&history=all#history",
  );

  const id = "22222222-2222-4222-8222-000000000001";
  assert.equal(workoutHref(id), `/history?workout=${id}#workout-${id}`);
  assert.equal(workoutHref("w/1+2"), "/history?workout=w%2F1%2B2#workout-w%2F1%2B2");

  assert.equal(hashTargetId(""), null);
  assert.equal(hashTargetId("#"), null);
  assert.equal(hashTargetId("history"), null);
  assert.equal(hashTargetId("#history"), "history");
  assert.equal(hashTargetId("#body-metrics"), "body-metrics");
  assert.equal(hashTargetId(`#workout-${id}`), `workout-${id}`);
  assert.equal(hashTargetId("#workout-w%2F1%2B2"), "workout-w/1+2");
  assert.equal(hashTargetId("#%E0%A4%A"), "%E0%A4%A", "malformed percent encoding does not throw");

  assert.equal(legacyHistoryRedirect({}), null);
  assert.equal(legacyHistoryRedirect({ saved: "1" }), null);
  assert.equal(legacyHistoryRedirect({ history: "recent" }), null);
  assert.equal(legacyHistoryRedirect({ history: "all" }), "/history?history=all#history");
  assert.equal(legacyHistoryRedirect({ exercise: "" }), "/history#history");
  assert.equal(
    legacyHistoryRedirect({ exercise: "custom:reps:café+curl/1" }),
    "/history?exercise=custom%3Areps%3Acaf%C3%A9%2Bcurl%2F1#history",
  );
  assert.equal(
    legacyHistoryRedirect({ exercise: "incline_db_press", history: "all" }),
    "/history?exercise=incline_db_press&history=all#history",
  );
});

test("F14 (NB-2): saved=1 helper detects arrival flag and strips only saved while preserving other params and hash", () => {
  assert.equal(hasSavedParam("?saved=1"), true);
  assert.equal(hasSavedParam("?foo=bar&saved=1"), true);
  assert.equal(hasSavedParam("?saved=0"), false);
  assert.equal(hasSavedParam(""), false);

  assert.equal(stripSavedParam("/", "?saved=1", ""), "/");
  assert.equal(stripSavedParam("/", "?saved=1", "#top"), "/#top");
  assert.equal(stripSavedParam("/", "?foo=a+b&saved=1&bar=2", "#section"), "/?foo=a+b&bar=2#section");
  assert.equal(stripSavedParam("/", "?saved=0&foo=1", "#top"), null);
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

test("F14 (R1-3): selectVisibleWorkouts bounds deep ?workout= renders and flags missing targets", () => {
  // Oldest first: w-01 .. w-25 (newestFirst is w-25 .. w-01).
  const all = Array.from({ length: 25 }, (_, i) => ({
    id: `w-${String(i + 1).padStart(2, "0")}`,
  }));

  // Default preview: newest 20, Show all available.
  const base = selectVisibleWorkouts(all, false, null);
  assert.equal(base.shown.length, 20);
  assert.equal(base.shown[0].id, "w-25");
  assert.equal(base.shown[19].id, "w-06");
  assert.equal(base.total, 25);
  assert.equal(base.hasMore, true);
  assert.equal(base.missingTarget, false);
  assert.equal(base.expandedId, null);

  // Target inside preview: stays 20 items, opens target.
  const inside = selectVisibleWorkouts(all, false, "w-22");
  assert.equal(inside.shown.length, 20);
  assert.equal(inside.expandedId, "w-22");
  assert.equal(inside.hasMore, true);
  assert.equal(inside.missingTarget, false);

  // Target beyond preview: bounded to 20 preview + 1 matched workout (not all 25), preserving Show all 25.
  const deep = selectVisibleWorkouts(all, false, "w-02");
  assert.equal(deep.shown.length, 21);
  assert.equal(deep.shown[20].id, "w-02");
  assert.equal(deep.expandedId, "w-02");
  assert.equal(deep.total, 25);
  assert.equal(deep.hasMore, true);
  assert.equal(deep.missingTarget, false);

  // Missing/deleted target: shows preview + missingTarget flag.
  const missing = selectVisibleWorkouts(all, false, "w-deleted");
  assert.equal(missing.shown.length, 20);
  assert.equal(missing.expandedId, null);
  assert.equal(missing.hasMore, true);
  assert.equal(missing.missingTarget, true);

  // showAll: renders all 25 and opens deep target without duplicating it.
  const full = selectVisibleWorkouts(all, true, "w-02");
  assert.equal(full.shown.length, 25);
  assert.equal(full.shown.filter((w) => w.id === "w-02").length, 1);
  assert.equal(full.expandedId, "w-02");
  assert.equal(full.hasMore, false);
  assert.equal(full.missingTarget, false);

  // 21 workouts targeting the 21st already renders every workout, so hasMore is false.
  const exact21 = selectVisibleWorkouts(all.slice(0, 21), false, "w-01");
  assert.equal(exact21.shown.length, 21);
  assert.equal(exact21.hasMore, false);

  // Empty history with missing target stays safe.
  const emptyMissing = selectVisibleWorkouts([], false, "w-deleted");
  assert.deepEqual(emptyMissing, {
    shown: [],
    total: 0,
    hasMore: false,
    missingTarget: true,
    expandedId: null,
  });
});
