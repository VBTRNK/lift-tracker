// S4 unit tests (#85): weekly plan (P1–P4), 12-month strip (M1–M2), lift rows,
// ranges, charts, and order (L1–L5), old links and missing lifts (L6, X1),
// plus random-history verification against raw working-set counts.
// Invented data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, attendance, counted, localDate } from "../../src/domain/attendance.ts";
import { rangeStart } from "../../src/domain/body-metrics.ts";
import { formatMonthHeading } from "../../src/domain/format.ts";
import { loggedExercises, workoutsWith } from "../../src/domain/lift-graph.ts";
import { liftPlots } from "../../src/domain/lift-plot.ts";
import {
  buildYearStrip,
  liftChart,
  liftOrder,
  liftPreview,
  liftRowText,
  liftSeries,
  liftView,
  rangeFrom,
  weeklySetsLabel,
  weeklySetsRows,
  weekPlan,
  yearMonths,
} from "../../src/domain/progress.ts";
import { DEFAULT_ROUTINE_LIST, type Routine } from "../../src/domain/routines.ts";
import type { ExerciseEntry, LoggedSet, MetricType, Workout } from "../../src/domain/types.ts";
import { summarizeWeeklyVolume, volumeGroupFor } from "../../src/domain/volume.ts";
import { liftHref, oldLink, resolveLiftPage } from "../../src/lib/history-navigation.ts";
import { loadRoutines, type RoutinesRead, type StoredRoutineRow } from "../../src/lib/routines.ts";

const NOW = new Date("2026-12-27T10:00:00Z");
const [A, B] = DEFAULT_ROUTINE_LIST;

let seq = 0;
const sets = (kg: number | null, ...reps: number[]): LoggedSet[] =>
  reps.map((r) => ({ weight_kg: kg, reps: r, duration_sec: null, is_warmup: false }));
const hold = (...s: number[]): LoggedSet[] =>
  s.map((d) => ({ weight_kg: null, reps: null, duration_sec: d, is_warmup: false }));
const ex = (id: string, list: LoggedSet[], metric: MetricType = "weight_reps"): ExerciseEntry =>
  metric === "duration"
    ? { exercise_id: id, label: id, metric_type: metric, timing: "per_side", sets: list }
    : { exercise_id: id, label: id, metric_type: metric, sets: list };
const wo = (at: string, kind: string, exercises: ExerciseEntry[]): Workout => {
  const start = new Date(at);
  const base = {
    id: `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
    started_at: start.toISOString(),
    ended_at: new Date(+start + 3.6e6).toISOString(),
    title: kind,
    note: null,
    exercises,
  };
  if (kind === "import") return { ...base, source: "strong_import", routine_key: null, import_key: `made-up-${seq}` };
  if (kind === "custom") return { ...base, source: "custom", routine_key: null, import_key: null };
  return { ...base, source: "preset", routine_key: kind, import_key: null };
};

test("#85 P1/P4: weekPlan reads rotation sets, isolates unreadable routines outside rotation, and handles errors", async () => {
  const read = (rows: StoredRoutineRow[] | null, code?: string): Promise<RoutinesRead> => {
    const answer = { data: rows, error: code ? { code } : null };
    const q = {
      select: () => q,
      order: () => q,
      then: (done: (a: typeof answer) => unknown) => Promise.resolve(answer).then(done),
    };
    return loadRoutines({
      schema: () => ({ from: () => q }),
    } as unknown as Parameters<typeof loadRoutines>[0]);
  };
  const row = (r: Routine, other: Record<string, unknown> = {}) =>
    ({
      routine_key: r.key,
      title: r.title,
      position: r.position,
      in_rotation: r.in_rotation,
      slots: r.slots,
      revision: 1,
      ...other,
    }) as StoredRoutineRow;
  const total = (p: Record<string, number> | null) =>
    p && Object.values(p).reduce((a, b) => a + b, 0);

  const both = weekPlan(await read([row(A), row(B)]))!;
  assert.deepEqual(both, {
    Chest: 6,
    Back: 6,
    Shoulders: 4,
    Arms: 4,
    Quads: 2,
    Hamstrings: 2,
    Calves: 4,
    Core: 3,
  });
  assert.equal(total(both), 31);
  assert.equal(total(weekPlan(await read([]))), 31, "empty table uses built-in A and B");
  assert.equal(total(weekPlan(await read(null, "PGRST205"))), 31, "missing table uses built-in A and B");

  const C: Routine = {
    key: "r_00000001",
    title: "Workout C",
    position: 2,
    in_rotation: true,
    slots: (
      [
        ["leg_press", 4],
        ["treadmill", 1],
        ["custom:reps:hipthrust", 3],
      ] as const
    ).map(([id, count], i) => ({
      ...A.slots[0],
      slot: String(i + 1),
      exercise_ids: [id],
      sets: count,
      target: null,
    })),
  };
  const three = weekPlan({
    status: "ok",
    items: [A, B, C].map((routine) => ({ status: "ok", routine })),
  })!;
  assert.deepEqual([total(three), three.Quads, three.Other], [38, 6, 3]);

  // Every variant of a slot in built-in A and B belongs to the same muscle group (P5).
  for (const r of [A, B]) {
    for (const s of r.slots) {
      assert.equal(new Set(s.exercise_ids.map((id) => volumeGroupFor(id))).size, 1);
    }
  }

  const failed = await read(null, "57014");
  assert.deepEqual([failed.status, weekPlan(failed)], ["error", null]);

  for (const [what, broken, want] of [
    ["B in rotation can't be read", { slots: "broken" }, null],
    ["B outside rotation can't be read", { slots: "broken", in_rotation: false }, 15],
    ["B can't be read and in_rotation invalid", { slots: "broken", in_rotation: "?" }, null],
  ] as const) {
    const r = await read([row(A), row(B, broken)]);
    const item = r.status === "ok" ? r.items.find((x) => x.status === "invalid") : null;
    assert.ok(item, what);
    assert.equal(total(weekPlan(r)), want, what);
  }

  assert.equal(
    weekPlan(await read([row(A, { in_rotation: false }), row(B, { in_rotation: false })])),
    null,
    "nothing in rotation yields null plan",
  );

  // P3: Other shows when any of done, plan, or 4w avg is non-zero.
  const emptyVol = summarizeWeeklyVolume([], NOW);
  assert.equal(weeklySetsRows(emptyVol, both).length, 8);
  const withOtherPlan = weeklySetsRows(emptyVol, three);
  assert.equal(withOtherPlan.length, 9);
  assert.deepEqual(withOtherPlan[8], { group: "Other", done: 0, plan: 3, avg: 0 });
  assert.match(weeklySetsLabel(withOtherPlan, true), /Other 0 done, 3 planned, 4-week average 0$/);
  assert.match(weeklySetsLabel(weeklySetsRows(emptyVol, null), false), /Chest 0 done, no plan/);
});

test("#85 M1/M2/M4: yearMonths, buildYearStrip and formatMonthHeading agree on counted workouts", () => {
  const row = ex("leg_press", sets(100, 10));
  const dec = ["02", "07", "09", "11", "14", "16", "21", "23", "26"].map((d, i) =>
    wo(`2026-12-${d}T17:00:00Z`, i % 2 ? "B" : "A", [row]),
  );
  const second = wo("2026-12-26T19:00:00Z", "custom", [row]);
  const later = wo("2026-12-27T23:15:00Z", "import", [row]); // 2026-12-28 in Amsterdam
  const list = [...dec, second, later];

  assert.equal(localDate(later.started_at), "2026-12-28");
  assert.equal(attendance(list, "month", NOW).at(-1)!.count, 11);

  const months = yearMonths(list, NOW);
  assert.equal(months.length, 12);
  assert.deepEqual(months.at(-1), { month: "2026-12", count: 10, days: 9 });
  assert.equal(counted(list, localDate(NOW)).length, 10);
  assert.equal(list.length - counted(list, localDate(NOW)).length, 1);

  assert.deepEqual(yearMonths([], NOW), []);
  assert.deepEqual(yearMonths([later], NOW), []);
  assert.equal(buildYearStrip([], NOW), null);
  assert.equal(buildYearStrip([later], NOW), null);

  const strip = buildYearStrip(list, NOW)!;
  assert.equal(strip.total, 10);
  assert.equal(strip.months.length, 12);
  assert.equal(strip.cells.filter((c) => c.active).length, 9, "two workouts on 26 Dec are one square");
  assert.equal(strip.cells.length, 361, "Jan 1 through Dec 27 inclusive; Dec 28–31 not drawn");
  assert.match(strip.label, /^Workouts per month: Jan 0, .*, Dec 10$/);

  assert.equal(formatMonthHeading("2026-12", "2026-12-27"), "December");
  assert.equal(formatMonthHeading("2025-12", "2026-12-27"), "December 2025");
});

test("#85 L2–L5: lift preview, ranges, chart, and bodyweight series edges", () => {
  const press = (at: string, kg: number | null, ...r: number[]) =>
    wo(at, "A", [ex("incline_db_press", sets(kg, ...r))]);
  const I = (list: Workout[], now = NOW) => liftPreview(list, "incline_db_press", "weight_reps", now);
  const pull = (at: string, ...s: LoggedSet[][]) =>
    wo(at, "A", [ex("pull_up", s.flat(), "bw_plus")]);
  const P = (list: Workout[]) => liftPreview(list, "pull_up", "bw_plus", NOW);
  const of = (list: Workout[], id: string) => loggedExercises(list).find((e) => e.id === id)!;

  assert.deepEqual(
    [rangeFrom("3m", NOW), rangeFrom("1y", NOW), rangeFrom("3m", new Date("2026-05-31T10:00:00Z"))],
    ["2026-09-28", "2025-12-28", "2026-03-01"],
  );
  for (let d = "2023-12-25"; d < "2028-03-05"; d = addDays(d, 1)) {
    assert.equal(rangeFrom(6, new Date(`${d}T12:00:00Z`)), rangeStart("6m", d, []));
  }

  // Amsterdam midnight edges: 27 Sep 23:59 vs 28 Sep 00:01; 27 Dec 23:59 vs 28 Dec 00:01.
  const out = press("2026-09-27T21:59:00Z", 20, 10);
  const in1 = press("2026-09-27T22:01:00Z", 20, 10);
  const in2 = press("2026-12-27T22:59:00Z", 20, 10);
  const out2 = press("2026-12-27T23:01:00Z", 25, 10);
  assert.deepEqual(
    [I([out]), I([in1]), I([in2])].map((r) => [r.value, r.change, r.trend.length, Boolean(r.grey)]),
    [
      [26.7, null, 0, true],
      [26.7, null, 1, false],
      [26.7, null, 1, false],
    ],
  );
  assert.deepEqual([I([out2]).value, I([out2]).trend.length], [null, 0]);
  assert.deepEqual(
    [
      liftChart([out], of([out], "incline_db_press"), "3m", NOW).text,
      liftChart([out], of([out], "incline_db_press"), "1y", NOW).points.length,
    ],
    ["No points in this range.", 1],
  );

  // Future import does not move row, top, or chart; stays on top of list.
  const mine = [press("2026-10-05T17:00:00Z", 18, 10), press("2026-12-26T17:00:00Z", 20, 10)];
  const more = [...mine, out2];
  const lift = of(more, "incline_db_press");
  assert.deepEqual(I(more), I(mine));
  for (const range of ["3m", "1y", "all"] as const) {
    assert.deepEqual(liftChart(more, lift, range, NOW), liftChart(mine, lift, range, NOW));
  }
  assert.deepEqual([workoutsWith(more, lift.id).length, workoutsWith(more, lift.id)[0].id], [3, out2.id]);
  const nextDay = new Date("2026-12-28T10:00:00Z");
  assert.deepEqual([I(more, nextDay).value, I(more, nextDay).trend.length], [33.3, 3]);
  assert.deepEqual(I([...mine, mine[1]]), I(mine), "duplicate workout gives one point");

  // Older workouts outside 3M do not affect change.
  const older = I([press("2026-06-01T17:00:00Z", 14, 10), press("2026-09-20T17:00:00Z", 16, 10), ...mine]);
  assert.deepEqual([older.change, older.since, older.trend.length], [2.7, "2026-10-05", 2]);
  assert.equal(I([press("2026-12-26T17:00:00Z", 20, 10)]).change, null);

  // Assisted / unknown loads.
  const bwOld = pull("2026-06-01T17:00:00Z", sets(0, 8));
  const helped = pull("2026-12-01T17:00:00Z", sets(-20, 8));
  const unknown = pull("2026-12-08T17:00:00Z", sets(null, 8));
  const list = [bwOld, helped, unknown];
  const up = of(list, "pull_up");
  assert.deepEqual(
    [liftChart(list, up, "3m", NOW).text, liftChart(list, up, "all", NOW).points.length, P(list).grey],
    ["No points in this range.", 1, true],
  );
  assert.match(liftChart([helped, unknown], up, "all", NOW).text!, /^Chart tracks unassisted BW and weighted sets/);
  assert.equal(P([helped]).value, null);
  assert.equal(
    liftChart([press("2026-12-01T17:00:00Z", null, 8)], lift, "all", NOW).text,
    `No set of ${lift.label} has both a load and reps yet.`,
  );

  // Mixed BW / Weighted series order and same-load rep changes.
  const mixed = [pull("2026-07-01T17:00:00Z", sets(0, 9)), pull("2026-12-01T17:00:00Z", sets(2.5, 6))];
  assert.deepEqual(
    [
      liftSeries(mixed, "pull_up", "bw_plus", NOW).map((l) => l.series),
      liftChart(mixed, up, "3m", NOW, "bw").text,
      liftChart(mixed, up, "3m", NOW, "weighted").points.length,
    ],
    [["weighted", "bw"], "No points in this range.", 1],
  );
  const bw1 = pull("2026-10-05T17:00:00Z", sets(0, 8));
  const w1 = pull("2026-11-02T17:00:00Z", sets(2.5, 6));
  const bw2 = pull("2026-11-30T17:00:00Z", sets(0, 9));
  const w2 = pull("2026-12-21T17:00:00Z", sets(5, 6));
  const longer = P([w1, pull("2026-12-21T17:00:00Z", sets(2.5, 11))]);
  assert.deepEqual([longer.value, longer.change, longer.unit], [2.5, 5, "reps"]);
  const w = P([bw1, w1, bw2, w2]);
  assert.deepEqual([w.series, w.value, w.change, w.unit], ["weighted", 5, 2.5, "kg"]);
  const b = P([bw1, w1, w2, pull("2026-12-26T17:00:00Z", sets(0, 9))]);
  assert.deepEqual([b.series, b.value, b.change, b.unit], ["bw", 9, 1, "reps"]);
  assert.equal(P([bw1, w1, pull("2026-12-26T17:00:00Z", sets(5, 6), sets(0, 9))]).series, "weighted");

  const plank = liftPreview(
    [
      wo("2026-10-01T17:00:00Z", "A", [ex("copenhagen_plank", hold(23), "duration")]),
      wo("2026-12-26T17:00:00Z", "A", [ex("copenhagen_plank", hold(30), "duration")]),
    ],
    "copenhagen_plank",
    "duration",
    NOW,
  );
  assert.equal(plank.change, 7);
});

test("#85 L1–L5: little data, units, single-day chart, order, and 1,500 random histories", () => {
  const one = (at: string, id: string, s: LoggedSet[], metric: MetricType = "weight_reps") =>
    wo(at, "import", [ex(id, s, metric)]);
  const press = (at: string, kg: number, ...r: number[]) => one(at, "incline_db_press", sets(kg, ...r));
  const LATER = "2026-12-27T23:15:00Z";

  // Only a tomorrow-dated import: app's own empty text, no ranges, no value, no best; workout stays in list.
  for (const [id, s, metric, text] of [
    ["incline_db_press", sets(25, 10, 9), "weight_reps", "No set of Incline DB press has both a load and reps yet."],
    [
      "pull_up",
      sets(0, 8),
      "bw_plus",
      "Chart tracks unassisted BW and weighted sets; assisted and unknown-load sets stay in the log below.",
    ],
    ["copenhagen_plank", hold(30), "duration", "No hold of Copenhagen plank has seconds logged yet."],
  ] as const) {
    const list = [one(LATER, id, s, metric)];
    const lift = loggedExercises(list)[0];
    for (const range of ["3m", "1y", "all"] as const) {
      const view = liftView(list, lift, NOW, range);
      assert.deepEqual(
        [view.chart.points, view.chart.text, view.chart.ranges, view.top, view.best, view.trendChart],
        [[], text, false, null, null, null],
      );
      assert.equal(view.list.length, 1);
      assert.equal(view.list[0].value, null);
      assert.ok(view.list[0].sets.every((item) => !item.bold));
    }
    const next = liftView(list, lift, new Date("2026-12-28T10:00:00Z"), "all");
    assert.ok(next.chart.ranges && next.top && next.trendChart);
  }

  // Single point done today in All: one xLabel and centred domain.
  {
    const list = [press("2026-12-27T08:00:00Z", 20, 10)];
    const view = liftView(list, loggedExercises(list)[0], NOW, "all");
    assert.equal(view.chart.from, "2026-12-27");
    assert.deepEqual(view.trendChart?.xLabels, [{ x: view.trendChart!.xDomain[0], text: "27 Dec" }]);
    assert.equal(view.trendChart?.xDomain[0], view.trendChart?.xDomain[1]);
  }

  // Real zero change is "0", missing change is null, other units format cleanly.
  {
    const same = [press("2026-10-05T17:00:00Z", 20, 10), press("2026-12-11T17:00:00Z", 20, 10)];
    const row = liftPreview(same, "incline_db_press", "weight_reps", NOW);
    assert.deepEqual(liftRowText(row, "kg per hand"), { value: "26,7", change: "0" });

    const at = ["2026-10-05T17:00:00Z", "2026-12-11T17:00:00Z"];
    const bw = (i: number, kg: number, r: number) => one(at[i], "pull_up", sets(kg, r), "bw_plus");
    const up = (...l: Workout[]) => liftRowText(liftPreview(l, "pull_up", "bw_plus", NOW), "kg added");
    assert.deepEqual(up(bw(0, 0, 8), bw(1, 0, 9)), { value: "BW × 9", change: "+1 rep" });
    assert.deepEqual(up(bw(0, 2.5, 6), bw(1, 2.5, 8)), { value: "BW +2,5", change: "+2 reps" });
    assert.deepEqual(up(bw(0, 2.5, 6), bw(1, 3.75, 6)), { value: "BW +3,75", change: "+1,25 kg" });
    assert.deepEqual(up(bw(0, 0, 9), bw(1, 0, 7)), { value: "BW × 7", change: "−2 reps" });
    assert.deepEqual(up(bw(1, 0, 9)), { value: "BW × 9", change: null });

    const singleHold = [one(at[0], "own", hold(20), "duration"), one(at[1], "own", hold(25), "duration")].map(
      (w) => ({ ...w, exercises: w.exercises.map((e) => ({ ...e, timing: "single" as const })) }) as Workout,
    );
    assert.deepEqual(liftRowText(liftPreview(singleHold, "own", "duration", NOW), "s"), {
      value: "25 s",
      change: "+5 s",
    });
  }

  // liftOrder groups Other under "Other lifts" and keeps routine/shared untitled.
  {
    const ordered = liftOrder([
      wo("2026-12-01T17:00:00Z", "A", [
        ex("incline_db_press", sets(20, 10)),
        ex("leg_press_calf_raise", sets(100, 12)),
        ex("seated_calf_raise", sets(40, 12)),
      ]),
    ]);
    assert.deepEqual(
      ordered.map((g) => [g.title, g.lifts.map((l) => l.id)]),
      [
        [null, ["incline_db_press"]],
        [null, ["leg_press_calf_raise"]],
        ["Other lifts", ["seated_calf_raise"]],
      ],
    );
  }

  // Random histories against a plain count of raw working sets (~1 s budget).
  let seed = 20261227;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T,>(l: readonly T[]): T => l[Math.floor(rnd() * l.length)];
  const seen: Record<string, number> = {};
  const FROM = "2026-09-28";
  const TODAY = "2026-12-27";
  const N = 1500;
  for (let i = 0; i < N; i++) {
    const metric = pick(["weight_reps", "bw_plus", "duration"] as const);
    const id =
      metric === "duration" ? "copenhagen_plank" : metric === "bw_plus" ? "pull_up" : "incline_db_press";
    const list = Array.from({ length: 1 + Math.floor(rnd() * 4) }, () =>
      one(
        `${addDays(TODAY, pick([-500, -200, -92, -91, -90, -40, -7, -1, 0, 0, 1, 2]))}T${pick(["00:30", "12:00", "21:59", "22:30", "23:15"])}:00Z`,
        id,
        Array.from({ length: 1 + Math.floor(rnd() * 2) }, (): LoggedSet =>
          metric === "duration"
            ? { weight_kg: null, reps: null, duration_sec: pick([null, 20, 30]), is_warmup: rnd() < 0.2 }
            : {
                weight_kg: pick([null, -10, 0, 2.5, 20]),
                reps: pick([null, 0, 1, 8]),
                duration_sec: null,
                is_warmup: rnd() < 0.2,
              },
        ),
        metric,
      ),
    );
    const can = (w: Workout, k: "hold" | "load" | "bw") =>
      w.exercises[0].sets.some(
        (s) =>
          !s.is_warmup &&
          (k === "hold"
            ? s.duration_sec !== null
            : s.weight_kg !== null &&
              s.reps !== null &&
              s.reps > 0 &&
              (k === "bw" ? s.weight_kg === 0 : s.weight_kg > 0)),
      );
    const due = list
      .filter((w) => localDate(w.started_at) <= TODAY)
      .sort((a, b) => a.started_at.localeCompare(b.started_at) || (a.id < b.id ? -1 : 1));
    const ofKind = (k: "hold" | "load" | "bw") =>
      due.filter((w) => can(w, k)).map((w) => localDate(w.started_at));
    const lastIs = (k: "load" | "bw") => due.findLastIndex((w) => can(w, k));
    const days =
      metric === "duration"
        ? ofKind("hold")
        : metric === "weight_reps"
          ? ofKind("load")
          : lastIs("load") >= lastIs("bw")
            ? ofKind("load")
            : ofKind("bw");
    const inside = days.filter((d) => d >= FROM);
    const state = !days.length
      ? "no point"
      : !inside.length
        ? "only older"
        : inside.length === 1
          ? "one"
          : "more";
    seen[state] = (seen[state] ?? 0) + 1;

    const lift = loggedExercises(list)[0];
    const row = liftPreview(list, id, metric, NOW);
    const text = liftRowText(row, lift.unit_label);
    for (const range of ["3m", "1y", "all"] as const) {
      const view = liftView(list, lift, NOW, range);
      const want = days.filter((x) => x >= (range === "3m" ? FROM : range === "1y" ? "2025-12-28" : "")).length;
      assert.equal(view.chart.points.length, want);
      assert.equal(text.value === "–", state === "no point");
      assert.equal(Boolean(row.grey), state === "only older");
      assert.equal(row.trend.length > 0, state === "one" || state === "more");
      assert.equal(text.change !== null, state === "more");
      assert.equal(view.top?.since != null, state === "more");
      assert.equal(view.trendChart !== null, want > 0);
      assert.equal(view.chart.text === "No points in this range.", days.length > 0 && want === 0);
      assert.equal(view.chart.ranges, days.length > 0);
      assert.equal(view.best !== null, days.length > 0);
      assert.equal(view.list.length, list.length);

      // Reconcile latest & best with liftPlots on counted workouts.
      const plotSummary = liftPlots(lift, counted(list, TODAY))
        .find((p) => p.id === view.series[0])!
        .summary?.replaceAll(" kg", "");
      if (plotSummary && view.top && view.series[0] !== "bw") {
        assert.equal(
          plotSummary,
          view.series[0] === "e1rm"
            ? `Latest ${view.top.value} (${view.top.set.replace(" kg", "")}) · Best ${view.best}`
            : `Latest ${view.top.set.replace(" kg", "")} · Best ${view.best}`,
        );
      }

      if (metric === "bw_plus") {
        const both = ofKind("load").length > 0 && ofKind("bw").length > 0;
        assert.equal(view.series.length, both ? 2 : 1);
        if (both) {
          const other = liftView(list, lift, NOW, range, view.series[1]);
          const its = ofKind(view.series[1] === "bw" ? "bw" : "load").filter(
            (x) => x >= (range === "3m" ? FROM : range === "1y" ? "2025-12-28" : ""),
          );
          assert.deepEqual(
            [other.chart.points.length, other.chart.text, other.chart.ranges],
            [its.length, its.length ? null : "No points in this range.", true],
          );
        }
      }
      assert.equal(
        view.list.filter((w) => w.date > TODAY).every((w) => w.value === null && w.sets.every((s) => !s.bold)),
        true,
      );
      assert.equal(view.list.filter((w) => w.value !== null).length, days.length);
    }
  }
  assert.equal(Object.keys(seen).length, 4);
  assert.ok(Object.values(seen).every((count) => count > N / 30));
});

test("#85 L6/X1: oldLink, liftHref, and resolveLiftPage handle redirects, odd punctuation, and missing lifts", () => {
  const list = [
    wo("2026-12-02T17:00:00Z", "A", [ex("pull_up", sets(0, 8), "bw_plus")]),
    wo("2026-12-07T17:00:00Z", "B", [ex("custom:reps:café+curl/1", sets(10, 8))]),
  ];

  for (const [path, query, want] of [
    ["/", { exercise: "" }, "/history#history"],
    ["/", { exercise: "", history: "all" }, "/history?history=all#history"],
    ["/", { history: "all" }, "/history?history=all#history"],
    ["/", {}, null],
    ["/", { exercise: "pull_up" }, "/progress/lift?exercise=pull_up"],
    ["/", { exercise: "pull_up", history: "all" }, "/progress/lift?exercise=pull_up&history=all"],
    ["/history", { exercise: "" }, null],
    ["/history", { exercise: "", history: "all" }, null],
    ["/history", { workout: "x" }, null],
    ["/history", { exercise: "pull_up" }, "/progress/lift?exercise=pull_up"],
    ["/history", { exercise: "pull_up", history: "all" }, "/progress/lift?exercise=pull_up&history=all"],
  ] as const) {
    assert.equal(oldLink(path, query), want, `${path} ${JSON.stringify(query)}`);
  }

  const open = (href: string, from = list) =>
    resolveLiftPage(from, Object.fromEntries(new URL(href, "https://x").searchParams));
  const own = "custom:reps:café+curl/1";
  const there = open(liftHref(own, true));
  assert.ok("lift" in there && there.lift.id === own && there.all);

  assert.deepEqual(open(liftHref("pull_up"), list.slice(1)), {
    text: "That exercise has no finished workouts.",
    history: "/history#history",
  });
  assert.deepEqual(open(liftHref("pull_up", true), list.slice(1)), {
    text: "That exercise has no finished workouts.",
    history: "/history?history=all#history",
  });
  assert.deepEqual(open("/progress/lift"), { redirect: "/progress" });
  assert.deepEqual(open("/progress/lift?exercise="), { redirect: "/progress" });

  // No redirect loop from History fallback links.
  for (const to of ["/history#history", "/history?history=all#history"]) {
    assert.equal(oldLink("/history", Object.fromEntries(new URL(to, "https://x").searchParams)), null);
  }
});
