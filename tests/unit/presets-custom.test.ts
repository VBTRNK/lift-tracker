// Workout B, the preset choice, custom workouts and repeat (S4): T4 (B) and
// T5, plus the variant memory and custom exercises (ADR-014). Invented data
// only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { attendance } from "../../src/domain/attendance.ts";
import {
  applyDraftAction,
  buildSubmission,
  createDraft,
  customTemplate,
  missingChoices,
  parseStoredDraft,
  presetPlan,
  presetTemplate,
  repeatTemplate,
  templateFromPlan,
  type ActionContext,
  type DraftAction,
  type DraftState,
  type DraftTemplate,
} from "../../src/domain/draft.ts";
import {
  catalogueDefinition,
  customExerciseId,
  customExercises,
  exercisesNamed,
  newCustomExercise,
} from "../../src/domain/exercises.ts";
import { STRONG_LABELS } from "../../src/domain/strong-labels.ts";
import { validateWorkout } from "../../src/domain/validate.ts";
import { parseSubmission } from "../../src/lib/finish.ts";
import { ROUTINES } from "../../src/domain/routines.ts";
import { nextPreset } from "../../src/domain/rotation.ts";
import { loggableExerciseIds, summarize } from "../../src/domain/summaries.ts";
import type { Workout } from "../../src/domain/types.ts";
import { hold, lift, sets, timed, warmup, workout } from "./helpers.ts";

const T0 = Date.parse("2026-03-09T17:00:00Z");
let keys = 0;
const ctx = (now = T0): ActionContext => ({ now, newKey: () => `k${++keys}` });
let ids = 0;
const newId = () => `22222222-2222-4222-8222-${String(++ids).padStart(12, "0")}`;

function begin(template: DraftTemplate, at = T0): DraftState {
  return { draft: createDraft(template, newId(), new Date(at).toISOString()), undo: null };
}

function run(state: DraftState, ...actions: DraftAction[]): DraftState {
  return actions.reduce((current, action) => applyDraftAction(current, action, ctx()), state);
}

/** Types values into every row of the exercises named and checks them. */
function doAll(state: DraftState, values: Record<string, [string, string]>): DraftState {
  let next = state;
  for (const entry of state.draft.exercises) {
    const typed = values[entry.exercise_id];
    if (!typed) continue;
    for (const set of entry.sets) {
      next = run(
        next,
        { type: "set_value", exercise: entry.key, set: set.key, field: "weight", text: typed[0] },
        { type: "set_value", exercise: entry.key, set: set.key, field: "reps", text: typed[1] },
        { type: "toggle_done", exercise: entry.key, set: set.key },
      );
    }
  }
  return next;
}

function finished(state: DraftState, endMs = T0 + 3_600_000): Workout {
  const built = buildSubmission(state.draft, endMs);
  assert.ok(built.ok, built.ok ? "" : JSON.stringify(built.problems));
  return built.workout;
}

const dipMachine = "chest_dip_machine";
const dipBw = "chest_dip_bw";

test("T4 (B): the first Workout B has the routine's rows, blank loads, and Previous from imported history", () => {
  const imported = workout("2025-11-12T18:00:00Z", [lift("leg_press", [...sets(80, 15), ...sets(100, 12), ...sets(120, 10)])], "import");
  const finishedA = workout("2026-01-05T18:00:00Z", [lift("seated_leg_curl", sets(40, 12, 11))], "A");
  const template = presetTemplate(ROUTINES.B, [imported, finishedA], { "2": dipMachine });
  assert.equal(template.prefill, false, "a finished A doesn't end the first-B rule");
  assert.deepEqual(
    template.exercises.map((e) => e.sets.length),
    ROUTINES.B.slots.map((slot) => slot.sets),
  );
  assert.ok(template.exercises.every((e) => e.sets.every((set) => set.weight === "" && set.reps === "" && !set.done)));
  const press = template.exercises.find((e) => e.exercise_id === "leg_press");
  assert.equal(press?.sets.length, 2, "two leg-press rows, as the routine says");
  const previous = summarize([imported, finishedA], ["leg_press"]).leg_press.previous;
  assert.deepEqual(previous?.sets.map((set) => set.weight_kg), [80, 100, 120], "Previous still shows all of last time");
});

test("the first B asks for the dip; the other choices default to their first variant", () => {
  const plan = presetPlan(ROUTINES.B, []);
  assert.deepEqual(plan.choices.map((c) => [c.label, c.remembered, c.ask_first]), [
    ["Dip", null, true],
    ["Calf raise", null, false],
  ]);
  assert.deepEqual(missingChoices(plan, {}).map((c) => c.label), ["Dip"]);
  assert.equal(templateFromPlan(ROUTINES.B, plan, {}), null, "no B without a dip");
  assert.throws(() => presetTemplate(ROUTINES.B, []));
  assert.deepEqual(missingChoices(plan, { "2": "not_a_variant" }).map((c) => c.label), ["Dip"]);

  const bw = templateFromPlan(ROUTINES.B, plan, { "2": dipBw });
  assert.ok(bw);
  const dip = bw.exercises[1];
  assert.equal(dip.exercise_id, dipBw);
  assert.equal(dip.metric_type, "bw_plus");
  assert.equal(dip.unit_label, "kg added");
  assert.equal(bw.exercises[5].exercise_id, "standing_calf_raise");
  // A's finisher has a choice but no first-time question: one tap starts A.
  assert.deepEqual(missingChoices(presetPlan(ROUTINES.A, []), {}), []);
  assert.equal(presetTemplate(ROUTINES.A, []).exercises[6].exercise_id, "copenhagen_plank");
});

test("later Bs remember the latest B's dip, from history alone; customs and imports don't change it", () => {
  const older = workout("2026-01-06T18:00:00Z", [lift(dipMachine, sets(60, 12, 11, 10))], "B");
  const newer = workout("2026-01-13T18:00:00Z", [lift(dipBw, sets(0, 12, 11, 10), "bw_plus"), lift("leg_press_calf_raise", sets(90, 15))], "B");
  const skipped = workout("2026-01-20T18:00:00Z", [lift("leg_press", sets(100, 12))], "B");
  const custom = workout("2026-01-21T18:00:00Z", [lift(dipMachine, sets(70, 10))], "custom");
  const imported = workout("2026-01-22T18:00:00Z", [lift(dipMachine, sets(70, 10))], "import");
  const history = [custom, skipped, older, imported, newer];
  const plan = presetPlan(ROUTINES.B, history);
  assert.equal(plan.prefill, true);
  assert.deepEqual(plan.choices.map((c) => c.remembered), [dipBw, "leg_press_calf_raise"]);
  assert.deepEqual(missingChoices(plan, {}), []);

  const template = templateFromPlan(ROUTINES.B, plan, {});
  assert.ok(template);
  assert.equal(template.exercises[1].exercise_id, dipBw);
  assert.equal(template.exercises[5].exercise_id, "leg_press_calf_raise");
  // Prefill takes the chosen variant's own last performance.
  assert.deepEqual(template.exercises[1].sets.map((s) => [s.weight, s.reps]), [["0", "12"], ["0", "11"], ["0", "10"]]);

  // Switching back to the machine prefills from its latest performance of any source.
  const machine = templateFromPlan(ROUTINES.B, plan, { "2": dipMachine });
  assert.deepEqual(machine?.exercises[1].sets.map((s) => [s.weight, s.reps]), [["70", "10"], ["70", ""], ["70", ""]]);
  // The plan travels to the browser as JSON.
  assert.deepEqual(JSON.parse(JSON.stringify(plan)), plan);
});

test("the optional exercise is part of B: skipped by leaving it unchecked, never a third workout", () => {
  const template = presetTemplate(ROUTINES.B, [], { "2": dipMachine });
  const crunch = template.exercises[6];
  assert.equal(crunch.exercise_id, "weighted_decline_crunch");
  let state = begin(template);
  state = doAll(state, { seated_machine_row: ["50", "10"], [dipMachine]: ["40", "12"] });
  const b = finished(state);
  assert.equal(b.source, "preset");
  assert.equal(b.routine_key, "B");
  assert.deepEqual(b.exercises.map((e) => e.exercise_id), ["seated_machine_row", dipMachine]);
  assert.equal(nextPreset([b]), "A");
});

test("T5: complete A, save a named custom session and repeat it; B stays next, the original stays intact, both customs count", () => {
  const history: Workout[] = [];
  // Complete A.
  let a = begin(presetTemplate(ROUTINES.A, history), Date.parse("2026-03-02T17:00:00Z"));
  a = doAll(a, { incline_db_press: ["20", "10"] });
  history.push(finished(a, Date.parse("2026-03-02T18:00:00Z")));
  assert.equal(nextPreset(history), "B");

  // A named custom session with a catalogue and a new exercise.
  const hipThrust = newCustomExercise("Hip thrust", "weight_reps", undefined, customExercises(history));
  assert.ok(hipThrust.ok);
  let custom = begin(customTemplate("  Hotel gym "), Date.parse("2026-03-04T08:00:00Z"));
  assert.equal(custom.draft.title, "Hotel gym");
  assert.deepEqual(custom.draft.exercises, []);
  custom = run(
    custom,
    { type: "add_exercise", exercise: catalogueDefinition("pull_up")!, previous: null },
    { type: "add_exercise", exercise: hipThrust.definition, previous: null },
  );
  const [pull, hip] = custom.draft.exercises;
  custom = run(
    custom,
    { type: "add_set", exercise: pull.key },
    { type: "toggle_warmup", exercise: pull.key, set: pull.sets[0].key },
    { type: "set_note", text: "Short on time" },
  );
  custom = doAll(custom, { pull_up: ["0", "8"], [hipThrust.definition.id]: ["60", "12"] });
  assert.equal(hip.unit_label, "kg");
  const savedCustom = finished(custom, Date.parse("2026-03-04T09:00:00Z"));
  assert.equal(savedCustom.source, "custom");
  assert.equal(savedCustom.routine_key, null);
  history.push(savedCustom);
  assert.equal(nextPreset(history), "B", "a custom session doesn't change the rotation");
  const original = structuredClone(savedCustom);

  // Repeat it: a new unchecked draft with the same order, sets and values.
  const repeat = begin(repeatTemplate(savedCustom), Date.parse("2026-03-06T08:00:00Z"));
  assert.notEqual(repeat.draft.id, savedCustom.id);
  assert.equal(repeat.draft.title, "Hotel gym");
  assert.equal(repeat.draft.note, "", "the note is left out");
  assert.equal(repeat.draft.source, "custom");
  assert.deepEqual(repeat.draft.exercises.map((e) => e.exercise_id), ["pull_up", hipThrust.definition.id]);
  assert.deepEqual(
    repeat.draft.exercises.map((e) => e.sets.map((s) => [s.weight, s.reps, s.is_warmup, s.done])),
    [[["0", "8", true, false], ["0", "8", false, false]], [["60", "12", false, false]]],
  );
  assert.equal(repeat.draft.exercises[0].unit_label, "kg added");

  // Editing the repeat leaves the original intact.
  const r = repeat.draft.exercises[1];
  let edited = run(repeat, { type: "set_value", exercise: r.key, set: r.sets[0].key, field: "weight", text: "62,5" });
  edited = run(edited, { type: "toggle_done", exercise: r.key, set: r.sets[0].key });
  assert.deepEqual(savedCustom, original);
  const second = finished(edited, Date.parse("2026-03-06T09:00:00Z"));
  assert.deepEqual(second.exercises.map((e) => [e.exercise_id, e.sets.map((s) => s.weight_kg)]), [[hipThrust.definition.id, [62.5]]]);
  history.push(second);
  assert.equal(nextPreset(history), "B", "B is still next");

  // Both completed customs count, with the A: three in that week.
  const weeks = attendance(history, "week", new Date("2026-03-08T12:00:00Z"));
  assert.deepEqual(weeks.map((w) => w.count), [3]);
});

test("the picker is rebuilt from finished workouts: custom exercises as last logged, catalogue IDs left out", () => {
  const first = workout("2026-02-01T10:00:00Z", [
    lift("custom:reps:hipthrust", sets(50, 12)),
    lift("leg_press", sets(100, 10)),
    timed("custom:hold_side:sideplank", [hold(30)]),
  ], "custom");
  first.exercises[0].label = "Hip thrust (old name)";
  const later = workout("2026-02-08T10:00:00Z", [lift("custom:reps:hipthrust", sets(55, 12)), lift("strong:sled_push", sets(40, 1))], "custom");
  later.exercises[0].label = "Hip thrust";
  first.exercises[2].label = "Side plank";
  assert.deepEqual(customExercises([later, first]).map((e) => [e.id, e.label, e.unit_label]), [
    ["custom:reps:hipthrust", "Hip thrust", "kg"],
    ["custom:hold_side:sideplank", "Side plank", "s per side"],
    ["strong:sled_push", "strong:sled_push", "kg"],
  ], "sorted by name; the latest label wins");
  assert.equal(customExercises([]).length, 0);
});

test("a new custom exercise's ID comes from its name and metric", () => {
  assert.equal(customExerciseId("Hip thrust", "weight_reps"), "custom:reps:hipthrust");
  assert.equal(customExerciseId("  Café  Curl!! ", "weight_reps"), "custom:reps:cafecurl");
  assert.equal(customExerciseId("Ring dip", "bw_plus"), "custom:bw:ringdip");
  assert.equal(customExerciseId("Cable hold", "duration", "single"), "custom:hold:cablehold");
  assert.equal(customExerciseId("Cable-Hold", "duration", "single"), customExerciseId("cablehold", "duration", "single"), "separators never change the ID");
  assert.equal(customExerciseId("Side plank", "duration", "per_side"), "custom:hold_side:sideplank");
  assert.equal(customExerciseId("!!!", "weight_reps"), "");
  const plank = newCustomExercise("Side plank", "duration", "per_side", []);
  assert.ok(plank.ok);
  assert.deepEqual(plank.definition, {
    id: "custom:hold_side:sideplank",
    label: "Side plank",
    unit_label: "s per side",
    metric_type: "duration",
    timing: "per_side",
  });
  const dip = newCustomExercise("Ring dip", "bw_plus", undefined, []);
  assert.ok(dip.ok && dip.definition.unit_label === "kg added");
  assert.ok(!newCustomExercise("   ", "weight_reps", undefined, []).ok);
  assert.ok(!newCustomExercise("x".repeat(81), "weight_reps", undefined, []).ok);
});

test("S4-R1: two devices naming one exercise with different metrics keep two histories; the same metric shares one", () => {
  // Neither device has seen the other's exercise: both drafts predate the first save.
  const loaded = newCustomExercise("Cable Hold", "weight_reps", undefined, []);
  const timedOne = newCustomExercise("Cable Hold", "duration", "single", []);
  const perSide = newCustomExercise("cable hold", "duration", "per_side", []);
  assert.ok(loaded.ok && timedOne.ok && perSide.ok);
  const idsMade = [loaded.definition.id, timedOne.definition.id, perSide.definition.id];
  assert.equal(new Set(idsMade).size, 3, idsMade.join());
  const again = newCustomExercise("cable-hold", "duration", "single", []);
  assert.ok(again.ok && again.definition.id === timedOne.definition.id, "same name and metric on another device: same ID");

  const history = [
    workout("2026-02-01T10:00:00Z", [{ exercise_id: loaded.definition.id, label: "Cable Hold", metric_type: "weight_reps", sets: sets(20, 12) }], "custom"),
    workout("2026-02-02T10:00:00Z", [{ exercise_id: timedOne.definition.id, label: "Cable Hold", metric_type: "duration", timing: "single", sets: [hold(40)] }], "custom"),
    workout("2026-02-03T10:00:00Z", [{ exercise_id: perSide.definition.id, label: "Cable Hold", metric_type: "duration", timing: "per_side", sets: [hold(90)] }], "custom"),
  ];
  for (const w of history) assert.deepEqual(validateWorkout(w), []);
  const picker = customExercises(history);
  assert.deepEqual(picker.map((e) => [e.id, e.unit_label]).sort(), [
    [loaded.definition.id, "kg"],
    [timedOne.definition.id, "s"],
    [perSide.definition.id, "s per side"],
  ].sort(), "a fresh device offers all three, each with its own metric");
  const summaries = summarize(history, idsMade);
  assert.deepEqual(summaries[timedOne.definition.id].previous?.sets.map((x) => x.duration_sec), [40], "the single hold's Previous isn't the per-side one");
  assert.deepEqual(summaries[loaded.definition.id].previous?.sets.map((x) => x.weight_kg), [20]);

  // Naming it again offers all three to pick from, with their units.
  const named = newCustomExercise("Cable hold", "weight_reps", undefined, picker);
  assert.ok(!named.ok);
  assert.equal(named.matches.length, 3);
  for (const unit of ["(kg)", "(s)", "(s per side)"]) assert.ok(named.message.includes(`Cable Hold ${unit}`), unit);
  assert.ok(named.message.includes("Pick the one you mean"));
});

test("S4-R1: the server refuses an ID whose metric isn't the one it was made for, catalogue IDs included", () => {
  const base = workout("2026-02-01T10:00:00Z", [], "custom");
  const withEntry = (entry: Workout["exercises"][number]) => validateWorkout({ ...base, exercises: [entry] });
  assert.deepEqual(withEntry({ exercise_id: "custom:reps:cablehold", label: "Cable Hold", metric_type: "weight_reps", sets: sets(20, 12) }), []);
  for (const entry of [
    { exercise_id: "custom:reps:cablehold", label: "Cable Hold", metric_type: "duration", timing: "single", sets: [hold(40)] },
    { exercise_id: "custom:hold:cablehold", label: "Cable Hold", metric_type: "duration", timing: "per_side", sets: [hold(40)] },
    { exercise_id: "custom:bw:ringdip", label: "Ring dip", metric_type: "weight_reps", sets: sets(0, 8) },
    { exercise_id: "custom:cablehold", label: "Cable Hold", metric_type: "weight_reps", sets: sets(20, 12) },
    { exercise_id: "custom:reps:Cable Hold", label: "Cable Hold", metric_type: "weight_reps", sets: sets(20, 12) },
  ] as Workout["exercises"]) {
    assert.ok(withEntry(entry).some((p) => p.includes("exercise_id")), entry.exercise_id);
  }
  assert.ok(withEntry(timed("adductor_squeeze", [hold(30)])).some((p) => p.includes("metric_type")), "adductor squeeze is a single hold");
  assert.ok(withEntry(lift("pull_up", sets(0, 8))).some((p) => p.includes("metric_type")), "pull-up is bw_plus");
  assert.deepEqual(withEntry(lift("strong:sled_push", sets(40, 1))), [], "imported IDs keep their own definition");
  // The logger's finish path refuses it before writing anything.
  const parsed = parseSubmission({ ...base, id: newId(), exercises: [{ exercise_id: "custom:reps:x", label: "X", metric_type: "duration", timing: "single", sets: [hold(30)] }] });
  assert.ok(!parsed.ok);
});

test("S4-R2: a new name that means a listed exercise offers it with its own ID, ignoring case, spaces and punctuation", () => {
  const catalogue = loggableExerciseIds().map((id) => catalogueDefinition(id)!);
  const imported = { id: "strong:reviewer_odd_lift", label: "Reviewer odd lift", unit_label: "kg", metric_type: "weight_reps" as const };
  const known = [...catalogue, imported, { id: "custom:reps:cafecurl", label: "Café curl", unit_label: "kg", metric_type: "weight_reps" as const }];
  const offers = (name: string) => {
    const result = newCustomExercise(name, "weight_reps", undefined, known);
    assert.ok(!result.ok, name);
    return result.matches.map((e) => e.id);
  };
  assert.deepEqual(offers("Pull Up"), ["pull_up"], "Strong's spelling and the catalogue's agree");
  assert.deepEqual(offers("pull-up"), ["pull_up"]);
  assert.deepEqual(offers("Reviewer odd-lift"), ["strong:reviewer_odd_lift"]);
  assert.deepEqual(offers("CAFE CURL"), ["custom:reps:cafecurl"]);
  assert.deepEqual(offers("Chest Dip (Assisted)"), ["chest_dip_bw"]);
  assert.deepEqual(offers("Triceps Extension"), ["triceps_extension"]);
  assert.deepEqual(offers("Triceps Extension (Machine)"), ["triceps_extension"]);
  // S4-R2 round 2: a separator left out matches as well as one swapped.
  assert.deepEqual(offers("Pullup"), ["pull_up"]);
  assert.deepEqual(offers("PULLUP"), ["pull_up"]);
  assert.deepEqual(offers("legpress"), ["leg_press"]);
  assert.deepEqual(offers("SeatedLegCurl(Machine)"), ["seated_leg_curl"], "a joined Strong spelling");
  assert.deepEqual(offers("Revieweroddlift"), ["strong:reviewer_odd_lift"]);
  assert.deepEqual(offers("cafécurl"), ["custom:reps:cafecurl"]);
  // Every Strong spelling of a loggable catalogue exercise finds it.
  for (const [label, mapping] of Object.entries(STRONG_LABELS)) {
    const target = catalogue.find((e) => e.id === mapping.exercise_id);
    if (!target) continue;
    assert.ok(exercisesNamed(label, known).some((e) => e.id === target.id), label);
  }
  // Strong's unqualified Chest Dip is import-only (D5): no new exercise, no guess.
  for (const spelling of ["Chest Dip", "ChestDip", "chest-dip", "Chest dip (historical)"]) {
    const dip = newCustomExercise(spelling, "weight_reps", undefined, known);
    assert.ok(!dip.ok && dip.matches.length === 0 && /imported history/.test(dip.message), spelling);
    assert.doesNotMatch(dip.message, /unconfirmed/i, spelling);
  }
  // An unmapped import with a hyphen, and a joined custom spelling of it.
  const facePull = { id: "strong:face_pull", label: "Face-Pull", unit_label: "kg", metric_type: "weight_reps" as const };
  for (const spelling of ["Face Pull", "FacePull", "face_pull"]) {
    const result = newCustomExercise(spelling, "weight_reps", undefined, [...known, facePull]);
    assert.ok(!result.ok && result.matches.map((e) => e.id).join() === "strong:face_pull", spelling);
  }
  // Several exercises share the joined name: all are offered, none is picked.
  const twins = [...known, facePull, { id: "custom:hold:facepull", label: "Facepull", unit_label: "s", metric_type: "duration" as const, timing: "single" as const }];
  const both = newCustomExercise("face pull", "weight_reps", undefined, twins);
  assert.ok(!both.ok);
  assert.deepEqual(both.matches.map((e) => e.id).sort(), ["custom:hold:facepull", "strong:face_pull"]);
  assert.ok(newCustomExercise("Hip thrust", "weight_reps", undefined, known).ok);
});

test("a custom draft with no exercises yet survives a reload and can't finish empty", () => {
  const state = begin(customTemplate("Travel"));
  const restored = parseStoredDraft(JSON.stringify(state.draft));
  assert.deepEqual(restored, state.draft);
  const built = buildSubmission(state.draft, T0 + 1000);
  assert.ok(!built.ok);
  // An added exercise prefills from its last performance in a custom workout.
  const previous = summarize([workout("2026-02-01T10:00:00Z", [lift("leg_press", [warmup(40, 10), ...sets(100, 10, 9)])], "custom")], ["leg_press"]).leg_press.previous;
  const added = run(state, { type: "add_exercise", exercise: catalogueDefinition("leg_press")!, previous });
  assert.deepEqual(added.draft.exercises[0].sets.map((s) => [s.weight, s.reps]), [["100", "10"]]);
});
