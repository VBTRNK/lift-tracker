// The estimated finish (#47, ADR-013), at a fixed clock, on drafts changed
// with the app's own actions. All workouts are invented.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyDraftAction,
  applyRestDefaults,
  buildSubmission,
  createDraft,
  customTemplate,
  parseStoredDraft,
  presetPlan,
  repeatTemplate,
  templateFromPlan,
  type DraftAction,
  type LocalDraft,
} from "../../src/domain/draft.ts";
import { estimatedFinish, recentWorkouts, secondsPerSet, withSecondsPerSet } from "../../src/domain/finish-estimate.ts";
import { DEFAULT_ROUTINES, type Routine } from "../../src/domain/routines.ts";
import type { Workout } from "../../src/domain/types.ts";
import { lift, sets, warmup, workout } from "./helpers.ts";

const T0 = Date.UTC(2027, 0, 4, 17, 0);
const MIN = 60_000;
const A = DEFAULT_ROUTINES.A;

/** Two lifts: 3 sets with 120 s rest, and 2 with 60 s. Planned rests 2 × 120 + 1 × 60 = 5 min. */
const SMALL: Routine = {
  ...A,
  slots: [
    { ...A.slots[0], sets: 3, rest_sec: 120 },
    { ...A.slots[2], sets: 2, rest_sec: 60 },
  ],
};
const [ONE, TWO] = [SMALL.slots[0].exercise_ids[0], SMALL.slots[1].exercise_ids[0]];

/** A past workout of SMALL that took `minutes`. */
function past(day: number, minutes: number, change: Partial<Workout> = {}): Workout {
  const start = Date.UTC(2026, 11, day, 17, 0);
  const done = workout(new Date(start).toISOString(), [lift(ONE, sets(20, 9, 9, 9)), lift(TWO, sets(30, 12, 12))], "A");
  return { ...done, ended_at: new Date(start + minutes * MIN).toISOString(), ...change } as Workout;
}
/** 15 minutes: 5 of rest and 5 sets of 2 minutes. */
const USUAL = [past(1, 15), past(5, 15), past(9, 15)];

/** As Home starts it. */
function start(history: readonly Workout[], phoneRests: Record<string, number> = {}): LocalDraft {
  const plan = presetPlan(SMALL, history);
  const template = applyRestDefaults(templateFromPlan(SMALL, plan)!, phoneRests);
  return createDraft(withSecondsPerSet(template, plan.recent), "11111111-1111-4111-8111-111111111111", new Date(T0).toISOString());
}
let keys = 0;
const act = (draft: LocalDraft, now: number, action: DraftAction) =>
  applyDraftAction(draft, action, { now, newKey: () => `new-${++keys}` });
const at = (draft: LocalDraft, e: number, s: number) => ({
  exercise: draft.exercises[e].key,
  set: draft.exercises[e].sets[s].key,
});
function check(draft: LocalDraft, e: number, s: number, now: number): LocalDraft {
  const where = at(draft, e, s);
  const filled = act(draft, now, { type: "set_value", ...where, field: "reps", text: "9" });
  return act(act(filled, now, { type: "set_value", ...where, field: "weight", text: "20" }), now, { type: "toggle_done", ...where });
}
/** Minutes from `now` to the estimated finish. */
function left(draft: LocalDraft, now: number): number | null {
  const finish = estimatedFinish(draft, now);
  return finish === null ? null : (finish - now) / MIN;
}

test("a workout like the last ones is as long as they were", () => {
  const draft = start(USUAL);
  assert.equal(draft.sec_per_set, 120);
  assert.equal(left(draft, T0), 15);
});

test("no estimate for a first workout, a custom one, a repeated one or after imports only", () => {
  assert.equal(left(start([]), T0), null);
  const other = { source: "preset", routine_key: "B" } as const;
  const imported = { source: "strong_import", routine_key: null, import_key: "made-up" } as const;
  const custom = { source: "custom", routine_key: null } as const;
  for (const origin of [other, imported, custom]) {
    const draft = start([past(1, 15, origin as Partial<Workout>)]);
    assert.equal("sec_per_set" in draft, false, origin.source);
    assert.equal(left(draft, T0), null, origin.source);
  }
  for (const template of [customTemplate("Hotel gym"), repeatTemplate(past(1, 15, custom as Partial<Workout>))]) {
    assert.equal(left(createDraft(template, "x", new Date(T0).toISOString()), T0), null);
  }
});

test("one odd session doesn't move it, and only the latest five count", () => {
  assert.equal(start([past(1, 15), past(5, 300), past(9, 15)]).sec_per_set, 120);
  // Two: the middle between them.
  assert.equal(start([past(1, 15), past(5, 25)]).sec_per_set, 180);
  // Old slow ones, in any order, are out.
  const latest = [10, 11, 12, 13, 14].map((day) => past(day, 15));
  assert.equal(start([...latest, past(1, 90), past(2, 90), past(3, 90), past(4, 90), past(5, 90), past(6, 90)]).sec_per_set, 120);
});

test("a past workout shorter than its rests, or without a length, isn't used", () => {
  assert.equal(left(start([past(1, 4), past(5, 0)]), T0), null);
  assert.equal(start([past(1, 4), past(5, 15)]).sec_per_set, 120);
});

test("past warm-ups are sets without a rest; a lift that isn't in today's workout had 90 s", () => {
  const done = past(1, 15);
  const withWarmup = { ...done, exercises: [lift(ONE, [warmup(10, 8), ...sets(20, 9, 9, 9)]), lift("other", sets(5, 9, 9))] };
  const recent = recentWorkouts([withWarmup as never], "A");
  assert.deepEqual(recent, [{ seconds: 900, sets: 6, rests: { [ONE]: 2, other: 1 } }]);
  assert.equal(secondsPerSet(recent, [{ exercise_id: ONE, rest_sec: 120 }]), (900 - 240 - 90) / 6);
});

test("the phone's own rests count, in the past workouts and in this one", () => {
  const draft = start(USUAL, { [ONE]: 180 });
  assert.equal(draft.sec_per_set, (900 - 2 * 180 - 60) / 5);
  assert.equal(left(draft, T0), 15);
});

test("a running rest counts once, and the finish stands still while it runs", () => {
  let draft = check(start(USUAL), 0, 0, T0);
  // 4 sets of 2 min; the running 2 min, one more of 2, and 1 min at the second lift.
  assert.equal(left(draft, T0), 8 + 2 + 2 + 1);
  assert.equal(estimatedFinish(draft, T0), estimatedFinish(draft, T0 + MIN));
  assert.equal(left(draft, T0 + 2 * MIN), 11);
  // Over, but still on screen: it never counts backwards.
  assert.equal(left(draft, T0 + 30 * MIN), 11);
  assert.equal(left(act(draft, T0, { type: "timer_adjust", delta_sec: 15 }), T0), 13.25);
  assert.equal(left(act(draft, T0, { type: "timer_skip" }), T0), 11);

  // No rest after a lift's last set.
  draft = check(check(draft, 0, 1, T0), 0, 2, T0);
  assert.equal(draft.timer, null);
  assert.equal(left(draft, T0), 4 + 1);
});

test("a changed rest moves only the rests still to start", () => {
  const draft = check(start(USUAL), 0, 0, T0);
  const longer = act(draft, T0, { type: "set_rest", exercise: draft.exercises[0].key, rest_sec: 180 });
  assert.equal(longer.sec_per_set, 120);
  assert.equal(left(longer, T0), 13 + 1);
});

test("deleting a set or a lift and Undo during a rest move the work, not the running rest", () => {
  const draft = check(start(USUAL), 0, 0, T0);
  const fewer = act(draft, T0, { type: "remove_set", ...at(draft, 0, 2) });
  // One set of 2 min less, and the rest before it.
  assert.equal(left(fewer, T0), 13 - 4);
  assert.equal(left(act(fewer, T0, { type: "undo" }), T0), 13);

  // The last open set of this lift: the rest on screen runs on, so it still counts.
  const none = act(fewer, T0, { type: "remove_set", ...at(fewer, 0, 1) });
  assert.deepEqual(none.timer, draft.timer);
  assert.equal(left(none, T0), 4 + 1 + 2);
  assert.equal(left(act(none, T0, { type: "timer_skip" }), T0), 5);
  // Undo a minute later: the set is back, and a minute of the rest is gone.
  assert.equal(left(act(none, T0 + MIN, { type: "undo" }), T0 + MIN), 9 - 1);

  const without = act(draft, T0, { type: "remove_exercise", exercise: draft.exercises[1].key });
  assert.equal(left(without, T0), 13 - 5);
  assert.equal(left(act(without, T0, { type: "undo" }), T0), 13);
});

test("an added set counts, and an open warm-up is a set without a rest", () => {
  const draft = start(USUAL);
  assert.equal(left(act(draft, T0, { type: "add_set", exercise: draft.exercises[1].key }), T0), 15 + 2 + 1);
  assert.equal(left(act(draft, T0, { type: "toggle_warmup", ...at(draft, 0, 0) }), T0), 15 - 2);
});

test("a set checked without its reps starts its rest, and counts it, once they are filled in", () => {
  const draft = start(USUAL);
  const where = at(draft, 0, 0);
  const blank = act(act(draft, T0, { type: "set_value", ...where, field: "reps", text: "" }), T0, { type: "toggle_done", ...where });
  assert.equal(left(blank, T0), 11);
  const filled = act(act(blank, T0, { type: "set_value", ...where, field: "weight", text: "20" }), T0, { type: "set_value", ...where, field: "reps", text: "9" });
  assert.ok(filled.timer);
  assert.equal(left(filled, T0), 13);
});

test("it is gone when every set is checked and when the finish is frozen", () => {
  let draft = start(USUAL);
  for (const [e, entry] of draft.exercises.entries()) {
    for (const s of entry.sets.keys()) {
      assert.ok(left(draft, T0)! > 0);
      draft = check(draft, e, s, T0);
    }
  }
  assert.equal(left(draft, T0), null);

  const half = check(start(USUAL), 0, 0, T0);
  const built = buildSubmission(half, T0 + MIN);
  assert.ok(built.ok);
  const frozen = act(half, T0 + MIN, { type: "submit", workout: built.workout });
  assert.equal(estimatedFinish(frozen, T0 + 9 * MIN), null);
  // Refused by the server: editing goes on, and so does the estimate.
  assert.equal(left(act(frozen, T0 + MIN, { type: "unlock" }), T0 + MIN), 11);
});

test("a reload keeps the estimate; a missing or broken number opens the workout without one", () => {
  const draft = check(start(USUAL), 0, 0, T0);
  const stored = JSON.parse(JSON.stringify(draft));
  assert.equal(estimatedFinish(parseStoredDraft(JSON.stringify(stored))!, T0 + MIN), estimatedFinish(draft, T0 + MIN));
  const { sec_per_set, ...without } = stored;
  assert.equal(sec_per_set, 120);
  for (const text of [
    JSON.stringify(without),
    ...["120", 0, -5, null, {}, [], true, 86_401].map((bad) => JSON.stringify({ ...stored, sec_per_set: bad })),
    JSON.stringify(stored).replace('"sec_per_set":120', '"sec_per_set":1e999'),
  ]) {
    const read = parseStoredDraft(text);
    assert.ok(read, text);
    assert.equal("sec_per_set" in read, false);
    assert.deepEqual(read.exercises, draft.exercises);
    assert.equal(left(read, T0), null);
  }
  const custom = parseStoredDraft(JSON.stringify({ ...stored, source: "custom", routine_key: null }));
  assert.ok(custom && !("sec_per_set" in custom));
});

/** What a rest count on the phone could have become. The object can't be turned into a number at all. */
const BROKEN_COUNTS: unknown[] = [-20, -1, 1.5, "2", "x", null, true, [], {}, { toString: null }];

test("a missing or broken `recent` starts the workout without an estimate", () => {
  const plan = presetPlan(SMALL, USUAL);
  const template = templateFromPlan(SMALL, plan)!;
  const good = plan.recent![0];
  for (const bad of [
    undefined, null, "x", {}, [], [null], [3], [{}],
    [{ ...good, seconds: "900" }], [{ ...good, seconds: null }], [{ ...good, sets: 0 }],
    [{ ...good, seconds: -900 }], [{ ...good, seconds: Infinity }],
    [{ ...good, sets: -5 }], [{ ...good, sets: 2.5 }], [{ ...good, sets: "5" }], [{ ...good, sets: {} }],
    [{ ...good, rests: null }], [{ ...good, rests: [2, 1] }], [{ ...good, rests: undefined }],
    ...BROKEN_COUNTS.map((count) => [{ ...good, rests: { ...good.rests, [ONE]: count } }]),
    // Also for a lift that isn't in today's workout.
    ...BROKEN_COUNTS.map((count) => [{ ...good, rests: { ...good.rests, other: count } }]),
  ]) {
    assert.equal(withSecondsPerSet(template, bad), template, JSON.stringify(bad));
  }
});

test("a broken past workout is skipped, and the good ones still count", () => {
  const plan = presetPlan(SMALL, USUAL);
  const template = templateFromPlan(SMALL, plan)!;
  const good = plan.recent![0];
  for (const count of BROKEN_COUNTS) {
    const bad = { ...good, rests: { ...good.rests, [ONE]: count } };
    assert.equal(withSecondsPerSet(template, [bad, good, bad, null]).sec_per_set, 120, JSON.stringify(count));
  }
});
