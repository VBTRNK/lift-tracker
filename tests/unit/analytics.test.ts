// S5 analytics with invented data: the lift graph (T9 "matching load points
// agree with history"), chart geometry (gaps, never zero), the weigh-in form
// (B7, D4; T9 "editing waist preserves weight"), the graph's ranges, the
// attendance summary (T2) and paged reads (N3).

import assert from "node:assert/strict";
import { test } from "node:test";
import { attendance, summarizeAttendance } from "../../src/domain/attendance.ts";
import { parseWeighIn, rangeStart } from "../../src/domain/body-metrics.ts";
import { linearScale, niceTicks, pathWithGaps } from "../../src/domain/chart.ts";
import { loadKey } from "../../src/domain/decimal.ts";
import { defaultLoadKey, liftLoads, liftPoints, loggedExercises, workoutsWith } from "../../src/domain/lift-graph.ts";
import type { BodyMetric, LoggedSet } from "../../src/domain/types.ts";
import { readAllPages } from "../../src/lib/history.ts";
import { hold, lift, sets, timed, warmup, workout } from "./helpers.ts";

// Incline press: a load change mid-session, a warm-up, a session without the
// press, and a custom exercise.
const press = (setList: LoggedSet[]) => lift("incline_db_press", setList);
const history = [
  workout("2025-03-03T17:00:00Z", [press([warmup(10, 10), ...sets(20, 10, 9, 8)])], "A"),
  workout("2025-03-10T17:00:00Z", [press([...sets(20, 11, 10), ...sets(22.5, 7)])], "A"),
  workout("2025-03-12T17:00:00Z", [lift("custom:reps:hipthrust", sets(60, 12))], "custom"),
  workout("2025-03-17T17:00:00Z", [press([...sets(22.5, 8, 8), ...sets(20, 12)])], "A"),
];

test("T9: one point per workout, the best working set at exactly that load", () => {
  const points = liftPoints(history, "incline_db_press", loadKey(20));
  assert.deepEqual(
    points.map((point) => [point.started_at.slice(0, 10), point.best]),
    [
      ["2025-03-03", 10],
      ["2025-03-10", 11],
      ["2025-03-17", 12],
    ],
  );
  const heavier = liftPoints(history, "incline_db_press", loadKey(22.5));
  assert.deepEqual(heavier.map((point) => point.best), [7, 8], "a workout without a set at the load gives no point");
  assert.deepEqual(liftPoints(history, "incline_db_press", loadKey(10)), [], "warm-ups never plot");
});

test("T9: every point is a set the dated log shows", () => {
  for (const option of liftLoads(history, "incline_db_press")) {
    for (const point of liftPoints(history, "incline_db_press", option.key)) {
      const logged = history.find((w) => w.id === point.workout_id)!;
      const values = logged.exercises
        .flatMap((entry) => entry.sets)
        .filter((set) => !set.is_warmup && loadKey(set.weight_kg) === option.key)
        .map((set) => set.reps);
      assert.equal(point.best, Math.max(...(values as number[])));
    }
  }
});

test("loads: lightest first, a missing load first of all and apart from BW", () => {
  assert.deepEqual(
    liftLoads(history, "incline_db_press").map((option) => [option.weight_kg, option.sessions]),
    [
      [20, 3],
      [22.5, 2],
    ],
  );
  const dips = [
    workout("2025-01-01T10:00:00Z", [lift("chest_dip_bw", sets(null, 9), "bw_plus")], "import"),
    workout("2025-01-02T10:00:00Z", [lift("chest_dip_bw", [...sets(0, 10), ...sets(-10, 12)], "bw_plus")]),
  ];
  assert.deepEqual(liftLoads(dips, "chest_dip_bw").map((option) => option.key), ["none", "-1000", "0"]);
});

test("the graph starts at the most recent comparable load", () => {
  assert.equal(defaultLoadKey(history, "incline_db_press"), loadKey(22.5), "the latest workout's most-used load");
  const tie = [workout("2025-04-01T10:00:00Z", [press([...sets(20, 10), ...sets(22.5, 8)])])];
  assert.equal(defaultLoadKey(tie, "incline_db_press"), loadKey(22.5), "a tie goes to the load used last");
  const blankLatest = [
    ...history,
    workout("2025-03-24T17:00:00Z", [press([{ weight_kg: 25, reps: null, duration_sec: null, is_warmup: false }])]),
  ];
  assert.equal(defaultLoadKey(blankLatest, "incline_db_press"), loadKey(22.5), "a set without reps isn't comparable");
  assert.equal(defaultLoadKey(history, "pull_up"), null);
});

test("holds plot best seconds with no load", () => {
  const holds = [
    workout("2025-02-01T10:00:00Z", [timed("copenhagen_plank", [hold(20), hold(25)])]),
    workout("2025-02-08T10:00:00Z", [timed("copenhagen_plank", [hold(30)])]),
  ];
  const key = defaultLoadKey(holds, "copenhagen_plank")!;
  assert.equal(key, "none");
  assert.deepEqual(liftPoints(holds, "copenhagen_plank", key).map((point) => point.best), [25, 30]);
});

test("the exercise list covers catalogue and custom exercises found in history", () => {
  const listed = loggedExercises(history);
  assert.deepEqual(
    listed.map((entry) => [entry.id, entry.label, entry.sessions]),
    [
      ["custom:reps:hipthrust", "custom:reps:hipthrust", 1],
      ["incline_db_press", "Incline DB press", 3],
    ],
  );
  assert.deepEqual(
    workoutsWith(history, "incline_db_press").map((w) => w.started_at.slice(0, 10)),
    ["2025-03-17", "2025-03-10", "2025-03-03"],
  );
});

test("chart ticks are round and cover the data", () => {
  assert.deepEqual(niceTicks(7, 12, 4, 1), [6, 8, 10, 12]);
  assert.deepEqual(niceTicks(78.4, 80.2, 4, 0.5), [78, 78.5, 79, 79.5, 80, 80.5]);
  assert.deepEqual(niceTicks(10, 10, 4, 1), [9, 10, 11], "one value sits between two ticks");
  assert.deepEqual(niceTicks(0.1, 0.3, 2), [0.1, 0.2, 0.3], "no floating-point noise");
  const y = linearScale([0, 10], [100, 0]);
  assert.equal(y(5), 50);
  assert.equal(linearScale([3, 3], [0, 10])(3), 5, "a single point is centred");
});

test("T9: a missing average breaks the line instead of dropping to zero", () => {
  assert.equal(
    pathWithGaps([
      { x: 0, y: 10 },
      { x: 1, y: 11.04 },
      { x: 2, y: null },
      { x: 3, y: 12 },
      { x: 4, y: 13 },
    ]),
    "M0 10 L1 11 M3 12 L4 13",
  );
  assert.equal(pathWithGaps([{ x: 0, y: null }]), "");
});

const TODAY = "2026-03-31";

test("weigh-in: comma or point, only the submitted fields (B7, D4)", () => {
  assert.deepEqual(parseWeighIn({ date: "2026-03-30", weight: "80,25", waist: "" }, TODAY), {
    ok: true,
    value: { logged_date: "2026-03-30", weight_kg: 80.25 },
  });
  const waistOnly = parseWeighIn({ date: "2026-03-30", weight: " ", waist: "85.5" }, TODAY);
  assert.deepEqual(waistOnly, { ok: true, value: { logged_date: "2026-03-30", waist_cm: 85.5 } });
  assert.ok(waistOnly.ok && !("weight_kg" in waistOnly.value), "T9: a waist edit names no weight, so the stored one stays");
  assert.deepEqual(parseWeighIn({ date: TODAY, weight: "80", waist: "85" }, TODAY), {
    ok: true,
    value: { logged_date: TODAY, weight_kg: 80, waist_cm: 85 },
  });
});

test("weigh-in: refuses what the table would refuse or round", () => {
  const errors = (date: string, weight: string, waist: string) => {
    const result = parseWeighIn({ date, weight, waist }, TODAY);
    return result.ok ? null : Object.keys(result.errors).sort();
  };
  assert.deepEqual(errors("2026-03-30", "", ""), ["form"], "at least one value");
  assert.deepEqual(errors("2026-04-01", "80", ""), ["date"], "no future date");
  assert.deepEqual(errors("2026-02-30", "80", ""), ["date"], "a real date");
  assert.deepEqual(errors("", "80", ""), ["date"]);
  assert.deepEqual(errors("2026-03-30", "0", ""), ["weight"], "above zero");
  assert.deepEqual(errors("2026-03-30", "-80", ""), ["weight"]);
  assert.deepEqual(errors("2026-03-30", "500,01", ""), ["weight"]);
  assert.deepEqual(errors("2026-03-30", "80,255", ""), ["weight"], "two decimals for weight");
  assert.deepEqual(errors("2026-03-30", "", "85,25"), ["waist"], "one decimal for waist, never rounded");
  assert.deepEqual(errors("2026-03-30", "abc", "x"), ["waist", "weight"]);
  assert.equal(errors("2026-03-30", "500", "300"), null);
});

test("weight ranges end today; All starts at the first weight reading", () => {
  const metrics: BodyMetric[] = [
    { logged_date: "2025-06-01", weight_kg: null, waist_cm: 85 },
    { logged_date: "2025-06-03", weight_kg: 80, waist_cm: null },
  ];
  assert.equal(rangeStart("30d", TODAY, metrics), "2026-03-02");
  assert.equal(rangeStart("90d", TODAY, metrics), "2026-01-01");
  assert.equal(rangeStart("6m", TODAY, metrics), "2025-10-01");
  assert.equal(rangeStart("6m", "2026-08-31", metrics), "2026-03-01", "clamped to February's end, then the next day");
  assert.equal(rangeStart("all", TODAY, metrics), "2025-06-03", "a waist-only day doesn't start the weight range");
  assert.equal(rangeStart("all", TODAY, []), TODAY);
});

test("T2: the summary counts complete periods; the current one is apart", () => {
  const at = (id: string, started_at: string) => ({ id, started_at });
  const weeks = attendance(
    [at("a", "2025-01-06T17:00:00Z"), at("b", "2025-01-20T17:00:00Z"), at("c", "2025-01-27T17:00:00Z")],
    "week",
    new Date("2025-01-29T12:00:00Z"),
  );
  assert.deepEqual(summarizeAttendance(weeks), {
    periods: 4,
    active: 2,
    empty: 1,
    current: { start: "2025-01-27", count: 1, partial: true },
  });
  assert.deepEqual(summarizeAttendance([]), { periods: 0, active: 0, empty: 0, current: null });
});

test("N3: a paged read continues through short pages until it has the counted rows", async () => {
  const table = Array.from({ length: 7 }, (_, i) => i);
  const asked: [number, number, boolean][] = [];
  const read = await readAllPages<number>(async (from, to, countRows) => {
    asked.push([from, to, countRows]);
    // A `max_rows` of 2 cuts every page short.
    return { data: table.slice(from, Math.min(to + 1, from + 2)), error: null, count: countRows ? table.length : null };
  }, 3);
  assert.deepEqual(read, { ok: true, rows: table, requests: 4 });
  assert.deepEqual(asked[0], [0, 2, true], "only the first request counts");
  assert.deepEqual(asked[1], [2, 4, false]);
  const failed = await readAllPages(async () => ({ data: null, error: { message: "down" }, count: null }));
  assert.deepEqual(failed, { ok: false });
});
