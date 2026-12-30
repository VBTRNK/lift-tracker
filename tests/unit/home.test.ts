// Home's rules (#85, Pictogram Signal v3): variants, suggestion, dated
// punchcard week, rotation rail ordering and monogram collisions, inline switch
// vs picker collapse, and set totals. Invented data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { attendance, counted, localDate } from "../../src/domain/attendance.ts";
import { chosenVariants, presetPlan } from "../../src/domain/draft.ts";
import { formatDayIn, formatToday } from "../../src/domain/format.ts";
import {
  dayText,
  homeRail,
  lastDone,
  railMonograms,
  routineTotalSets,
  slotText,
  titleLetter,
  variantControl,
  weekDays,
  weekWorkouts,
  workoutLetter,
  type HomeRail,
} from "../../src/domain/home.ts";
import { nextPreset } from "../../src/domain/rotation.ts";
import { DEFAULT_ROUTINE_LIST, type Routine } from "../../src/domain/routines.ts";
import type { HomeWorkoutSummary, Workout } from "../../src/domain/types.ts";
import { buildSnapshot } from "../../src/lib/offline-data.ts";
import { lift, sets, workout } from "./helpers.ts";

const [A, B] = DEFAULT_ROUTINE_LIST;
const NOW = new Date("2026-12-27T10:00:00Z"); // a Sunday
const TODAY = "2026-12-27";
const row = lift("seated_machine_row", sets(50, 10, 10, 10));
const dip = lift("chest_dip_bw", sets(0, 8), "bw_plus");

test("#85 V1: a variant is the pick, else the last one logged in that slot, else unset while it must be asked", () => {
  const chosen = (list: Workout[], pick = {}) => chosenVariants(presetPlan(B, list), pick);
  const none = { "2": null, "6": "standing_calf_raise" };
  const onlyRow = workout("2026-12-02T17:00:00Z", [row], "B");
  const withDip = workout("2026-12-07T17:00:00Z", [row, dip], "B");
  const again = workout("2026-12-11T17:00:00Z", [row], "B");

  assert.deepEqual(chosen([]), none, "before the first B");
  assert.deepEqual(chosen([onlyRow]), none, "a first B with only the row in it");
  assert.equal(chosen([onlyRow, withDip])["2"], "chest_dip_bw");
  assert.equal(chosen([onlyRow, withDip, again])["2"], "chest_dip_bw", "a B without a dip keeps the one before it");
  assert.equal(chosen([onlyRow], { "2": "chest_dip_machine" })["2"], "chest_dip_machine");

  // The same from the phone's own copy, written and read back as text.
  for (const list of [[], [onlyRow], [onlyRow, withDip, again]]) {
    const copy = JSON.parse(JSON.stringify(buildSnapshot("u", "s", 0, list)));
    assert.deepEqual(chosenVariants(copy.plans.B, {}), chosen(list));
    assert.equal(copy.suggested, nextPreset(list));
    assert.equal(copy.version, 2);
  }
});

test("#85 V2: nothing is suggested before a rotating workout is finished, or when none rotate", () => {
  const custom = workout("2026-12-01T17:00:00Z", [row]);
  const b = workout("2026-12-02T17:00:00Z", [row], "B");
  assert.equal(nextPreset([], [A, B]), null);
  assert.equal(nextPreset([custom], [A, B]), null);
  assert.equal(nextPreset([b], [{ ...A, in_rotation: false }, { ...B, in_rotation: false }]), null);
  assert.equal(nextPreset([b], [A, B]), "A");
});

test("variantControl: 2 short derived labels use inline switch; 3+ or >11-char labels collapse to picker", () => {
  assert.deepEqual(
    variantControl([{ label: "Chest dip (machine)" }, { label: "Chest dip (BW)" }]),
    { kind: "switch", labels: ["Machine", "BW"] },
  );
  assert.deepEqual(
    variantControl([{ label: "Standing calf raise" }, { label: "Leg-press calf raise" }]),
    { kind: "switch", labels: ["Standing", "Leg-press"] },
  );
  assert.deepEqual(
    variantControl([{ label: "Cable fly low" }, { label: "Cable fly high" }]),
    { kind: "switch", labels: ["Low", "High"] },
  );
  assert.deepEqual(
    variantControl([{ label: "Row" }, { label: "Pull" }]),
    { kind: "switch", labels: ["Row", "Pull"] },
  );
  // Workout A finisher (Decision 1 = a): no shared affix, 16 chars -> picker
  assert.deepEqual(
    variantControl([{ label: "Copenhagen plank" }, { label: "Adductor squeeze" }]),
    { kind: "picker" },
  );
  // 3+ variants always collapse to picker
  assert.deepEqual(
    variantControl([
      { label: "Standing calf raise" },
      { label: "Seated calf raise" },
      { label: "Leg-press calf raise" },
    ]),
    { kind: "picker" },
  );
  // Derived label > 11 chars collapses to picker
  assert.deepEqual(
    variantControl([{ label: "Barbell squat" }, { label: "Bulgarian split squat" }]),
    { kind: "picker" },
  );
  // Case-insensitive duplicate derived labels fall back to picker
  assert.deepEqual(
    variantControl([{ label: "Dip (machine)" }, { label: "Dip (Machine)" }]),
    { kind: "picker" },
  );
});

test("#85: a line says sets and target, or just the sets; routineTotalSets sums slots", () => {
  assert.deepEqual(B.slots.slice(0, 2).map(slotText), ["3×6–10", "3×10–15"]);
  assert.equal(slotText(A.slots[6]), "1×15–20s");
  assert.equal(slotText({ sets: 3, target: { min: 8, max: 8, unit: "reps" } }), "3×8");
  assert.equal(slotText({ sets: 3, target: null }), "3 sets");
  assert.equal(slotText({ sets: 1, target: null }), "1 set");
  assert.equal(routineTotalSets(A), 15);
  assert.equal(routineTotalSets(B), 16);
});

/** Compact string of rail state: `shown | rotating | other`, `*` = next, `[...]` = selected. */
function readRail({ shown, isNext, rotating, other }: HomeRail): string {
  const head =
    shown === null ? "-" : (shown === "custom" ? "custom" : shown.key) + (isNext ? "*" : "");
  const tile = (t: HomeRail["rotating"][number]) => {
    const core = `${t.routine.key}:${t.monogram}${t.isNext ? "*" : ""}`;
    return t.isSelected ? `[${core}]` : core;
  };
  return `${head} | ${rotating.map(tile).join(" ")} | ${other.map(tile).join(" ")}`.trim();
}

test("homeRail keeps canonical (position, key) order while marking suggested and selected tiles", () => {
  const C: Routine = { ...A, key: "r_00000001", title: "Workout C", position: 2 };
  const off: Routine = { ...A, key: "r_00000002", title: "Travel", position: 0, in_rotation: false };
  const all = [off, C, B, A];

  assert.equal(readRail(homeRail([A, B], "B", null)), "B* | A:A [B:B*] |");
  assert.equal(readRail(homeRail([A, B], "B", "A")), "A | [A:A] B:B* |");
  assert.equal(readRail(homeRail([A, B], "B", "B")), "B* | A:A [B:B*] |");
  assert.equal(readRail(homeRail([A, B], "B", "custom")), "custom | A:A B:B* |");

  assert.equal(
    readRail(homeRail(all, "B", null)),
    "B* | A:A [B:B*] r_00000001:C | r_00000002:T",
    "rotating stays in position order, off-rotation separated after",
  );
  assert.equal(
    readRail(homeRail(all, "B", "r_00000002")),
    "r_00000002 | A:A B:B* r_00000001:C | [r_00000002:T]",
  );

  assert.equal(readRail(homeRail([A, B], null, null)), "- | A:A B:B |", "nothing to suggest");
  assert.equal(readRail(homeRail([A, B], null, "A")), "A | [A:A] B:B |");
  assert.equal(readRail(homeRail([], null, null)), "- |  |", "routines can't be read");
  assert.equal(readRail(homeRail([], null, "custom")), "custom |  |");
  assert.equal(readRail(homeRail([A, B], "B", "r_deleted")), "B* | A:A [B:B*] |", "a picked routine deleted meanwhile");
  assert.equal(readRail(homeRail([A], "B", null)), "- | A:A |", "a suggestion that isn't there");
});

test("railMonograms disambiguates colliding letters with letter + 1-based index (N1)", () => {
  assert.deepEqual(railMonograms([{ title: "Workout A" }, { title: "Workout B" }]), ["A", "B"]);
  assert.deepEqual(railMonograms([{ title: "Workout 1" }, { title: "Workout 2" }]), ["W1", "W2"]);
  assert.deepEqual(railMonograms([{ title: "Push 1" }, { title: "Push 2" }]), ["P1", "P2"]);
  assert.deepEqual(
    railMonograms([{ title: "Workout A" }, { title: "Upper A" }, { title: "Workout B" }]),
    ["A1", "A2", "B"],
  );
});

test("#85 1f: a letter is the title's last word if that is one letter, else its first letter", () => {
  for (const [title, letter] of [
    ["Workout A", "A"],
    ["workout b", "B"],
    ["  Workout  C ", "C"],
    ["Push", "P"],
    ["push day", "P"],
    ["Workout 2", "W"],
    ["Upper +", "U"],
    ["2 Upper Body", "U"],
    ["5/3/1", "5"],
    ["D", "D"],
    ["Été", "É"],
  ]) {
    assert.equal(titleLetter(title), letter, title);
  }
  const one = (kind: "A" | "custom" | "import", title: string) => ({ ...workout("2026-12-21T17:00:00Z", [row], kind), title });
  assert.equal(workoutLetter(one("A", "Workout A"), ["A", "B"]), "A");
  assert.equal(workoutLetter(one("A", "Workout A"), ["B"]), "+", "its routine was deleted");
  assert.equal(workoutLetter(one("A", "Workout A"), null), "A", "routines can't be read, so nothing is called deleted");
  assert.equal(workoutLetter(one("custom", "Hotel A"), ["A"]), "+");
  assert.equal(workoutLetter(one("import", "Upper"), ["A"]), "+");
});

const week = (list: Workout[], now = NOW, today = localDate(now)) =>
  weekDays(weekWorkouts(list, ["A", "B"], now), today)
    .map(({ letter, when }) => (when === "coming" ? "." : when === "today" ? `[${letter ?? ""}]` : (letter ?? "|")))
    .join(" ");

test("#85 1f: every mark of the week has words, and done and in progress differ", () => {
  assert.equal(dayText({ letter: "Q", when: "past" }), "Q done");
  assert.equal(dayText({ letter: "Q", when: "today" }), "Q done");
  assert.equal(dayText({ letter: "Q", when: "today" }, "Q"), "Q in progress");
  assert.equal(dayText({ letter: null, when: "today" }, "+"), "Other workout in progress");
  assert.equal(dayText({ letter: "+", when: "past" }), "Other workout done");
  assert.equal(dayText({ letter: null, when: "past" }), "no workout");
  assert.equal(dayText({ letter: null, when: "today" }), "no workout yet");
  assert.equal(dayText({ letter: null, when: "coming" }), "to come");
});

test("#85 1f: the week runs from Monday to today, in Amsterdam, with a day's later workout and day numbers", () => {
  const at = (time: string, kind: "A" | "B" | "custom" | "import") => workout(time, [row], kind);
  const list = [
    at("2026-12-20T22:59:00Z", "B"), // Sunday 23:59
    at("2026-12-20T23:01:00Z", "A"), // Monday 00:01
    at("2026-12-23T17:00:00Z", "B"),
    at("2026-12-26T19:00:00Z", "custom"),
    at("2026-12-26T09:00:00Z", "A"),
  ];
  assert.equal(week(list), "A | B | | + []");
  assert.equal(week([...list, at("2026-12-27T08:00:00Z", "B")]), "A | B | | + [B]");
  assert.equal(week([...list, at("2026-12-27T23:15:00Z", "import")]), "A | B | | + []", "dated tomorrow");
  assert.equal(week(list, new Date("2026-12-23T18:00:00Z")), "A | [B] . . . .", "days to come have no letter");
  assert.equal(week([]), "| | | | | | []");
  const twice = at("2026-12-22T17:00:00Z", "A");
  assert.equal(week([twice, twice]), "| A | | | | []");
  // A screen left open overnight: the same rows, a new day and a new week.
  assert.equal(week(list, NOW, "2026-12-28"), "[] . . . . . .");
  const crossYear = weekDays([], "2027-01-01");
  assert.deepEqual(
    crossYear.map((day) => day.date),
    ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"],
  );
  assert.deepEqual(
    crossYear.map((day) => day.day),
    [28, 29, 30, 31, 1, 2, 3],
  );
});

test("#85 M1, X2: counted takes Home's slim rows; a renamed routine keeps the saved name, and the phone's copy has none", () => {
  const dates = ["02", "07", "09", "11", "14", "16", "21", "23", "26"];
  const done = dates.map((day, i) => workout(`2026-12-${day}T17:00:00Z`, [row], i % 2 ? "B" : "A"));
  const second = workout("2026-12-26T19:00:00Z", [row]);
  const later = workout("2026-12-27T23:15:00Z", [row], "import");
  const list = [later, ...done, second, second];
  assert.equal(localDate(later.started_at), "2026-12-28");
  assert.equal(attendance(list, "month", NOW).at(-1)!.count, 11);
  assert.deepEqual(counted(list, TODAY).map((one) => one.id), [...done, second].map((one) => one.id), "distinct, oldest first");
  assert.equal(counted(list, "2026-12-28").length, 11, "a day later it counts");
  assert.deepEqual(counted([later], TODAY), []);

  const slim = done.map(
    ({ id, started_at, ended_at, title, routine_key, source, exercises }) =>
      ({ id, started_at, ended_at, title: `Saved ${title}`, routine_key, source, exercises }) as HomeWorkoutSummary,
  );
  const renamed = [{ ...A, title: "Renamed X" }, B];
  assert.deepEqual(weekWorkouts(slim, ["A", "B"], NOW).map((one) => one.letter), ["A", "B", "A"]);
  const copy = JSON.stringify(buildSnapshot("u", "s", +NOW, slim, renamed));
  assert.ok(copy.includes("Renamed X") && !copy.includes("Saved "));
});

test("#85: when a routine was last done, with the year only if it isn't this one", () => {
  const at = (start: string, minutes: number, kind: "A" | "B" | "custom") => ({
    ...workout(start, [row], kind),
    ended_at: new Date(Date.parse(start) + minutes * 60_000).toISOString(),
  });
  const list = [at("2026-12-23T17:00:00Z", 55, "B"), at("2026-12-11T17:00:00Z", 70, "B"), at("2025-11-30T23:30:00Z", 60, "A"), at("2026-12-26T17:00:00Z", 5, "custom")];
  const last = lastDone([...list, at("2026-12-28T17:00:00Z", 9, "B")], NOW);
  assert.deepEqual(last, {
    A: { date: "2025-12-01", duration: "1h" },
    B: { date: "2026-12-23", duration: "55m" },
  });
  assert.equal(formatDayIn("2026-12-23", "2027-01-02"), "23 Dec 2026");
  assert.equal(formatToday(TODAY), "Sunday 27 December");
});
