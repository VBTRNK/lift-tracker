// Bodyweight lift graphs (#20) and the y-axis gutter (F12), ADR-015, with
// invented data.

import assert from "node:assert/strict";
import { test } from "node:test";
import { niceTicks, yAxisLeft } from "../../src/domain/chart.ts";
import { formatDecimal } from "../../src/domain/format.ts";
import { bodyweightPoints, type BodyweightSeries } from "../../src/domain/lift-graph.ts";
import { liftPlots } from "../../src/domain/lift-plot.ts";
import { recordsFor } from "../../src/domain/records.ts";
import type { LoggedSet, Workout } from "../../src/domain/types.ts";
import { hold, lift, sets, timed, warmup, workout } from "./helpers.ts";

const PULL_UP = { id: "pull_up", label: "Pull-up", metric_type: "bw_plus", unit_label: "kg added" } as const;
const pullUps = (...setList: LoggedSet[]) => lift("pull_up", setList, "bw_plus");
const day = (n: number) => `2026-03-${String(n).padStart(2, "0")}T17:00:00Z`;

function winners(history: readonly Workout[], series: BodyweightSeries) {
  return bodyweightPoints(history, "pull_up", series).map((point) => [
    point.started_at.slice(8, 10),
    point.weight_kg,
    point.reps,
  ]);
}

const EMPTY =
  "Chart tracks unassisted BW and weighted sets; assisted and unknown-load sets stay in the log below.";

test("#20: BW and weighted sets give separate points; assisted, unknown-load and warm-up sets give none", () => {
  const history = [
    workout(day(1), [pullUps(...sets(null, 15, 14))], "import"),
    workout(day(3), [pullUps(warmup(0, 20), ...sets(0, 9, 8))]),
    workout(day(5), [pullUps(...sets(0, 10), ...sets(5, 10), ...sets(10, 6), ...sets(-20, 16))]),
    workout(day(7), [pullUps(warmup(20, 3), ...sets(5, 8))]),
    workout(day(9), [pullUps(...sets(-10, 12))]),
  ];
  assert.deepEqual(winners(history, "bw"), [["03", 0, 9], ["05", 0, 10]]);
  assert.deepEqual(winners(history, "weighted"), [["05", 10, 6], ["07", 5, 8]], "the heaviest load wins, not the most reps");

  const plots = liftPlots(PULL_UP, history);
  assert.deepEqual(
    plots.map(({ id, label, title, summary, unit }) => ({ id, label, title, summary, unit })),
    [
      { id: "bw", label: "BW reps", title: "Best reps (BW)", summary: "Latest 10 reps · Best 10 reps", unit: "reps" },
      {
        id: "weighted",
        label: "Weighted",
        title: "Best added load",
        summary: "Latest BW +5 kg × 8 · Best BW +10 kg × 6",
        unit: "kg",
      },
    ],
    "BW reps opens first; each Latest is its own series' newest workout",
  );
  assert.deepEqual(plots.map((plot) => plot.points.map((point) => point.y)), [[9, 10], [10, 5]]);
  assert.ok(plots.every((plot) => plot.points.every((point) => point.note === null)), "no e1RM in the log");
});

test("#20: -0 is BW, a missing load is not", () => {
  const history = [
    workout(day(1), [pullUps(...sets(-0, 7))]),
    workout(day(3), [pullUps(...sets(null, 12))], "import"),
  ];
  assert.deepEqual(winners(history, "bw"), [["01", 0, 7]]);
  assert.ok(Object.is(bodyweightPoints(history, "pull_up", "bw")[0].weight_kg, 0));
  assert.deepEqual(winners(history, "weighted"), []);
});

test("#20: a set without reps never plots", () => {
  const blank = (reps: number | null): LoggedSet => ({ weight_kg: 0, reps, duration_sec: null, is_warmup: false });
  assert.deepEqual(winners([workout(day(1), [pullUps(blank(null), blank(0))])], "bw"), []);
});

test("#20: ties go to more reps at the load, then to the first set, over repeated instances", () => {
  const first = sets(5, 8);
  const second = sets(5, 8);
  const history = [
    workout(day(1), [pullUps(...sets(5, 6), ...sets(0, 11)), lift("leg_press", sets(100, 20)), pullUps(...first, ...second, ...sets(0, 11))]),
  ];
  const [weighted] = bodyweightPoints(history, "pull_up", "weighted");
  assert.equal(weighted.set, first[0]);
  const [bw] = bodyweightPoints(history, "pull_up", "bw");
  assert.equal(bw.set, history[0].exercises[0].sets[1]);

  const plots = liftPlots(PULL_UP, history);
  assert.equal(plots[0].points[0].set, bw.set, "the log bolds the plotted set");
  assert.equal(plots[1].points[0].set, first[0]);
});

test("#20: Best is the most load added, then the most reps; one rep reads as one", () => {
  const history = [
    workout(day(1), [pullUps(...sets(10, 5), ...sets(0, 1))]),
    workout(day(3), [pullUps(...sets(10, 7))]),
    workout(day(5), [pullUps(...sets(7.5, 12))]),
  ];
  const [bw, weighted] = liftPlots(PULL_UP, history);
  assert.equal(bw.summary, "Latest 1 rep · Best 1 rep");
  assert.equal(weighted.summary, "Latest BW +7,5 kg × 12 · Best BW +10 kg × 7");
});

test("#20: a lift with one kind of set opens on it alone; with neither it explains the empty chart", () => {
  const only = (...setList: LoggedSet[]) => liftPlots(PULL_UP, [workout(day(1), [pullUps(...setList)], "import")]);
  assert.deepEqual(only(...sets(5, 8)).map((plot) => plot.id), ["weighted"]);
  assert.deepEqual(only(...sets(0, 8)).map((plot) => plot.id), ["bw"]);

  const neither = only(...sets(-15, 8), ...sets(null, 9));
  assert.deepEqual(neither.map(({ id, summary, empty, points }) => ({ id, summary, empty, points })), [
    { id: "bw", summary: null, empty: EMPTY, points: [] },
  ]);
});

test("#20: per-load records still cover every load", () => {
  const history = [workout(day(1), [pullUps(...sets(0, 9), ...sets(5, 8), ...sets(-10, 12), ...sets(null, 15))], "import")];
  assert.deepEqual(
    recordsFor(history, "pull_up").loads.map((load) => [load.weight_kg, load.best]),
    [[0, 9], [5, 8], [-10, 12], [null, 15]],
  );
});

test("#20: a loaded lift keeps its estimated 1RM, summary and log note", () => {
  const press = sets(22.5, 8, 8);
  const history = [
    workout(day(1), [lift("incline_db_press", [warmup(30, 5), ...sets(20, 10)])], "A"),
    workout(day(3), [lift("incline_db_press", [...sets(20, 12), ...press])], "A"),
  ];
  const exercise = { id: "incline_db_press", label: "Incline DB press", metric_type: "weight_reps", unit_label: "kg per hand" } as const;
  const [plot, ...others] = liftPlots(exercise, history);
  assert.deepEqual(others, []);
  assert.equal(plot.title, "Estimated 1RM, per hand");
  assert.equal(plot.summary, "Latest 28,5 kg (22,5 kg × 8) · Best 28,5 kg (22,5 kg × 8)");
  assert.deepEqual(plot.points.map((point) => point.note), ["e1RM 26,7 kg", "e1RM 28,5 kg"]);
  assert.equal(plot.points[1].set, press[0]);
  assert.equal(liftPlots(exercise, [])[0].empty, "No set of Incline DB press has both a load and reps yet.");
});

test("#20 (R2-1): a timed hold keeps its seconds, with no summary, bold set or note", () => {
  const history = [
    workout(day(1), [timed("copenhagen_plank", [hold(20), hold(25)])]),
    workout(day(3), [timed("copenhagen_plank", [hold(30)])]),
  ];
  const exercise = { id: "copenhagen_plank", label: "Copenhagen plank", metric_type: "duration", unit_label: "s per side" } as const;
  const [plot, ...others] = liftPlots(exercise, history);
  assert.deepEqual(others, []);
  assert.equal(plot.title, "Best hold per workout, s per side");
  assert.equal(plot.summary, null);
  assert.deepEqual(plot.points.map(({ y, set, note }) => ({ y, set, note })), [
    { y: 25, set: null, note: null },
    { y: 30, set: null, note: null },
  ]);
});

test("#20: rep ticks are whole numbers", () => {
  assert.deepEqual(niceTicks(5, 14, 4, 1), [5, 7.5, 10, 12.5, 15], "holds and loads keep their ticks");
  assert.deepEqual(niceTicks(5, 14, 4, 1, true), [5, 10, 15]);
  for (let min = 1; min <= 40; min++) {
    for (let max = min; max <= 120; max++) {
      const ticks = niceTicks(min, max, 4, 1, true);
      assert.ok(ticks.every(Number.isInteger) && ticks[0] <= min && ticks[ticks.length - 1] >= max, `${min}..${max}: ${ticks}`);
    }
  }
});

test("F12: the y-axis gutter grows with the widest tick label", () => {
  assert.equal(yAxisLeft([]), 40);
  assert.equal(yAxisLeft(["8", "10"]), 40);
  assert.equal(yAxisLeft(["82,5", "1000"]), 40);
  assert.equal(yAxisLeft(["225", "225,5"]), 44);
  assert.equal(yAxisLeft(["998,5", "999", "999,5", "1000"]), 44);
  assert.equal(yAxisLeft(["1000", "1002,5"]), 52);
  // Room for every label at 7 units a character, 6 of them the gap to the plot.
  for (const label of ["225,5", "1332,5"]) assert.ok(yAxisLeft([label]) - 6 - label.length * 7 > 0, label);
  assert.equal(yAxisLeft(niceTicks(998.5, 1000, 4, 0.5).map(formatDecimal)), 44);
});
