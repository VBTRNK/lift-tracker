// The recap of a finished workout (#44, ADR-015), with invented numbers.

import assert from "node:assert/strict";
import { test } from "node:test";
import { formatChange, formatLater, recaps, savedRecap } from "../../src/domain/recap.ts";
import type { ExerciseEntry, LoggedSet, Workout } from "../../src/domain/types.ts";
import { hold, lift, sets, timed, warmup, workout } from "./helpers.ts";

const day = (n: number) => new Date(Date.UTC(2026, 0, n, 17)).toISOString();
const set = (weight: number | null, reps: number): LoggedSet => sets(weight, reps)[0];

/** PR sets as "load×value", and the change per exercise. */
function recapOf(history: readonly Workout[], one: Workout) {
  const recap = recaps(history).get(one.id)!;
  return {
    prs: [...recap.prs].map((pr) => `${pr.weight_kg}×${pr.duration_sec ?? pr.reps}`),
    changes: Object.fromEntries([...recap.changes].map(([entry, change]) => [entry.exercise_id, formatChange(change)])),
  };
}

/** The change between two A sessions of one exercise. */
function change(before: ExerciseEntry[], now: ExerciseEntry[], kind: "A" | "custom" = "A"): string | null {
  const history = [workout(day(1), before, kind), workout(day(8), now, kind)];
  return Object.values(recapOf(history, history[1]).changes)[0] ?? null;
}
const press = (...list: LoggedSet[]) => [lift("incline_db_press", list)];
const pull = (...list: LoggedSet[]) => [lift("pull_up", list, "bw_plus")];

test("#44: a first session has no PRs and no changes, and warm-ups aren't working sets", () => {
  const first = workout(day(1), press(warmup(10, 12), ...sets(20, 10, 9)), "A");
  assert.deepEqual(recapOf([first], first), { prs: [], changes: {} });
  assert.equal(recaps([first]).get(first.id)?.working_sets, 2);
});

test("#44: a tie, a first attempt at a load and a warm-up are no PRs", () => {
  const history = [
    workout(day(1), press(...sets(20, 10)), "A"),
    workout(day(8), press(warmup(20, 15), ...sets(20, 10), ...sets(25, 6, 9)), "A"),
  ];
  assert.deepEqual(recapOf(history, history[1]).prs, []);
});

test("#44: of several better sets only the best one counts, per exercise and load, over repeated entries", () => {
  const history = [
    workout(day(1), press(...sets(20, 8), ...sets(25, 5)), "A"),
    workout(day(8), [...press(set(20, 9), set(20, 11)), ...pull(set(0, 8)), ...press(set(20, 11), set(25, 6))], "A"),
  ];
  assert.deepEqual(recapOf(history, history[1]).prs, ["20×11", "25×6"]);
  assert.equal([...recaps(history).get(history[1].id)!.prs][0], history[1].exercises[0].sets[1], "the first of equal sets");
});

test("#44: a better set at one position that isn't the best at its load is no PR", () => {
  const history = [
    workout(day(1), press(...sets(20, 10, 7)), "A"),
    workout(day(8), press(...sets(20, 9, 9)), "A"),
  ];
  assert.deepEqual(recapOf(history, history[1]), { prs: [], changes: { incline_db_press: "+1 rep" } });
});

test("#44: a later session changes nothing in an older recap, whatever order the history comes in", () => {
  const history = [
    workout(day(1), press(...sets(20, 8)), "A"),
    workout(day(8), press(...sets(20, 10)), "A"),
    workout(day(15), press(...sets(20, 12)), "A"),
  ];
  for (const order of [history, [...history].reverse()]) {
    assert.deepEqual(recapOf(order, history[1]), { prs: ["20×10"], changes: { incline_db_press: "+2 reps" } });
    assert.deepEqual(recapOf(order, history[2]), { prs: ["20×12"], changes: { incline_db_press: "+2 reps" } });
  }
  assert.deepEqual(recapOf(history.slice(0, 2), history[1]), recapOf(history, history[1]));
});

test("#44: workouts with one start time don't count for each other", () => {
  const history = [
    workout(day(1), press(...sets(20, 8)), "A"),
    workout(day(8), press(...sets(20, 10)), "A"),
    workout(day(8), press(...sets(20, 9)), "A"),
  ];
  assert.deepEqual(recapOf(history, history[1]), { prs: ["20×10"], changes: { incline_db_press: "+2 reps" } });
  assert.deepEqual(recapOf(history, history[2]), { prs: ["20×9"], changes: { incline_db_press: "+1 rep" } });
});

test("#44: unknown loads and cardio never give a PR or a change", () => {
  const history = [
    workout(day(1), pull(set(null, 5)), "import"),
    workout(day(8), [...pull(set(null, 9)), timed("treadmill", [hold(600)])], "A"),
    workout(day(15), [...pull(set(null, 12)), timed("treadmill", [hold(900)])], "A"),
  ];
  assert.deepEqual(recapOf(history, history[1]), { prs: [], changes: {} });
  assert.deepEqual(recapOf(history, history[2]), { prs: [], changes: {} });
});

test("#44: a preset is compared with the last session of its own routine only", () => {
  const history = [
    workout(day(1), press(...sets(20, 8)), "A"),
    workout(day(3), press(...sets(20, 12)), "custom"),
    workout(day(4), press(...sets(20, 11)), "B"),
    workout(day(5), press(...sets(20, 11)), "import"),
    workout(day(8), press(...sets(20, 10)), "A"),
  ];
  assert.deepEqual(recapOf(history, history[4]), { prs: [], changes: { incline_db_press: "+2 reps" } });
  assert.deepEqual(recapOf(history, history[1]), { prs: ["20×12"], changes: {} }, "custom: PRs only");
  assert.deepEqual(recapOf(history, history[3]).changes, {}, "import: PRs only");
});

test("#44: a changed variant is left out, also when an older session had it", () => {
  const dip = (id: string, reps: number) => [lift(id, sets(40, reps)), lift("leg_press", sets(100, reps))];
  const history = [
    workout(day(1), dip("chest_dip_machine", 8), "B"),
    workout(day(8), dip("chest_dip_unconfirmed", 9), "B"),
    workout(day(15), dip("chest_dip_machine", 10), "B"),
  ];
  assert.deepEqual(recapOf(history, history[2]).changes, { leg_press: "+1 rep" });
});

test("#44: reps compare at the same loads and set count, over all entries of the exercise", () => {
  assert.equal(change(press(...sets(20, 10, 9)), press(...sets(20, 9, 9))), "−1 rep");
  assert.equal(change(press(...sets(20, 10, 9)), press(...sets(20, 9, 10))), null, "no difference in total");
  assert.equal(change(press(...sets(20, 10, 9)), press(...sets(20, 10, 9, 8))), null, "another set");
  assert.equal(change(press(...sets(20, 10, 9)), [...press(set(20, 11)), ...press(set(20, 10))]), "+2 reps");
  assert.equal(change(press(warmup(10, 5), ...sets(20, 10)), press(...sets(20, 12))), "+2 reps", "warm-ups left out");
  assert.equal(change(pull(...sets(-10, 8)), pull(...sets(-10, 10))), "+2 reps", "same assistance");
  assert.equal(change(press(...sets(20, 10)), press(...sets(20, 12)), "custom"), null);
});

test("#44: a repeated exercise shows its change once, on its first entry", () => {
  const history = [
    workout(day(1), press(...sets(20, 8, 8)), "A"),
    workout(day(8), [...press(set(20, 9)), ...pull(set(0, 5)), ...press(set(20, 9))], "A"),
  ];
  assert.deepEqual([...recaps(history).get(history[1].id)!.changes.keys()], [history[1].exercises[0]]);
});

test("#44: load compares only at equal reps, by one amount, without assistance", () => {
  assert.equal(change(press(...sets(20, 10, 9)), press(...sets(22.5, 10, 9))), "+2,5 kg");
  assert.equal(change(press(set(20, 10), set(22.5, 8)), press(set(18.75, 10), set(21.25, 8))), "−1,25 kg");
  assert.equal(change(press(...sets(20, 10, 9)), press(...sets(22.5, 8, 7))), null, "more load, fewer reps");
  assert.equal(change(press(...sets(20, 10, 9)), press(set(20, 10), set(22.5, 9))), null, "one set only");
  assert.equal(change(pull(...sets(0, 8)), pull(...sets(5, 8))), "+5 kg", "BW to added load");
  assert.equal(change(pull(...sets(-10, 8)), pull(...sets(-5, 8))), null, "less assistance");
  assert.equal(change(pull(...sets(null, 8)), pull(...sets(0, 8))), null, "unknown load");
});

test("#44: holds compare total seconds with the same timing", () => {
  const single = (seconds: number): ExerciseEntry[] => [
    { exercise_id: "copenhagen_plank", label: "x", metric_type: "duration", timing: "single", sets: [hold(seconds)] },
  ];
  const side = (...seconds: number[]) => [timed("copenhagen_plank", seconds.map(hold))];
  assert.equal(change(side(15), side(20)), "+5 s/side");
  assert.equal(change(side(20, 20), side(20, 15)), "−5 s/side");
  assert.equal(change(single(15), single(20)), "+5 s");
  assert.equal(change(single(15), side(20)), null);
  assert.equal(change(side(15), side(15, 15)), null);
  const history = [workout(day(1), side(15), "A"), workout(day(8), side(20), "A")];
  assert.deepEqual(recapOf(history, history[1]).prs, ["null×20"]);
});

test("#77: a change names the exercise's place only when it came later than last time", () => {
  const curl = (reps: number) => lift("seated_leg_curl", sets(40, reps));
  const raise = (reps: number) => lift("db_lateral_raise", sets(8, reps));
  const ext = (reps: number) => lift("triceps_extension", sets(25, reps));
  const [press10] = press(...sets(20, 10));
  const [press8] = press(...sets(20, 8));
  const places = (before: ExerciseEntry[], now: ExerciseEntry[], kind: "A" | "custom" = "A") => {
    const history = [workout(day(1), before, kind), workout(day(8), now, kind)];
    const recap = recaps(history).get(history[1].id)!;
    return Object.fromEntries([...recap.later].map(([entry, later]) => [entry.exercise_id, formatLater(later)]));
  };
  const before = [press10, curl(10), raise(10), ext(10)];

  assert.deepEqual(places(before, [press8, curl(9), raise(9), ext(9)]), {}, "same order");
  // Moved last: the three that shifted up say nothing.
  assert.deepEqual(places(before, [curl(9), raise(9), ext(9), press8]), { incline_db_press: "4th, was 1st" });
  assert.deepEqual(places(before, [curl(9), raise(9), ext(9), press10]), {}, "no change to give context to");
  assert.deepEqual(places(before, [curl(9), raise(9), ext(9)]), {}, "one before them skipped");
  const added = lift("leg_press", sets(100, 10));
  assert.deepEqual(places([press10, curl(10)], [added, press8, curl(10)]), { incline_db_press: "2nd, was 1st" });
  assert.deepEqual(places([press10, curl(10)], [added, curl(9)]), {}, "replaced, so nothing to compare");
  // Twice in one workout: the place of its first entry counts.
  const [half] = press(set(20, 5));
  assert.deepEqual(places([press10, curl(10), press10], [press8, curl(9), raise(9), press8]), {});
  assert.deepEqual(places([half, curl(10), half], [curl(9), half, press8]), { incline_db_press: "2nd, was 1st" });
  assert.deepEqual(places([], [press8, curl(9)]), {}, "nothing before");
  assert.deepEqual(places(before, [curl(9), press8], "custom"), {}, "custom workouts have no comparison");
  const first = workout(day(1), before, "A");
  assert.equal(recaps([first]).get(first.id)!.later.size, 0, "a first session");
});

test("#77: the order changes no PR and no change, and places read as ordinals", () => {
  const before = [...press(...sets(20, 10)), lift("seated_leg_curl", sets(40, 10))];
  const now = [...press(...sets(20, 8)), lift("seated_leg_curl", sets(40, 12))];
  const [same, moved] = [now, [...now].reverse()].map((exercises) => {
    const history = [workout(day(1), before, "A"), workout(day(8), exercises, "A")];
    return recapOf(history, history[1]);
  });
  assert.deepEqual(moved, same);
  assert.deepEqual(
    [[2, 1], [4, 3], [12, 11], [22, 13], [101, 23]].map(([place, was]) => formatLater({ place, was })),
    ["2nd, was 1st", "4th, was 3rd", "12th, was 11th", "22nd, was 13th", "101st, was 23rd"],
  );
});

test("#44: the banner's text, and none for an ID that isn't in the history", () => {
  const first = workout(day(1), press(set(20, 8)), "A");
  const second = { ...workout(day(8), press(...sets(20, 9)), "A"), ended_at: "2026-01-08T17:52:30Z" };
  const third = workout(day(15), [...press(...sets(20, 10, 10)), ...pull(set(0, 5))], "A");
  const fourth = workout(day(22), [...press(...sets(20, 11, 10)), ...pull(set(0, 6))], "A");
  const history = [first, second, third, fourth];
  const text = (one: Workout) => savedRecap(history, one.id)?.text;
  assert.deepEqual([first, second, third, fourth].map(text), [
    "1h, 1 set",
    "52m, 1 set, 1 PR",
    "1h, 3 sets, 1 PR",
    "1h, 3 sets, 2 PRs",
  ]);
  assert.equal(savedRecap([{ ...first, title: "Renamed later" }], first.id)?.title, "Renamed later");
  assert.equal(savedRecap(history, "1"), null);
  assert.equal(savedRecap([], first.id), null);
});

test("#44: the history isn't changed, and one pass stays fast over 600 workouts", () => {
  const ids = ["incline_db_press", "seated_leg_curl", "db_lateral_raise", "triceps_extension", "seated_calf_raise", "leg_press"];
  const history = Array.from({ length: 600 }, (_, i) =>
    workout(day(1 + i), ids.map((id) => lift(id, sets(20 + (i % 40) * 1.25, 8 + (i % 5), 8, 7))), i % 2 ? "A" : "B"),
  );
  const copy = JSON.stringify(history);
  const start = performance.now();
  recaps(history);
  const ms = performance.now() - start;
  assert.equal(JSON.stringify(history), copy);
  assert.ok(ms < 500, `${ms.toFixed(0)} ms`);
});
