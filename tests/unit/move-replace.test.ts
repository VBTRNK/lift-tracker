// Moving and replacing an exercise in the open workout (#35, #45): the order,
// the substitute's rows, target, rest and prefill, its Undo across reloads
// and older app versions, and the next preset's choice. Invented data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyDraftAction,
  applyEditAction,
  buildEdit,
  buildSubmission,
  createDraft,
  customTemplate,
  editDraft,
  nextRevision,
  parseStoredDraft,
  presetPlan,
  presetTemplate,
  type DraftAction,
  type LocalDraft,
} from "../../src/domain/draft.ts";
import { catalogueDefinition, type ExerciseDefinition } from "../../src/domain/exercises.ts";
import { compareFinishPayloads } from "../../src/domain/finish-equality.ts";
import { previousFor } from "../../src/domain/previous.ts";
import { ROUTINES, type DefaultRoutineKey } from "../../src/domain/routines.ts";
import type { Workout } from "../../src/domain/types.ts";
import { validateWorkout } from "../../src/domain/validate.ts";
import { editWith } from "../../src/lib/edit.ts";
import { finishWith } from "../../src/lib/finish.ts";
import { hold, lift, sets, timed, warmup, workout } from "./helpers.ts";

const T0 = Date.parse("2026-03-02T17:00:00Z");
const def = (id: string) => catalogueDefinition(id)!;
const custom = (id: string, label: string): ExerciseDefinition => ({ id, label, unit_label: "kg", metric_type: "weight_reps" });
const HOLD: ExerciseDefinition = { id: "custom:hold:wallsit", label: "Wall sit", unit_label: "s", metric_type: "duration", timing: "single" };

let keys = 0;
const ctx = { now: T0, newKey: () => `n${++keys}` };
/** As the logger does it: every change is the next revision. */
const act = (draft: LocalDraft, ...actions: DraftAction[]) =>
  actions.reduce((current, action) => {
    const next = applyDraftAction(current, action, ctx);
    return next === current ? current : nextRevision(current, next);
  }, draft);
/** As a version without #45 does it: the revision goes up, the Undo's doesn't. */
const oldAct = (draft: LocalDraft, ...actions: DraftAction[]) =>
  actions.reduce((current, action) => ({ ...applyDraftAction(current, action, ctx), rev: current.rev + 1 }), draft);
const reload = (draft: LocalDraft) => {
  const read = parseStoredDraft(JSON.stringify(draft));
  assert.ok(read, "the draft always opens");
  return read;
};
const start = (routine: DefaultRoutineKey, history: Workout[] = [], picked = {}) =>
  createDraft(presetTemplate(ROUTINES[routine], history, picked), "11111111-1111-4111-8111-111111111111", new Date(T0).toISOString());
const ids = (draft: LocalDraft) => draft.exercises.map((entry) => entry.exercise_id);
const replace = (exercise: string, substitute: ExerciseDefinition, history: Workout[] = [], rest_sec?: number): DraftAction => ({
  type: "replace_exercise",
  exercise,
  substitute,
  previous: previousFor(history, substitute.id),
  rest_sec,
});
/** Fills and checks every row of the exercise at `index`. */
function done(draft: LocalDraft, index: number): LocalDraft {
  const { key, metric_type, sets: rows } = draft.exercises[index];
  return rows.reduce(
    (current, set) =>
      act(
        current,
        ...(metric_type === "duration"
          ? [{ type: "set_value", exercise: key, set: set.key, field: "duration", text: "20" } as const]
          : [
              { type: "set_value", exercise: key, set: set.key, field: "weight", text: "10" } as const,
              { type: "set_value", exercise: key, set: set.key, field: "reps", text: "9" } as const,
            ]),
        { type: "toggle_done", exercise: key, set: set.key },
      ),
    draft,
  );
}
function finished(draft: LocalDraft): Workout {
  const built = buildSubmission(draft, T0 + 3600e3);
  assert.ok(built.ok, JSON.stringify(built));
  return built.workout;
}

// ---------------------------------------------------------------------------
// Move

test("#35: a move swaps neighbours, stops at the ends, and Finish stores that order", () => {
  const draft = start("A");
  const [a, b, c, ...rest] = ids(draft);
  assert.deepEqual(ids(act(draft, { type: "move_exercise", exercise: "e1", by: -1 })), [b, a, c, ...rest]);
  assert.equal(act(draft, { type: "move_exercise", exercise: "e0", by: -1 }), draft);
  assert.equal(act(draft, { type: "move_exercise", exercise: "e6", by: 1 }), draft);
  assert.equal(act(draft, { type: "move_exercise", exercise: "gone", by: 1 }), draft);
  const moved = act(draft, { type: "move_exercise", exercise: "e0", by: 1 }, { type: "move_exercise", exercise: "e0", by: 1 });
  assert.deepEqual(ids(reload(moved)), [b, c, a, ...rest]);
  assert.deepEqual(finished(done(done(moved, 0), 2)).exercises.map((entry) => entry.exercise_id), [b, a]);
});

test("#35: a move takes one of two equal exercises, by its key, with its sets", () => {
  let draft = createDraft(customTemplate("Twice"), "11111111-1111-4111-8111-111111111111", new Date(T0).toISOString());
  for (const id of ["leg_press", "pull_up", "leg_press"]) draft = act(draft, { type: "add_exercise", exercise: def(id), previous: null });
  const [first, , last] = draft.exercises;
  const moved = act(draft, { type: "move_exercise", exercise: last.key, by: -1 });
  assert.deepEqual(moved.exercises.map((entry) => entry.key), [first.key, last.key, draft.exercises[1].key]);
  assert.equal(moved.exercises[1], last);
});

test("#35: a move keeps the countdown and the Undo of a removal", () => {
  const checked = done(start("A"), 0);
  const running = { ...checked, timer: { ends_at: T0 + 60_000, duration_sec: 90 } };
  const removed = act(running, { type: "remove_exercise", exercise: "e2" });
  const moved = reload(act(removed, { type: "move_exercise", exercise: "e0", by: 1 }));
  assert.deepEqual(moved.timer, running.timer);
  const back = act(moved, { type: "undo" });
  assert.deepEqual(back.exercises.map((entry) => entry.key), ["e1", "e0", "e2", "e3", "e4", "e5", "e6"]);
});

// ---------------------------------------------------------------------------
// Replace

test("#45: a substitute keeps the place, rows, target and rest, and fills in from its own history", () => {
  const before = [
    workout("2026-01-05T18:00:00Z", [lift("incline_db_press", sets(30, 9, 8, 8))], "A"),
    workout("2026-01-06T18:00:00Z", [lift("leg_press", sets(90, 12, 11))]),
  ];
  const draft = start("A", before);
  const next = act(draft, replace("e0", def("leg_press"), before));
  const [entry] = next.exercises;
  assert.equal(ids(next)[1], ids(draft)[1]);
  assert.equal(entry.exercise_id, "leg_press");
  assert.deepEqual(entry.sets.map((set) => [set.weight, set.reps, set.done]), [["90", "12", false], ["90", "11", false], ["90", "", false]]);
  assert.deepEqual(entry.target, draft.exercises[0].target);
  assert.equal(entry.rest_sec, 150);
  assert.equal(act(draft, replace("e0", def("leg_press"), before, 60)).exercises[0].rest_sec, 60);
});

test("#45: a substitute without history, or in the first session of a routine, starts blank", () => {
  const a = workout("2026-01-05T18:00:00Z", [lift("incline_db_press", sets(30, 9, 8, 8))], "A");
  const blank = (draft: LocalDraft) => assert.ok(draft.exercises[0].sets.every((set) => set.weight === "" && set.reps === ""));
  blank(act(start("A", [a]), replace("e0", def("leg_press"), [a])));
  const custom = workout("2026-01-06T18:00:00Z", [lift("leg_press", sets(90, 12))]);
  blank(act(start("A", [custom]), replace("e0", def("leg_press"), [custom])));
});

test("#45: the target stays only when the substitute counts the same", () => {
  const draft = start("A");
  const target = (exercise: string, substitute: ExerciseDefinition) =>
    act(draft, replace(exercise, substitute)).exercises.find((entry) => entry.key.startsWith("n"))!.target;
  const reps = draft.exercises[0].target;
  const seconds = draft.exercises[6].target;
  assert.ok(reps && seconds);
  assert.deepEqual(target("e0", def("pull_up")), reps, "load to bodyweight");
  assert.equal(target("e0", HOLD), null, "reps to seconds");
  assert.equal(target("e6", def("leg_press")), null, "seconds to reps");
  assert.deepEqual(target("e6", { ...HOLD, id: "custom:hold_side:wallsit", timing: "per_side" }), draft.exercises[6].metric_type === "duration" && draft.exercises[6].timing === "per_side" ? seconds : null);
  assert.deepEqual(target("e6", HOLD), draft.exercises[6].metric_type === "duration" && draft.exercises[6].timing === "single" ? seconds : null);
});

test("#45: only working rows are counted, and there is always one", () => {
  const warm = act(start("A"), { type: "toggle_warmup", exercise: "e0", set: "e0s0" });
  assert.equal(act(warm, replace("e0", def("leg_press"))).exercises[0].sets.length, 2);
  const empty = act(start("A"), ...["e2s0", "e2s1"].map((set) => ({ type: "remove_set", exercise: "e2", set }) as const));
  assert.equal(act(empty, replace("e2", def("leg_press"))).exercises[2].sets.length, 1);
});

test("#45: a checked set, the same exercise or a frozen finish refuses Replace", () => {
  const draft = done(start("A"), 0);
  assert.equal(act(draft, replace("e0", def("leg_press"))), draft);
  assert.equal(act(draft, replace("e1", def("pull_up"))), draft);
  const frozen = act(draft, { type: "submit", workout: finished(draft) });
  assert.equal(act(frozen, replace("e1", def("leg_press"))), frozen);
});

// ---------------------------------------------------------------------------
// Undo of Replace

test("#45: Undo puts the whole original back where the substitute now stands, after a reload too", () => {
  const typed = act(
    start("A"),
    { type: "set_value", exercise: "e0", set: "e0s0", field: "weight", text: "22,5" },
    { type: "toggle_warmup", exercise: "e0", set: "e0s1" },
  );
  const original = typed.exercises[0];
  let next = act(typed, replace("e0", def("leg_press")));
  const { key } = next.exercises[0];
  next = act(
    next,
    { type: "move_exercise", exercise: key, by: 1 },
    { type: "set_value", exercise: key, set: next.exercises[0].sets[0].key, field: "weight", text: "7," },
    { type: "set_rest", exercise: key, rest_sec: 60 },
    { type: "add_exercise", exercise: HOLD, previous: null },
    { type: "set_note", text: "busy" },
  );
  const back = act(reload(next), { type: "undo" });
  assert.deepEqual(back.exercises[1], original);
  assert.equal(back.exercises.length, 8);
  assert.equal("replaced" in back, false);
  assert.deepEqual(reload(back), back);
});

test("#45: there is one Undo at a time, and what makes it unsafe ends it", () => {
  const replaced = act(start("A"), { type: "remove_exercise", exercise: "e3" }, replace("e0", def("leg_press")));
  assert.equal(replaced.undo, null);
  const substitute = replaced.exercises[0];
  const set = substitute.sets[0].key;
  const ending: [string, DraftAction[]][] = [
    ["remove another exercise", [{ type: "remove_exercise", exercise: "e2" }]],
    ["remove the substitute", [{ type: "remove_exercise", exercise: substitute.key }]],
    ["remove a set", [{ type: "remove_set", exercise: "e2", set: "e2s0" }]],
    ["check a set of it", [{ type: "toggle_done", exercise: substitute.key, set }]],
    ["check and uncheck", [{ type: "toggle_done", exercise: substitute.key, set }, { type: "toggle_done", exercise: substitute.key, set }]],
    ["dismiss", [{ type: "dismiss_undo" }]],
  ];
  for (const [name, actions] of ending) {
    const next = act(replaced, ...actions);
    assert.equal(next.replaced, undefined, name);
    assert.deepEqual(reload(next), next, name);
  }
  const elsewhere = done(replaced, 1);
  assert.ok(elsewhere.replaced, "a checked set of another exercise keeps it");
  assert.equal(act(elsewhere, { type: "submit", workout: finished(elsewhere) }).replaced, undefined);
  const removed = act(replaced, { type: "remove_exercise", exercise: substitute.key });
  assert.deepEqual(act(reload(removed), { type: "undo" }).exercises[0], substitute, "Undo brings the substitute back");
});

test("#45: a second Replace is undone one step, to the first substitute", () => {
  const once = act(start("A"), replace("e0", def("leg_press")));
  const twice = act(once, replace(once.exercises[0].key, def("pull_up")));
  assert.deepEqual(act(reload(twice), { type: "undo" }).exercises[0], once.exercises[0]);
});

test("#45: what an older version of the app changes ends the Undo, never the workout", () => {
  const replaced = act(start("A"), replace("e0", def("leg_press")));
  const { key, sets: rows } = replaced.exercises[0];
  const type: DraftAction[] = [
    { type: "set_value", exercise: key, set: rows[0].key, field: "weight", text: "20" },
    { type: "set_value", exercise: key, set: rows[0].key, field: "reps", text: "8" },
  ];
  const check: DraftAction = { type: "toggle_done", exercise: key, set: rows[0].key };
  const cases: DraftAction[][] = [
    type,
    [...type, check],
    [...type, check, { type: "remove_exercise", exercise: "e2" }, { type: "dismiss_undo" }],
  ];
  for (const actions of cases) {
    // The old version doesn't know the field, so its reducer leaves it as it was.
    const { replaced: kept, ...plain } = replaced;
    const old = { ...oldAct(plain as LocalDraft, ...actions), replaced: kept };
    const read = reload(old);
    assert.equal(read.replaced, undefined);
    assert.equal(read.exercises[0].sets[0].weight, "20");
    assert.equal(read.exercises[0].sets[0].done, actions.length > 2);
  }
});

test("#45: a broken `replaced` is dropped by itself; a draft without one opens as before", () => {
  const good = act(start("A"), replace("e0", def("leg_press")));
  assert.deepEqual(reload(good), good);
  const kept = good.replaced!;
  const other = good.exercises[1];
  const broken: unknown[] = [
    null,
    "text",
    {},
    { ...kept, key: "gone" },
    { ...kept, rev: kept.rev - 1 },
    { ...kept, rev: undefined },
    { ...kept, original: null },
    { ...kept, original: { ...kept.original, sets: "none" } },
    { ...kept, original: { ...kept.original, key: other.key } },
    { ...kept, original: { ...kept.original, sets: other.sets, load_source: undefined, load_followers: undefined } },
  ];
  const { replaced: _dropped, ...plain } = good;
  void _dropped;
  for (const replaced of broken) {
    assert.deepEqual(reload({ ...good, replaced } as LocalDraft), plain, JSON.stringify(replaced));
  }
  const removed = act(good, { type: "remove_exercise", exercise: "e2" });
  assert.deepEqual(reload({ ...removed, replaced: { ...kept, rev: removed.rev } }), removed, "beside a removal");
  const frozen = done(good, 1);
  assert.equal(reload({ ...frozen, submission: finished(frozen) }).replaced, undefined, "with a frozen finish");
  assert.deepEqual(reload(start("A")), start("A"));
});

// ---------------------------------------------------------------------------
// One-off swaps (Decision 3B)

/** The variant the next session of the routine preselects in `slot`. */
const remembered = (routine: DefaultRoutineKey, slot: string, history: Workout[]) =>
  presetPlan(ROUTINES[routine], history).choices.find((choice) => choice.slot === slot)?.remembered;
/** The variant Home marks "last time": none when a substitute was done. */
const lastTime = (routine: DefaultRoutineKey, slot: string, history: Workout[]) => {
  const choice = presetPlan(ROUTINES[routine], history).choices.find((one) => one.slot === slot);
  return choice?.substituted ? null : choice?.remembered;
};
const later = (w: Workout, day: number): Workout => ({
  ...w,
  id: `22222222-2222-4222-8222-2222222222${day}`,
  started_at: `2026-04-${day}T17:00:00.000Z`,
  ended_at: `2026-04-${day}T18:00:00.000Z`,
});

test("#45: a one-off swap doesn't change the next preset's choice, but counts as the exercise done", () => {
  const swaps: [DefaultRoutineKey, string, string, string][] = [
    ["B", "2", "chest_dip_machine", "chest_dip_bw"],
    ["B", "6", "standing_calf_raise", "leg_press_calf_raise"],
    ["A", "finisher", "copenhagen_plank", "adductor_squeeze"],
  ];
  for (const [routine, slot, usual, once] of swaps) {
    const draft = start(routine, [], { [slot]: usual, ...(routine === "B" && slot !== "2" ? { "2": "chest_dip_machine" } : {}) });
    const index = ids(draft).indexOf(usual);
    const swapped = finished(done(act(draft, replace(`e${index}`, def(once))), index));
    assert.equal(swapped.exercises[0].substitute_for, usual);
    assert.equal(swapped.exercises[0].exercise_id, once);
    assert.equal(remembered(routine, slot, [swapped]), usual);
    assert.equal(lastTime(routine, slot, [swapped]), null);
    assert.ok(previousFor([swapped], once));
    assert.equal(previousFor([swapped], usual), null);
    // Without the swap, the same exercise is a choice.
    const chosen = { ...later(swapped, 10), exercises: swapped.exercises.map(({ substitute_for: _, ...entry }) => (void _, entry)) } as Workout;
    assert.equal(remembered(routine, slot, [swapped, chosen]), once);
    assert.equal(lastTime(routine, slot, [swapped, chosen]), once);
  }
});

test("#45: replacing twice keeps the first original, going back removes it, by hand stores nothing", () => {
  const draft = start("B", [], { "2": "chest_dip_machine" });
  const once = act(draft, replace("e1", def("chest_dip_bw")));
  const twice = act(once, replace(once.exercises[1].key, def("pull_up")));
  assert.equal(twice.exercises[1].substitute_for, "chest_dip_machine");
  const back = act(twice, replace(twice.exercises[1].key, def("chest_dip_machine")));
  assert.equal("substitute_for" in back.exercises[1], false);

  const byHand = act(draft, { type: "remove_exercise", exercise: "e1" }, { type: "add_exercise", exercise: def("chest_dip_bw"), previous: null });
  const stored = finished(done(byHand, byHand.exercises.length - 1));
  assert.equal("substitute_for" in stored.exercises[0], false);
  assert.equal(remembered("B", "2", [stored]), "chest_dip_bw");

  const own = act(
    createDraft(customTemplate("Own"), draft.id, draft.started_at),
    { type: "add_exercise", exercise: def("leg_press"), previous: null },
  );
  const replacedOwn = act(own, replace(own.exercises[0].key, custom("custom:reps:beltsquat", "Belt squat")));
  assert.equal("substitute_for" in replacedOwn.exercises[0], false);
  assert.ok(replacedOwn.replaced);
  finished(done(replacedOwn, 0));
});

test("#45: the swap survives a reload, a retried finish and an edit", async () => {
  const swapped = done(reload(act(start("B", [], { "2": "chest_dip_machine" }), replace("e1", def("chest_dip_bw")))), 1);
  const w = finished(swapped);
  assert.equal(w.exercises[0].substitute_for, "chest_dip_machine");
  assert.deepEqual(validateWorkout(w), []);

  const lost = { ...w, exercises: w.exercises.map(({ substitute_for: _, ...entry }) => (void _, entry)) } as Workout;
  assert.deepEqual(compareFinishPayloads(w, structuredClone(w)), { equal: true });
  assert.deepEqual(compareFinishPayloads(w, lost), { equal: false, path: "exercises[0].substitute_for" });
  const retry = (stored: Workout) => finishWith({ insert: async () => "duplicate", read: async () => ({ found: true, row: stored }) }, w);
  assert.equal((await retry(structuredClone(w))).status, "saved");
  assert.equal((await retry(lost)).status, "conflict");

  const edited = applyEditAction(editDraft(w), { type: "set_value", exercise: "e0", set: "e0s0", field: "reps", text: "7" }, ctx);
  const built = buildEdit(edited);
  assert.ok(built.ok);
  assert.equal(built.edit.exercises[0].substitute_for, "chest_dip_machine");
});

test("#45: an edit of just the note keeps the swap, so the next preset still offers the usual variant", async () => {
  const swaps: [DefaultRoutineKey, string, ReturnType<typeof lift>][] = [
    ["B", "2", { ...lift("chest_dip_bw", sets(0, 10), "bw_plus"), substitute_for: "chest_dip_machine" }],
    ["B", "6", { ...lift("leg_press_calf_raise", sets(60, 12)), substitute_for: "standing_calf_raise" }],
    ["A", "finisher", { exercise_id: "adductor_squeeze", label: "Adductor squeeze", metric_type: "duration", timing: "single", sets: [hold(20)], substitute_for: "copenhagen_plank" }],
  ];
  for (const [routine, slot, entry] of swaps) {
    const w = workout("2026-01-05T18:00:00Z", [entry], routine);
    let row = structuredClone(w);
    const built = buildEdit(applyEditAction(editDraft(w), { type: "set_note", text: "Machine was taken" }, ctx));
    assert.ok(built.ok);
    const result = await editWith(
      {
        read: async () => ({ status: "found", workout: row, revision: 1 }),
        update: async (_id, _revision, edit) => ((row = { ...row, ...edit } as Workout), "updated"),
      },
      w.id,
      1,
      built.edit,
    );
    assert.equal(result.status, "saved");
    assert.deepEqual(row, { ...w, note: "Machine was taken" });
    assert.equal(remembered(routine, slot, [row]), entry.substitute_for);
  }
});

test("#45: the server takes the swap on presets only, and only another exercise's ID", () => {
  const entry = (extra: object) => ({ ...lift("chest_dip_bw", sets(0, 10), "bw_plus"), ...extra });
  const problems = (kind: DefaultRoutineKey | "custom" | "import", substitute_for: unknown) =>
    validateWorkout(workout("2026-01-05T18:00:00Z", [entry({ substitute_for })] as never, kind));
  assert.deepEqual(problems("B", "chest_dip_machine"), []);
  for (const value of ["", null, 7, undefined, "chest_dip_bw"]) assert.equal(problems("B", value).length, 1, String(value));
  assert.equal(problems("custom", "chest_dip_machine").length, 1);
  assert.equal(problems("import", "chest_dip_machine").length, 1);
});

test("#45: a finished workout keeps warm-ups and holds beside a swap", () => {
  const w = {
    ...workout("2026-01-05T18:00:00Z", [
      { ...lift("leg_press", [warmup(40, 10), ...sets(90, 12)]), substitute_for: "incline_db_press" },
      { ...timed("copenhagen_plank", [hold(20)]), substitute_for: "adductor_squeeze" },
    ], "A"),
  };
  assert.deepEqual(validateWorkout(w), []);
  const built = buildEdit(editDraft(w));
  assert.ok(built.ok);
  assert.deepEqual(built.edit.exercises, w.exercises);
});
