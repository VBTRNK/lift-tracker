import assert from "node:assert/strict";
import { test } from "node:test";
import { compareFinishPayloads } from "../../src/domain/finish-equality.ts";
import { nextPreset, repeatCustom } from "../../src/domain/rotation.ts";
import type { Workout } from "../../src/domain/types.ts";
import { validateWorkout } from "../../src/domain/validate.ts";
import { hold, lift, sets, timed, warmup, workout } from "./helpers.ts";

const submitted = workout("2025-06-02T16:00:00Z", [
  lift("incline_db_press", [warmup(10, 10), ...sets(22.5, 10, 9)]),
  timed("copenhagen_plank", [hold(20)]),
], "A");

test("finish equality: the same submission read back from the database is equal", () => {
  const stored = JSON.parse(JSON.stringify(submitted)) as Record<string, unknown>;
  stored.started_at = "2025-06-02T18:00:00+02:00";
  stored.ended_at = "2025-06-02 17:00:00+00";
  const exercises = stored.exercises as { sets: Record<string, unknown>[] }[];
  exercises[0].sets[1].weight_kg = "22.50";
  exercises[0].sets[2].reps = "9";
  stored.note = "";
  assert.deepEqual(compareFinishPayloads(submitted, stored as unknown as Workout), { equal: true });
});

test("finish equality: any change is a conflict that names the field", () => {
  const cases: [string, (w: Workout) => void][] = [
    ["id", (w) => { w.id = "other"; }],
    ["started_at", (w) => { w.started_at = "2025-06-02T16:00:01Z"; }],
    ["title", (w) => { w.title = "Other"; }],
    ["note", (w) => { w.note = "Late"; }],
    ["exercises.length", (w) => { w.exercises.pop(); }],
    ["exercises[0].exercise_id", (w) => { w.exercises[0].exercise_id = "leg_press"; }],
    ["exercises[0].sets.length", (w) => { w.exercises[0].sets.pop(); }],
    ["exercises[0].sets[1].weight_kg", (w) => { w.exercises[0].sets[1].weight_kg = 22.51; }],
    ["exercises[0].sets[1].weight_kg", (w) => { w.exercises[0].sets[1].weight_kg = null; }],
    ["exercises[0].sets[2].reps", (w) => { w.exercises[0].sets[2].reps = 8; }],
    ["exercises[0].sets[0].is_warmup", (w) => { w.exercises[0].sets[0].is_warmup = false; }],
    ["exercises[1].sets[0].duration_sec", (w) => { w.exercises[1].sets[0].duration_sec = 21; }],
  ];
  for (const [path, change] of cases) {
    const stored = structuredClone(submitted);
    change(stored);
    assert.deepEqual(compareFinishPayloads(submitted, stored), { equal: false, path }, path);
  }
});

test("finish equality: sets compare in order", () => {
  const stored = structuredClone(submitted);
  stored.exercises[0].sets.reverse();
  assert.equal(compareFinishPayloads(submitted, stored).equal, false);
});

test("rotation: the opposite of the latest finished preset; imports and customs don't count", () => {
  assert.equal(nextPreset([]), null);
  const history = [
    workout("2025-06-02T16:00:00Z", [lift("leg_press", sets(90, 10))], "B"),
    workout("2025-06-04T16:00:00Z", [lift("leg_press", sets(90, 10))], "A"),
    workout("2025-06-05T16:00:00Z", [lift("leg_press", sets(90, 10))], "custom"),
    workout("2025-06-06T16:00:00Z", [lift("leg_press", sets(90, 10))], "import"),
  ];
  assert.equal(nextPreset(history), "B");
  assert.equal(nextPreset([...history].reverse()), "B", "order of the input doesn't matter");
  assert.equal(nextPreset(history.slice(2)), null, "only customs and imports: the owner chooses");
});

test("custom repeat: a new unchecked draft; notes and empty exercises left out; original intact", () => {
  const original = workout("2025-06-07T09:00:00Z", [
    lift("pull_up", [warmup(0, 5), ...sets(5, 8, 7)], "bw_plus"),
    lift("leg_press", []),
    timed("copenhagen_plank", [hold(25)]),
  ], "custom");
  original.title = "Hotel gym";
  original.note = "Short on time";
  const before = structuredClone(original);

  const draft = repeatCustom(original, "new-id", "2025-06-14T09:00:00.000Z");
  assert.equal(draft.id, "new-id");
  assert.equal(draft.started_at, "2025-06-14T09:00:00.000Z");
  assert.equal(draft.title, "Hotel gym");
  assert.equal(draft.note, null);
  assert.equal(draft.source, "custom");
  assert.deepEqual(draft.exercises.map((e) => e.exercise_id), ["pull_up", "copenhagen_plank"]);
  assert.deepEqual(
    draft.exercises[0].sets.map((s) => [s.weight_kg, s.reps, s.is_warmup, s.done]),
    [[0, 5, true, false], [5, 8, false, false], [5, 7, false, false]],
  );
  assert.equal(draft.exercises[1].metric_type === "duration" && draft.exercises[1].timing, "per_side");

  draft.exercises[0].sets[1].reps = 12;
  draft.title = "Edited";
  assert.deepEqual(original, before);
  assert.throws(() => repeatCustom(workout("2025-06-07T09:00:00Z", [], "A"), "x", "2025-06-14T09:00:00Z"));
});

test("validation accepts a well-formed workout of each source", () => {
  assert.deepEqual(validateWorkout(submitted), []);
  const imported = workout("2025-06-02T16:00:00Z", [lift("pull_up", sets(null, 6), "bw_plus")], "import");
  assert.deepEqual(validateWorkout(imported), []);
  const custom = workout("2025-06-02T16:00:00Z", [lift("chest_dip_bw", sets(-17.5, 10), "bw_plus")], "custom");
  assert.deepEqual(validateWorkout(custom), []);
});

test("validation enforces the source combinations and the time order", () => {
  const wrong = (change: (w: Record<string, unknown>) => void) => {
    const copy = structuredClone(submitted) as unknown as Record<string, unknown>;
    change(copy);
    return validateWorkout(copy);
  };
  assert.ok(wrong((w) => { w.routine_key = null; }).some((p) => p.startsWith("routine_key")));
  assert.ok(wrong((w) => { w.import_key = "strong:x"; }).some((p) => p.startsWith("import_key")));
  assert.ok(wrong((w) => { w.source = "custom"; }).some((p) => p.startsWith("routine_key")));
  assert.ok(wrong((w) => { w.source = "strong_import"; w.routine_key = null; }).some((p) => p.startsWith("import_key")));
  assert.ok(wrong((w) => { w.ended_at = "2025-06-02T15:59:59Z"; }).some((p) => p.startsWith("ended_at")));
  assert.ok(wrong((w) => { w.exercises = []; }).some((p) => p.startsWith("exercises")));
  assert.ok(wrong((w) => { w.title = "t".repeat(201); }).some((p) => p.startsWith("title")));
  assert.deepEqual(wrong((w) => { w.title = "\u{1F3CB}".repeat(200); }), [], "200 code points fit");
  assert.ok(wrong((w) => { w.note = "n".repeat(5001); }).some((p) => p.startsWith("note")));
  assert.deepEqual(wrong((w) => { w.note = "n".repeat(5000); }), []);
  const asImport = (key: string) => wrong((w) => { w.source = "strong_import"; w.routine_key = null; w.import_key = key; });
  assert.deepEqual(asImport("strong:2025-06-02T16:00:00.000Z"), []);
  assert.ok(asImport("   ").some((p) => p.startsWith("import_key")), "blank import key");
  assert.ok(asImport("k".repeat(201)).some((p) => p.startsWith("import_key")), "long import key");
});

test("validation rejects blank, impossible or misplaced set values", () => {
  const withSet = (metric: "weight_reps" | "bw_plus" | "duration", set: Record<string, unknown>, kind: "custom" | "import" = "custom") => {
    const w = workout("2025-06-02T16:00:00Z", [], kind) as unknown as Record<string, unknown>;
    w.exercises = [{
      exercise_id: "x",
      label: "X",
      metric_type: metric,
      ...(metric === "duration" ? { timing: "single" } : {}),
      sets: [{ weight_kg: null, reps: null, duration_sec: null, is_warmup: false, ...set }],
    }];
    return validateWorkout(w);
  };
  assert.deepEqual(withSet("weight_reps", { weight_kg: 20, reps: 10 }), []);
  assert.notDeepEqual(withSet("weight_reps", { reps: 10 }), [], "blank load");
  assert.notDeepEqual(withSet("weight_reps", { weight_kg: 20 }), [], "blank reps");
  assert.notDeepEqual(withSet("weight_reps", { weight_kg: -5, reps: 10 }), [], "negative load");
  assert.notDeepEqual(withSet("weight_reps", { weight_kg: 20.125, reps: 10 }), [], "thousandths");
  assert.notDeepEqual(withSet("weight_reps", { weight_kg: 20, reps: 0 }), [], "zero reps");
  assert.notDeepEqual(withSet("weight_reps", { weight_kg: 20, reps: 10, duration_sec: 30 }), []);
  assert.notDeepEqual(withSet("bw_plus", { reps: 10 }), [], "missing load outside imports");
  assert.deepEqual(withSet("bw_plus", { reps: 10 }, "import"), []);
  assert.deepEqual(withSet("duration", { duration_sec: 30 }), []);
  assert.notDeepEqual(withSet("duration", { duration_sec: 0 }), []);
  assert.notDeepEqual(withSet("duration", { duration_sec: 30, reps: 1 }), []);
  assert.notDeepEqual(withSet("weight_reps", { weight_kg: 20, reps: 10, extra: 1 }), [], "unknown field");
});
