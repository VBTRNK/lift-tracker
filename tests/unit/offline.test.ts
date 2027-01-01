// The phone's copy for use without signal (ADR-002, ADR-003, ADR-013):
// snapshot, off switch, cached builds and the paths `/offline` accepts.
// Invented data only.

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { beforeEach, test } from "node:test";
import { createDraft, presetPlan, presetTemplate, templateFromPlan } from "../../src/domain/draft.ts";
import { withSecondsPerSet } from "../../src/domain/finish-estimate.ts";
import { DEFAULT_ROUTINES, ROUTINES, type Routine } from "../../src/domain/routines.ts";
import { dropUnstoredDraft, subscribeUnstoredDraft, writeDraft } from "../../src/lib/draft-storage.ts";
import {
  keepOffline,
  OFFLINE_OFF_KEY,
  parseShellName,
  shellFiles,
  shellsToKeep,
  writeSnapshot,
  type Shell,
} from "../../src/lib/offline.ts";
import { buildSnapshot as build, loggerData } from "../../src/lib/offline-data.ts";
import { offlineView } from "../../src/lib/offline-path.ts";
import { dropSnapshotOf, snapshotKey, type OfflineSnapshot } from "../../src/lib/offline-snapshot.ts";
import { parseSnapshot, readSnapshot } from "../../src/lib/offline-snapshot-read.ts";
import { askAgainHref, isSignedOut, markSignedOut, SIGNED_OUT_KEY } from "../../src/lib/signed-out.ts";
import { lift, sets, workout } from "./helpers.ts";

const USER = "11111111-1111-4111-8111-111111111111";
let count = 0;
/** A new id per use: ended sessions are also remembered in memory, as a tab does. */
const nextSession = () => `0ff11e00-0000-4000-8000-${String(++count).padStart(12, "0")}`;

let reads = 0;
/** A snapshot whose history was read after every earlier one's. */
const buildSnapshot = (user: string, session: string, rows: Parameters<typeof build>[3]) => build(user, session, ++reads, rows);
const stored = () => [...items.keys()].filter((key) => key.startsWith("lift-tracker:offline:v1"));

let items: Map<string, string>;
/** Runs before each storage call. */
let onCall: () => void;
let onSet: (key: string) => void;
/** How many characters storage holds, keys included. */
let quota: number;
const size = () => [...items].reduce((sum, [key, value]) => sum + key.length + value.length, 0);
beforeEach(() => {
  items = new Map();
  onSet = () => {};
  onCall = () => {};
  quota = Infinity;
  const storage = {
    get length() {
      onCall();
      return items.size;
    },
    key: (index: number) => [...items.keys()][index] ?? null,
    getItem: (key: string) => {
      onCall();
      return items.get(key) ?? null;
    },
    setItem: (key: string, value: string) => {
      onCall();
      onSet(key);
      const old = items.get(key);
      if (size() - (old === undefined ? 0 : key.length + old.length) + key.length + value.length > quota) throw new Error("QuotaExceededError");
      items.set(key, value);
    },
    removeItem: (key: string) => {
      onCall();
      items.delete(key);
    },
  };
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
});

const history = [workout("2026-03-02T17:00:00.000Z", [lift("incline_db_press", sets(20, 10, 9))], "A")];

test("a snapshot reads back whole, and a start from it equals the live one", () => {
  const session = nextSession();
  const snapshot = buildSnapshot(USER, session, history);
  assert.equal(writeSnapshot(snapshot), true);
  const read = readSnapshot();
  assert.deepEqual(read, JSON.parse(JSON.stringify(snapshot)));
  assert.equal(read!.suggested, "B");
  assert.deepEqual(read!.summaries, JSON.parse(JSON.stringify(loggerData(history).summaries)));
  assert.equal(read!.summaries.incline_db_press.previous?.sets.length, 2);
  assert.deepEqual(
    templateFromPlan(ROUTINES.A, read!.plans.A, {})?.exercises.map((entry) => entry.sets.map((set) => set.weight)),
    presetTemplate(ROUTINES.A, history).exercises.map((entry) => entry.sets.map((set) => set.weight)),
  );
  assert.deepEqual(read!.plans.A, JSON.parse(JSON.stringify(presetPlan(ROUTINES.A, history))));
  assert.equal(read!.plans.A.recent?.length, 1);
});

test("a copy from before the estimated finish, or with a broken part of it, still opens (#47)", () => {
  const good = JSON.parse(JSON.stringify(buildSnapshot(USER, nextSession(), history)));
  for (const recent of [undefined, null, "x", [null]]) {
    const plans = { ...good.plans, A: { ...good.plans.A, recent } };
    const read = parseSnapshot(JSON.stringify({ ...good, plans }));
    assert.ok(read, JSON.stringify(recent));
    assert.equal("sec_per_set" in withSecondsPerSet(templateFromPlan(ROUTINES.A, read.plans.A)!, read.plans.A.recent), false);
  }
});

test("a broken rest count in the copy never stops Start or changes the estimate (#47)", () => {
  const good = JSON.parse(JSON.stringify(buildSnapshot(USER, nextSession(), history)));
  const [row] = good.plans.A.recent;
  /** Start without signal: the stored text, read back, then what Home does with it. */
  const start = (recent: unknown) => {
    const read = parseSnapshot(JSON.stringify({ ...good, plans: { ...good.plans, A: { ...good.plans.A, recent } } }));
    assert.ok(read);
    return createDraft(
      withSecondsPerSet(templateFromPlan(ROUTINES.A, read.plans.A)!, read.plans.A.recent),
      "11111111-1111-4111-8111-111111111111",
      "2026-03-09T17:00:00.000Z",
    );
  };
  const usual = start([row]);
  assert.ok(usual.sec_per_set);
  for (const count of [-20, { toString: null }, {}, "1", 0.5, null]) {
    const bad = { ...row, rests: { ...row.rests, incline_db_press: count } };
    const alone = start([bad]);
    assert.equal("sec_per_set" in alone, false, JSON.stringify(count));
    assert.deepEqual(alone.exercises, usual.exercises);
    assert.equal(start([bad, row]).sec_per_set, usual.sec_per_set, JSON.stringify(count));
  }
});

test("it holds no notes or workout titles", () => {
  const named = { ...history[0], title: "Secret title", note: "Secret note" };
  assert.doesNotMatch(JSON.stringify(buildSnapshot(USER, nextSession(), [named as (typeof history)[0]])), /Secret/);
});

test("another version, broken text or a missing part is no snapshot", () => {
  const good = JSON.parse(JSON.stringify(buildSnapshot(USER, nextSession(), history)));
  assert.ok(parseSnapshot(JSON.stringify(good)));
  for (const text of [null, "", "{oops", "null", "[]", "1"]) assert.equal(parseSnapshot(text), null, String(text));
  for (const [key, value] of [
    ["version", 1],
    ["version", 3],
    ["readAt", "now"],
    ["userId", ""],
    ["sessionId", undefined],
    ["routines", []],
    ["routines", [{ key: "A", title: "Bad" }]],
    ["routines", [good.routines[0], good.routines[0]]],
    ["revisions", {}],
    ["revisions", { A: -1, B: 0 }],
    ["plans", {}],
    ["plans", { A: good.plans.A, B: {} }],
    ["suggested", "C"],
    ["summaries", []],
    ["customs", null],
  ] as const) {
    assert.equal(parseSnapshot(JSON.stringify({ ...good, [key]: value })), null, `${key}: ${JSON.stringify(value)}`);
  }
});

test("#33: v2 snapshot round-trips N routines with custom exercises and rejects non-rotating suggested", () => {
  const customC: Routine = {
    key: "r_cafebabe",
    title: "Workout C",
    position: 2,
    in_rotation: false,
    slots: [
      {
        slot: "slot-1",
        kind: "main",
        exercise_ids: ["custom:reps:hipthrust"],
        custom_exercises: {
          "custom:reps:hipthrust": {
            id: "custom:reps:hipthrust",
            label: "Hip thrust",
            unit_label: "kg",
            metric_type: "weight_reps",
          },
        },
        sets: 3,
        target: null,
        rest_sec: 120,
      },
    ],
  };
  const routines = [DEFAULT_ROUTINES.A, DEFAULT_ROUTINES.B, customC];
  const revisions = { A: 2, B: 1, r_cafebabe: 3 };
  const snapshot = build(USER, nextSession(), ++reads, history, routines, revisions);
  assert.equal(snapshot.version, 2);
  assert.deepEqual(snapshot.revisions, revisions);
  assert.ok(snapshot.customs.some((c) => c.id === "custom:reps:hipthrust"));
  const parsed = parseSnapshot(JSON.stringify(snapshot));
  assert.deepEqual(parsed, JSON.parse(JSON.stringify(snapshot)));
  // Non-rotating routine cannot be suggested.
  assert.equal(parseSnapshot(JSON.stringify({ ...snapshot, suggested: "r_cafebabe" })), null);
});

test("an older read never replaces a newer one's; a full phone keeps the last", () => {
  const session = nextSession();
  const snapshot = buildSnapshot(USER, session, history);
  assert.equal(writeSnapshot({ ...snapshot, readAt: 2000 }), true);
  assert.equal(writeSnapshot({ ...snapshot, readAt: 1000 }), false);
  assert.equal(readSnapshot()!.readAt, 2000);
  assert.equal(writeSnapshot({ ...snapshot, readAt: 2000 }), true);
  onSet = () => {
    throw new Error("QuotaExceededError");
  };
  assert.equal(writeSnapshot({ ...snapshot, readAt: 3000 }), false);
  assert.equal(readSnapshot()!.readAt, 2000);
});

test("after the off switch nothing is written", () => {
  items.set(OFFLINE_OFF_KEY, "1");
  assert.equal(writeSnapshot(buildSnapshot(USER, nextSession(), history)), false);
  assert.deepEqual(stored(), []);
});

test("a sign-out removes its own session's snapshot only, and a late page can't bring it back", () => {
  const [a, b] = [nextSession(), nextSession()];
  writeSnapshot(buildSnapshot(USER, a, history));
  dropSnapshotOf(b);
  markSignedOut(b);
  assert.equal(readSnapshot()!.sessionId, a);
  markSignedOut(a);
  assert.deepEqual(stored(), []);
  assert.equal(writeSnapshot(buildSnapshot(USER, a, history)), false);
  assert.deepEqual(stored(), []);
  // Listed already, by another tab that couldn't remove it.
  items.set(snapshotKey(a), JSON.stringify(buildSnapshot(USER, a, history)));
  markSignedOut(a);
  assert.deepEqual(stored(), []);
});

test("a sign-out in another tab during the write still wins", () => {
  const a = nextSession();
  onSet = (key) => {
    if (key === snapshotKey(a)) items.set(SIGNED_OUT_KEY, JSON.stringify([a]));
  };
  assert.equal(writeSnapshot(buildSnapshot(USER, a, history)), false);
  assert.deepEqual(stored(), []);
  assert.equal(isSignedOut(a), true);
  assert.equal(askAgainHref(a), `/login?was=${a}`);
});

/** Another window's own copy of the modules, with its own memory, on the same storage. */
async function otherWindow(name: string) {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      const found = next(specifier, context);
      const inWindow = specifier.includes(`window=${name}`) || context.parentURL?.includes(`window=${name}`);
      return inWindow && found.url.startsWith("file:") && !found.url.includes("?") ? { ...found, url: `${found.url}?window=${name}` } : found;
    },
  });
  try {
    const load = (file: string): Promise<unknown> => import(`../../src/lib/${file}.ts?window=${name}`);
    const offline = (await load("offline")) as typeof import("../../src/lib/offline.ts");
    const signedOut = (await load("signed-out")) as typeof import("../../src/lib/signed-out.ts");
    return { write: offline.writeSnapshot, markSignedOut: signedOut.markSignedOut, isSignedOut: signedOut.isSignedOut };
  } finally {
    hooks.deregister();
  }
}

/**
 * Runs `outer` once per storage call it makes, each time with `inner` cut in
 * before that call; with a `gap`, `inner` also runs again that many calls later.
 */
function interleave(setUp: () => { outer: () => void; inner: () => void; check: (at: string) => void }, gap?: number): number {
  for (let at = 0; ; at++) {
    items.clear();
    quota = Infinity;
    const { outer, inner, check } = setUp();
    let calls = 0;
    let ran = false;
    let inside = false;
    onCall = () => {
      if (inside) return;
      const call = calls++;
      if (call !== at && (gap === undefined || call !== at + gap)) return;
      ran = true;
      inside = true;
      inner();
      inside = false;
    };
    outer();
    onCall = () => {};
    if (!ran) return at;
    check(`cut in before storage call ${at}${gap === undefined ? "" : `, and ${gap} later`}`);
  }
}

test("R1-1: cleaning up A never removes the snapshot B stores meanwhile", async () => {
  const [one, two] = [await otherWindow("1a"), await otherWindow("1b")];
  const steps = interleave(() => {
    const [a, b] = [nextSession(), nextSession()];
    one.write(buildSnapshot(USER, a, history));
    const newer = buildSnapshot(USER, b, history);
    return {
      outer: () => one.markSignedOut(a),
      inner: () => assert.equal(two.write(newer), true),
      check: (at) => assert.deepEqual([stored(), two.isSignedOut(a), two.isSignedOut(b)], [[snapshotKey(b)], true, false], at),
    };
  });
  assert.ok(steps >= 3, `${steps} places to cut in`);
});

test("R1-1: a late Home of A leaves nothing behind, wherever it cuts into A's sign-out", async () => {
  const [one, two] = [await otherWindow("2a"), await otherWindow("2b")];
  const steps = interleave(() => {
    const a = nextSession();
    one.write(buildSnapshot(USER, a, history));
    const late = buildSnapshot(USER, a, history);
    return {
      outer: () => one.markSignedOut(a),
      inner: () => void two.write(late),
      check: (at) => assert.deepEqual([stored(), two.isSignedOut(a)], [[], true], at),
    };
  });
  assert.ok(steps >= 3, `${steps} places to cut in`);
  // The other way round: the whole sign-out cuts into the late write.
  interleave(() => {
    const a = nextSession();
    const late = buildSnapshot(USER, a, history);
    return {
      outer: () => void two.write(late),
      inner: () => one.markSignedOut(a),
      check: (at) => assert.deepEqual([stored(), two.isSignedOut(a)], [[], true], at),
    };
  });
});

test("R2-1: on a full phone, a late Home of A can't take the room A's sign-out makes", async () => {
  const [one, two] = [await otherWindow("3a"), await otherWindow("3b")];
  for (const age of ["older", "newer"]) {
    const setUp = () => {
      const a = nextSession();
      const [first, second] = [buildSnapshot(USER, a, history), buildSnapshot(USER, a, history)];
      const [kept, late] = age === "older" ? [second, first] : [first, second];
      one.write(kept);
      quota = size();
      return { a, late };
    };
    const signOut = () => {
      const { a, late } = setUp();
      return {
        outer: () => one.markSignedOut(a),
        inner: () => void two.write(late),
        check: (at: string) => assert.deepEqual([stored(), two.isSignedOut(a)], [[], true], `${age}, ${at}`),
      };
    };
    assert.ok(interleave(signOut) >= 5);
    // Two late Homes.
    for (let gap = 1; gap <= 12; gap++) interleave(signOut, gap);
    // The other way round: the whole sign-out cuts into the late write.
    interleave(() => {
      const { a, late } = setUp();
      return {
        outer: () => void two.write(late),
        inner: () => one.markSignedOut(a),
        check: (at) => assert.deepEqual([stored(), two.isSignedOut(a)], [[], true], `${age}, write, ${at}`),
      };
    });
  }
});

test("R2-1: a phone too full to list A, with another session's snapshot, takes no late Home of A", async () => {
  const [one, two] = [await otherWindow("4a"), await otherWindow("4b")];
  const setUp = () => {
    const [z, a] = [nextSession(), nextSession()];
    one.write(buildSnapshot(USER, z, history));
    quota = size();
    return { z, a, late: buildSnapshot(USER, a, history) };
  };
  interleave(() => {
    const { z, a, late } = setUp();
    return {
      outer: () => one.markSignedOut(a),
      inner: () => void two.write(late),
      check: (at) => assert.deepEqual(stored(), [snapshotKey(z)], at),
    };
  });
  items.clear();
  quota = Infinity;
  const { z, a, late } = setUp();
  one.markSignedOut(a);
  assert.equal(two.write(late), false, "after the sign-out");
  assert.deepEqual(stored(), [snapshotKey(z)]);
});

test("R2-NB-1: a late Home of A that finds A signed out leaves B's snapshot, also from the same moment", async () => {
  const [one, two] = [await otherWindow("5a"), await otherWindow("5b")];
  const setUp = () => {
    const [a, b] = [nextSession(), nextSession()];
    one.write(build(USER, b, 1000, history));
    return { a, b, late: build(USER, a, 1000, history) };
  };
  // Every call up to the check after the write; from there on, A counts as live.
  let checked = 0;
  interleave(() => {
    const { a, b, late } = setUp();
    let written = false;
    return {
      outer: () => {
        written = two.write(late);
      },
      inner: () => one.markSignedOut(a),
      check: (at) => {
        assert.ok(!stored().includes(snapshotKey(a)), at);
        if (written) return;
        checked++;
        assert.deepEqual(stored(), [snapshotKey(b)], at);
      },
    };
  });
  assert.ok(checked >= 5, `${checked} places before the check`);
});

test("a full phone: removing the snapshot makes room to list the session", () => {
  const a = nextSession();
  writeSnapshot(buildSnapshot(USER, a, history));
  onSet = () => {
    if (stored().length > 0) throw new Error("QuotaExceededError");
  };
  markSignedOut(a);
  assert.deepEqual([stored(), JSON.parse(items.get(SIGNED_OUT_KEY)!)], [[], [a]]);
});

test("a newer session's snapshot replaces what an earlier one left", () => {
  const [a, b] = [nextSession(), nextSession()];
  const late = buildSnapshot(USER, a, history);
  writeSnapshot(buildSnapshot(USER, a, history));
  writeSnapshot(buildSnapshot(USER, b, history));
  assert.deepEqual(stored(), [snapshotKey(b)]);
  assert.equal(writeSnapshot(late), false);
  assert.deepEqual(stored(), [snapshotKey(b)]);
});

test("R1-3: a slow read that began before a save never replaces the read that shows it", () => {
  const session = nextSession();
  const [before, after] = [1000, 1001];
  const saved = [...history, workout("2026-03-04T17:00:00.000Z", [lift("incline_db_press", sets(20, 19))], "B")];
  const reps = () => readSnapshot()!.summaries.incline_db_press.previous!.sets[0].reps;
  assert.equal(writeSnapshot(build(USER, session, after, saved)), true);
  assert.equal(writeSnapshot(build(USER, session, before, history)), false, "its answer arrives last");
  assert.deepEqual([reps(), readSnapshot()!.suggested], [19, "A"]);
});

test("R1-2: a failed refresh keeps the lock until its last file has settled, and leaves no copy", async () => {
  const log: string[] = [];
  const open = new Map<string, Map<string, unknown>>();
  let held = false;
  let release = () => {};
  const answered = new Promise<void>((resolve) => {
    release = resolve;
  });
  let fail = true;
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 200 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 1));
    assert.ok(done());
  };
  const page = () => new Response('<script src="/_next/static/a.js"></script><script src="/_next/static/b.js"></script>');
  const fakes = {
    navigator: {
      serviceWorker: { register: async () => {}, ready: Promise.resolve() },
      locks: {
        request: async (_name: string, run: () => unknown) => {
          held = true;
          try {
            return await run();
          } finally {
            held = false;
            log.push("released");
          }
        },
      },
    },
    caches: {
      keys: async () => [...open.keys()],
      match: async (url: string, { cacheName }: { cacheName: string }) => open.get(cacheName)?.get(url),
      delete: async (name: string) => open.delete(name),
      open: async (name: string) => {
        const cache = open.get(name) ?? new Map<string, unknown>();
        open.set(name, cache);
        return {
          put: async (url: string, response: unknown) => {
            log.push(`put ${url} ${held ? "inside" : "OUTSIDE"} the lock`);
            cache.set(url, response);
          },
        };
      },
    },
    // Ignores the abort, as an answer that is already in does.
    fetch: async (url: string) => {
      if (url === "/offline") return page();
      if (!fail) return new Response("ok");
      if (url.endsWith("a.js")) return new Response("gone", { status: 404 });
      log.push("b.js outstanding");
      await answered;
      return new Response("late");
    },
  };
  const before = Object.fromEntries(Object.keys(fakes).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const [name, value] of Object.entries(fakes)) Object.defineProperty(globalThis, name, { value, configurable: true });
  try {
    const session = nextSession();
    const snapshot: OfflineSnapshot = buildSnapshot(USER, session, history);
    let done = false;
    const running = keepOffline(snapshot).then(() => {
      done = true;
    });
    await until(() => log.includes("b.js outstanding"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual([held, done], [true, false], "a.js failed, b.js is still out");
    release();
    await running;
    assert.deepEqual(log, ["released", "b.js outstanding", "put /_next/static/b.js inside the lock", "released"]);
    assert.equal(open.size, 0);
    // The next refresh starts clean and completes.
    fail = false;
    await keepOffline(snapshot);
    assert.equal(open.size, 1);
    assert.deepEqual([...[...open.values()][0].keys()].sort(), ["/_next/static/a.js", "/_next/static/b.js", "/offline"]);
    assert.ok(log.every((line) => !line.includes("OUTSIDE")));
  } finally {
    for (const [name, descriptor] of Object.entries(before)) if (descriptor) Object.defineProperty(globalThis, name, descriptor);
  }
});

test("only the app's own pages are accepted from the address", () => {
  const cases: [string, string, string][] = [
    ["", "home", "/"],
    ["#", "home", "/"],
    ["#/", "home", "/"],
    ["#/?saved=1", "home", "/"],
    ["#/workout", "workout", "/workout"],
    ["#/workout?x=1", "workout", "/workout"],
    ["#/history", "none", "/history"],
    ["#/history?exercise=custom%3Areps%3Ahipthrust", "none", "/history?exercise=custom%3Areps%3Ahipthrust"],
    ["#/history/edit?workout=x", "none", "/history/edit?workout=x"],
    ["#/history/report", "none", "/history/report"],
    ["#/history/report?month=2026-11", "none", "/history/report?month=2026-11"],
    ["#/progress", "none", "/progress"],
    ["#/progress/lift?exercise=incline_db_press", "none", "/progress/lift?exercise=incline_db_press"],
    ["#/routines", "none", "/routines"],
    ["#/settings", "none", "/settings"],
    ["#/weight", "none", "/weight"],
    ["#/login", "none", "/"],
    ["#/nowhere", "none", "/"],
    ["#//evil.example/history", "none", "/"],
    ["#/\\evil.example/history", "none", "/"],
    ["#https://evil.example/history", "none", "/"],
    ["#javascript:alert(1)", "none", "/"],
    ["#//", "none", "/"],
  ];
  for (const [hash, view, path] of cases) assert.deepEqual(offlineView(hash), { view, path }, hash);
});

test("a build is the files its page names, once each, query included", () => {
  const html = `<link href="/_next/static/chunks/a.css?dpl=x1"/><script src="/_next/static/chunks/b.js" nonce="n"></script>
    <script>self.__next_f.push([1,"3:I[1,[\\"/_next/static/chunks/c.js\\",\\"/_next/static/chunks/b.js\\"]]"])</script>`;
  assert.deepEqual(shellFiles(html), [
    "/_next/static/chunks/a.css?dpl=x1",
    "/_next/static/chunks/b.js",
    "/_next/static/chunks/c.js",
  ]);
});

test("two builds are kept, the newest and the newest other one", () => {
  const shell = (build: string, time: number): Shell => ({ name: `lt-shell-${build}-${time}`, build, time });
  const names = (shells: Shell[]) => shellsToKeep(shells).map(({ build, time }) => `${build}${time}`);
  assert.deepEqual(names([]), []);
  assert.deepEqual(names([shell("a", 1)]), ["a1"]);
  assert.deepEqual(names([shell("a", 1), shell("c", 3), shell("b", 2)]), ["c3", "b2"]);
  // A deployment rolled back to build a: the older copy of a goes, not b.
  assert.deepEqual(names([shell("a", 1), shell("b", 2), shell("a", 3)]), ["a3", "b2"]);
  assert.deepEqual(parseShellName("lt-shell-0af1-17"), shell("0af1", 17));
  for (const name of ["lt-shell-0af1", "other-0af1-17", "lt-shell--17"]) assert.equal(parseShellName(name), null, name);
});

test("a draft that is only in memory tells its listeners, both ways", () => {
  let calls = 0;
  const stop = subscribeUnstoredDraft(() => calls++);
  const draft = createDraft(presetTemplate(ROUTINES.A, []), USER, "2026-03-02T17:00:00.000Z");
  assert.equal(writeDraft("offline-user", draft, null), "stored");
  assert.equal(calls, 0);
  onSet = () => {
    throw new Error("QuotaExceededError");
  };
  assert.equal(writeDraft("offline-user", { ...draft, rev: 1 }, 0), "memory");
  assert.equal(calls, 1);
  dropUnstoredDraft();
  assert.equal(calls, 2);
  stop();
});
