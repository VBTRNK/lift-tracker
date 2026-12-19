// S5 analytics with invented data: the lift graph (T9 "every point agrees
// with history"; estimated 1RM since #15), chart geometry (gaps, never zero), the weigh-in form
// (B7, D4; T9 "editing waist preserves weight"), the graph's ranges, the
// attendance summary (T2) and paged reads (N3).

import assert from "node:assert/strict";
import { test } from "node:test";
import { attendance, summarizeAttendance } from "../../src/domain/attendance.ts";
import { parseWeighIn, rangeStart } from "../../src/domain/body-metrics.ts";
import { linearScale, niceTicks, pathWithGaps } from "../../src/domain/chart.ts";
import { e1rmPoints, estimatedOneRepMax, liftPoints, loggedExercises, workoutsWith } from "../../src/domain/lift-graph.ts";
import { bodyWeightOn, roundWeight } from "../../src/domain/weight.ts";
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

const none = () => null;

test("#15: Epley, the same for every set; one rep is the load itself", () => {
  assert.equal(estimatedOneRepMax(100, 1), 100);
  assert.ok(Math.abs(estimatedOneRepMax(90, 3) - 99) < 1e-9, "load × (1 + reps / 30)");
  assert.ok(Math.abs(estimatedOneRepMax(22.5, 9) - 29.25) < 1e-9);
});

test("T9 (#15): one point per workout, its working set with the highest estimate", () => {
  const points = e1rmPoints(history, "incline_db_press", "weight_reps", none);
  assert.deepEqual(
    points.map((point) => [point.started_at.slice(0, 10), point.weight_kg, point.reps]),
    [
      ["2025-03-03", 20, 10],
      ["2025-03-10", 22.5, 7],
      ["2025-03-17", 22.5, 8],
    ],
    "22,5 × 7 (27,75) beats 20 × 11 (27,33); 22,5 × 8 (28,5) beats 20 × 12 (28)",
  );
});

test("T9 (#15): every point is the best estimate among the sets the dated log shows", () => {
  for (const point of e1rmPoints(history, "incline_db_press", "weight_reps", none)) {
    const logged = history.find((w) => w.id === point.workout_id)!;
    const estimates = logged.exercises
      .filter((entry) => entry.exercise_id === "incline_db_press")
      .flatMap((entry) => entry.sets)
      .filter((set) => !set.is_warmup)
      .map((set) => estimatedOneRepMax(set.weight_kg!, set.reps!));
    assert.equal(point.e1rm, Math.max(...estimates));
    assert.equal(point.e1rm, estimatedOneRepMax(point.weight_kg, point.reps));
  }
  assert.ok(
    e1rmPoints(history, "incline_db_press", "weight_reps", none).every((point) => point.weight_kg !== 10),
    "warm-ups never plot",
  );
});

test("#15: a bodyweight lift counts the body weight of that day, and has no points without one", () => {
  const dips = [
    workout("2025-01-01T10:00:00Z", [lift("chest_dip_bw", sets(null, 9), "bw_plus")], "import"),
    workout("2025-01-02T10:00:00Z", [lift("chest_dip_bw", [...sets(0, 10), ...sets(-10, 12)], "bw_plus")]),
    workout("2025-01-09T10:00:00Z", [lift("chest_dip_bw", sets(5, 8), "bw_plus")]),
  ];
  const metrics: BodyMetric[] = [
    { logged_date: "2025-01-05", weight_kg: 80, waist_cm: null },
    { logged_date: "2025-01-08", weight_kg: null, waist_cm: 85 },
  ];
  const points = e1rmPoints(dips, "chest_dip_bw", "bw_plus", bodyWeightOn(metrics));
  assert.deepEqual(
    points.map((point) => [point.started_at.slice(0, 10), point.body_kg, point.weight_kg, point.reps, point.e1rm]),
    [
      ["2025-01-02", 80, 0, 10, estimatedOneRepMax(80, 10)],
      ["2025-01-09", 80, 5, 8, estimatedOneRepMax(85, 8)],
    ],
    "a set without a recorded load gives no point; assisted 80 − 10 × 12 loses to 80 × 10",
  );
  assert.deepEqual(e1rmPoints(dips, "chest_dip_bw", "bw_plus", none), []);
});

test("body weight on a date: the latest reading on or before it, else the first after", () => {
  const on = bodyWeightOn([
    { logged_date: "2025-01-10", weight_kg: 81, waist_cm: null },
    { logged_date: "2025-01-03", weight_kg: 80, waist_cm: null },
    { logged_date: "2025-01-06", weight_kg: null, waist_cm: 84 },
  ]);
  assert.equal(on("2025-01-01"), 80);
  assert.equal(on("2025-01-03"), 80);
  assert.equal(on("2025-01-09"), 80);
  assert.equal(on("2025-01-10"), 81);
  assert.equal(on("2025-02-01"), 81);
  assert.equal(bodyWeightOn([])("2025-01-01"), null);
});

test("holds plot best seconds and have no estimate", () => {
  const holds = [
    workout("2025-02-01T10:00:00Z", [timed("copenhagen_plank", [hold(20), hold(25)])]),
    workout("2025-02-08T10:00:00Z", [timed("copenhagen_plank", [hold(30)])]),
  ];
  assert.deepEqual(liftPoints(holds, "copenhagen_plank", "none").map((point) => point.best), [25, 30]);
  assert.deepEqual(e1rmPoints(holds, "copenhagen_plank", "duration", none), []);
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
  assert.deepEqual(parseWeighIn({ date: "2026-03-30", weight: "80,2", waist: "" }, TODAY), {
    ok: true,
    value: { logged_date: "2026-03-30", weight_kg: 80.2 },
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
  assert.deepEqual(errors("2026-03-30", "80,25", ""), ["weight"], "one decimal for weight, never rounded");
  assert.equal(roundWeight(80.25), 80.3, "older two-decimal readings show one");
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
