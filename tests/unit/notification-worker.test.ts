// The notification half of public/sw.js (#31, ADR-002): the real worker code,
// on a clock the test moves. Invented data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Client, NEW_COPY, OLD_COPY, variant, World } from "./worker-world.ts";

interface Phone {
  /** `ends`: a rest until then. */
  draft: { id: string; ends?: number } | null;
  on: boolean;
  over: string[];
}

/** A world with one workout under way. */
function phone(source?: string) {
  const world = new World(source);
  const state: Phone = { draft: { id: "one" }, on: true, over: [] };
  const text = () => {
    const { draft } = state;
    if (!state.on || !draft) return null;
    return draft.ends === undefined ? `Started ${draft.id}` : world.now < draft.ends ? `Rest until ${draft.ends}` : "Rest over";
  };
  /** A page of this version, or of an older one: `kind: null`. */
  function page(session: string | null, kind: "app" | "tab" | null = "app") {
    const client = new Client(world);
    const heard: string[] = [];
    const say = {
      client,
      /** How long it takes over an answer. */
      thinks: 0,
      heard,
      asked: 0,
      changed: (edit = true) => world.message(client, { type: "changed", edit }),
      ended: (...sessionIds: string[]) => world.message(client, { type: "ended", sessionIds }),
      identify: () => client.lock(`lift-tracker:${kind}:${client.id}`),
      answer: (banner: { sessionId: string } | null): unknown => {
        const who = session && !state.over.includes(session) ? session : banner?.sessionId;
        if (!who) return { none: true };
        if (state.over.includes(who)) return { over: who };
        const body = text();
        return { userId: "u", sessionId: who, wanted: body && { title: "Upper", body } };
      },
    };
    client.receive = (data, port) => {
      heard.push(data.type);
      if (data.type !== "read") return;
      say.asked++;
      const answer = say.answer(data.banner as { sessionId: string } | null);
      world.at(say.thinks, () => port?.postMessage(answer));
    };
    if (kind) say.identify();
    return say;
  }
  const body = () => world.shade?.body ?? null;
  return { world, state, page, body };
}

test("it shows the text, once, silently kept by its tag, and closes it", async () => {
  const { world, state, page, body } = phone();
  const a = page("A");
  a.changed();
  await world.pass();
  assert.deepEqual(world.shade, { title: "Upper", body: "Started one", data: { userId: "u", sessionId: "A" } });
  a.changed();
  await world.pass();
  assert.equal(world.shows.length, 1, "the same text isn't shown again");
  state.draft = { id: "one", ends: world.now + 60_000 };
  a.changed();
  await world.pass();
  assert.equal(body(), `Rest until ${state.draft.ends}`);
  state.draft = null;
  a.changed();
  await world.pass();
  assert.equal(body(), null);
});

test("one that was swiped away stays away until the text is changed", async () => {
  const { world, state, page, body } = phone();
  const a = page("A");
  a.changed();
  await world.pass();
  world.shade = null;
  a.changed(false);
  await world.pass();
  assert.equal(body(), null);
  state.draft = { id: "one", ends: world.now + 1000 };
  a.changed(true);
  await world.pass();
  assert.match(body()!, /^Rest until/);
});

test("R8-1: swiped away, it also stays away once the browser has stopped the worker", async () => {
  const { world, state, page, body } = phone();
  const a = page("A");
  a.changed();
  await world.pass();
  for (let i = 0; i < 3; i++) {
    world.shade = null;
    world.kill();
    a.changed(false);
    await world.pass(60_000);
    assert.equal(body(), null);
  }
  state.draft = { id: "two" };
  a.changed();
  await world.pass();
  assert.equal(body(), "Started two", "a changed text brings it back");
});

test("R8-1: a text changed while the one before it is shown is still owed after a stop", async () => {
  const { world, state, page, body } = phone();
  const a = page("A");
  world.heldShows = [];
  a.changed();
  await world.pass();
  a.thinks = 50;
  state.draft = { id: "two" };
  a.changed();
  await world.pass();
  world.heldShows[0]();
  world.heldShows = null;
  await world.pass(20);
  assert.equal(body(), "Started one");
  world.shade = null;
  world.kill();
  a.changed(false);
  await world.pass(100);
  assert.equal(body(), "Started two");
});

test("the same text for another session is shown again, under that session", async () => {
  const { world, page } = phone();
  page("A").changed();
  await world.pass();
  page("B").changed(false);
  await world.pass();
  assert.equal(world.shade?.data?.sessionId, "B");
});

test("a notification without a session, or of one that ended, is closed first", async () => {
  const { world, page, body } = phone();
  const a = page(null);
  world.shade = { title: "Upper", body: "from elsewhere", data: undefined };
  a.changed(false);
  await world.pass();
  assert.equal(body(), null);
});

// R1-1: whatever happens while a show is under way, the state after it counts.
for (const gone of ["asleep", "closed"] as const) {
  for (const [what, act, expected] of [
    ["a discard", (state: Phone) => void (state.draft = null), null],
    ["a newer deadline", (state: Phone) => void (state.draft = { id: "one", ends: 4e12 }), "Rest until 4000000000000"],
    ["the switch turned off", (state: Phone) => void (state.on = false), null],
    ["a sign-out", (state: Phone) => void state.over.push("A"), null],
  ] as const) {
    test(`an old deadline is still being shown, its page ${gone}, and then ${what} elsewhere`, async () => {
      const { world, state, page, body } = phone();
      const [a, b] = [page("A"), page("A", "tab")];
      state.draft = { id: "one", ends: world.now + 60_000 };
      world.heldShows = [];
      a.changed();
      await world.pass();
      assert.equal(world.heldShows.length, 1);
      if (gone === "closed") a.client.close();
      else a.client.asleep = true;
      act(state);
      if (what === "a sign-out") b.ended("A");
      b.changed();
      await world.pass(500);
      const [land] = world.heldShows;
      world.heldShows = null;
      land();
      await world.pass(5000);
      assert.equal(body(), expected);
    });
  }
}

// P3: no clock decides, only whether something changed since the question.
for (const [order, after] of [
  ["before A's older answer arrives", 20],
  ["after it was used", 80],
] as const) {
  for (const [what, act, expected] of [
    ["Discard", (state: Phone) => void (state.draft = null), null],
    ["+15 s", (state: Phone) => void (state.draft!.ends! += 15_000), 75_000],
    ["−15 s", (state: Phone) => void (state.draft!.ends! -= 15_000), 45_000],
  ] as const) {
    test(`${what} in B, ${order}`, async () => {
      const { world, state, page, body } = phone();
      const [a, b] = [page("A"), page("A", "tab")];
      const start = world.now;
      state.draft = { id: "one", ends: start + 60_000 };
      a.thinks = 50;
      a.changed();
      world.at(after, () => {
        act(state);
        b.changed();
      });
      await world.pass(1000);
      assert.equal(body(), expected === null ? null : `Rest until ${start + expected}`);
      if (after === 20) assert.ok(!world.shows.includes(`Rest until ${start + 60_000}`), "the older answer was never shown");
    });
  }
}

test("a second change before the answer is used asks again", async () => {
  const { world, page } = phone();
  const a = page("A");
  a.thinks = 50;
  a.changed();
  world.at(20, () => a.changed(false));
  await world.pass(500);
  assert.equal(a.asked, 2);
  assert.deepEqual(world.shows, ["Started one"], "and keeps the first one's edit");
});

test("a sender that sleeps is passed over for the one before it, and its late answer is not used", async () => {
  const { world, state, page, body } = phone();
  const [a, b] = [page("A"), page("A", "tab")];
  a.changed();
  b.changed();
  b.client.asleep = true;
  await world.pass(1900);
  assert.equal(body(), null);
  await world.pass(200);
  assert.equal(body(), "Started one");
  b.answer = () => ({ userId: "u", sessionId: "A", wanted: { title: "Upper", body: "late" } });
  b.client.wake();
  await world.pass(3000);
  assert.equal(body(), "Started one");
  state.draft = null;
  a.changed();
  await world.pass();
  assert.equal(body(), null);
});

test("a page that can't name a user doesn't use up another's edit", async () => {
  const { world, page, body } = phone();
  page("A").changed(true);
  page(null).changed(false);
  await world.pass();
  assert.equal(body(), "Started one");
});

test("a page that names nobody keeps the edit for the page after it, such as the logger after Start", async () => {
  const { world, page, body } = phone();
  page(null).changed(true);
  await world.pass();
  assert.equal(body(), null);
  page("A").changed(false);
  await world.pass();
  assert.equal(body(), "Started one");
});

test("a worker that stops with a question open begins again at the next change", async () => {
  const { world, page, body } = phone();
  const a = page("A");
  a.thinks = 50;
  a.changed();
  await world.pass(20);
  world.kill();
  await world.pass(500);
  assert.equal(body(), null);
  a.changed();
  await world.pass(500);
  assert.equal(body(), "Started one");
});

// P6
test("an ended session is final, whichever of its messages comes first", async () => {
  for (const order of ["change first", "end first"]) {
    const { world, page, body } = phone();
    const a = page("A");
    a.thinks = 50; // The phone's list refused it, so the page itself still answers.
    if (order === "end first") a.ended("A");
    a.changed();
    await world.pass(20);
    if (order === "change first") a.ended("A");
    await world.pass(5000);
    assert.equal(body(), null, order);
    a.changed();
    await world.pass(5000);
    assert.equal(body(), null, order);
  }
});

test("ending one session closes only its own notification", async () => {
  const { world, page, body } = phone();
  const b = page("B");
  b.changed();
  await world.pass();
  b.ended("A");
  await world.pass();
  assert.equal(body(), "Started one");
  b.ended("B");
  await world.pass();
  assert.equal(body(), null);
});

test("a page without a session of its own says that the notification's is over", async () => {
  const { world, state, page, body } = phone();
  const a = page("A");
  a.changed();
  await world.pass();
  a.client.close();
  state.over.push("A");
  page(null).changed(false);
  await world.pass();
  assert.equal(body(), null);
});

// P4
for (const lock of ["held", "pending"] as const) {
  test(`a workout only in a window's memory, its lock ${lock}: none, and back once it is released`, async () => {
    const { world, page, body } = phone();
    const [a, b] = [page("A"), page("A", "tab")];
    a.changed();
    await world.pass();
    a.client.lock("lift-tracker:unstored", lock);
    b.changed(false);
    await world.pass();
    assert.equal(body(), null, "B's older stored copy isn't shown");
    a.client.unlock("lift-tracker:unstored");
    b.changed(false);
    await world.pass();
    assert.equal(body(), "Started one", "though nobody edited: the worker closed it itself");
  });

  test(`the same when only a page of an ended session answers, its lock ${lock}`, async () => {
    const { world, page, body } = phone();
    const a = page("A");
    a.changed();
    await world.pass();
    a.client.lock("lift-tracker:unstored", lock);
    a.client.asleep = true;
    const late = page(null);
    late.answer = () => ({ over: "B" });
    late.changed(false);
    await world.pass(5000);
    assert.equal(body(), null);
  });
}

// P15
test("nothing is shown beside a window that doesn't say what it is", async () => {
  const { world, page, body } = phone();
  const a = page("A");
  a.changed();
  await world.pass();
  const old = page("A", null);
  a.changed(false);
  await world.pass(2900);
  assert.equal(body(), "Started one", "it may still be starting");
  await world.pass(300);
  assert.equal(body(), null);
  old.client.close();
  a.changed(false);
  await world.pass();
  assert.equal(body(), "Started one");
});

test("a window that says what it is within 3 seconds is waited for", async () => {
  const { world, page, body } = phone();
  const a = page("A");
  const late = page("A", null);
  a.changed();
  world.at(2000, () => late.client.lock(`lift-tracker:tab:${late.client.id}`));
  await world.pass(1900);
  assert.equal(body(), null);
  await world.pass(300);
  assert.equal(body(), "Started one");
});

test("the offline copy that would be served decides, and none is fine", async () => {
  for (const [copies, shown] of [
    [{}, true],
    [{ "lt-shell-a-100": { "/offline": NEW_COPY } }, true],
    [{ "lt-shell-a-100": { "/offline": OLD_COPY } }, false],
    [{ "lt-shell-a-100": { "/offline": OLD_COPY }, "lt-shell-b-200": { "/offline": NEW_COPY } }, true],
    [{ "lt-shell-a-100": { "/offline": NEW_COPY }, "lt-shell-b-200": { "/offline": OLD_COPY } }, false],
    [{ "lt-shell-a-100": { "/offline": OLD_COPY }, "lt-shell-b-200": { "/file": "unfinished" } }, false],
  ] as const) {
    const { world, page, body } = phone();
    world.copies = new Map(Object.entries(copies));
    page("A").changed();
    await world.pass(5000);
    assert.equal(body(), shown ? "Started one" : null, JSON.stringify(copies));
  }
});

/** The notification shows, the app is closed, and an old copy is what `/offline` gives. */
async function oldCopyScene(source?: string) {
  const scene = phone(source);
  const a = scene.page("A");
  a.changed();
  await scene.world.pass();
  a.client.close();
  scene.world.copies.set("lt-shell-a-100", { "/offline": OLD_COPY });
  /** The app opens without signal. */
  const open = async () => {
    const page = scene.world.request("/offline", { mode: "navigate" });
    await scene.world.pass();
    assert.ok(await page, "the page is handed out");
    return scene.page("A", null);
  };
  /** Signal is back: the copy is refreshed and the old page gone. */
  const refresh = (old: { client: Client }) => {
    old.client.close();
    scene.world.copies.set("lt-shell-b-200", { "/offline": NEW_COPY });
  };
  return { ...scene, open, refresh };
}

test("an old offline copy that is served closes the notification at once", async () => {
  const { world, body, open } = await oldCopyScene();
  await open();
  await world.pass();
  assert.equal(body(), null);
  await world.pass(60_000);
  assert.equal(body(), null);
  assert.equal(world.timers, 0);
});

test("a new copy that is served changes nothing", async () => {
  const { world, body, open } = await oldCopyScene();
  world.copies.set("lt-shell-b-200", { "/offline": NEW_COPY });
  await open();
  await world.pass();
  assert.equal(body(), "Started one");
  assert.equal(world.timers, 0);
});

test("a show still under way when an old copy is served closes right after it", async () => {
  const { world, state, page, body, open, refresh } = await oldCopyScene();
  refresh({ client: new Client(world) });
  world.heldShows = [];
  const b = page("A");
  state.draft = { id: "two" };
  b.changed();
  await world.pass();
  assert.equal(world.heldShows.length, 1);
  b.client.close();
  world.copies.set("lt-shell-c-300", { "/offline": OLD_COPY });
  await open();
  world.heldShows[0]();
  world.heldShows = null;
  assert.equal(body(), "Started two");
  await world.pass();
  assert.equal(body(), null);
});

test("R6-1: whoever called during the hold is asked once it ends, and only then", async () => {
  const { world, state, page, body, open, refresh } = await oldCopyScene();
  const old = await open();
  await world.pass(1000);
  refresh(old);
  const b = page("A");
  b.changed(false);
  await world.pass(8900);
  assert.deepEqual([b.asked, body()], [0, null], "nobody is asked during it");
  state.draft = { id: "changed quietly" };
  await world.pass(200);
  assert.deepEqual([b.asked, body()], [1, "Started changed quietly"], "the state at its end, without an edit");
  assert.equal(world.timers, 0);
});

test("R6-1: with nobody waiting, or the workout gone, the end of the hold shows nothing", async () => {
  for (const what of ["nobody", "discarded", "ended", "gone"]) {
    const { world, state, page, body, open, refresh } = await oldCopyScene();
    const old = await open();
    refresh(old);
    if (what !== "nobody") {
      const b = page("A");
      b.changed();
      await world.pass(100);
      if (what === "discarded") state.draft = null;
      if (what === "ended") b.ended("A");
      if (what === "gone") b.client.close();
    }
    await world.pass(30_000);
    assert.equal(body(), null, what);
  }
});

test("R6-1: an old window or an old copy that is still there keeps it away after the hold", async () => {
  for (const what of ["window", "copy"]) {
    const { world, page, body, open } = await oldCopyScene();
    const old = await open();
    if (what === "window") world.copies.set("lt-shell-b-200", { "/offline": NEW_COPY });
    else old.client.close();
    page("A").changed();
    await world.pass(30_000);
    assert.equal(body(), null, what);
  }
});

test("R7-N1: a second old copy makes the one hold longer, with one timer and one question at its end", async () => {
  const { world, page, body, open, refresh } = await oldCopyScene();
  const first = await open();
  await world.pass(4000);
  first.client.close();
  const second = await open();
  await world.pass();
  assert.equal(world.timers, 1, "the first deadline is gone");
  refresh(second);
  const b = page("A");
  b.changed(false);
  await world.pass(6500);
  assert.deepEqual([b.asked, body()], [0, null], "past the first deadline");
  await world.pass(3400);
  assert.deepEqual([b.asked, body()], [0, null], "just before the last one");
  await world.pass(200);
  assert.deepEqual([b.asked, body()], [1, "Started one"]);
  assert.equal(world.timers, 0);
});

/** Without the note that outlives the worker. */
const FORGETS = variant("if (await caches.has(OWED)) edit = true;", "");

/**
 * The worker is stopped during the hold, and the app then only says that it is
 * visible: `before` it was open all along, `startup` it opened during the hold,
 * `first` the workout was started then, with nothing in the shade before.
 */
async function stoppedHold(who: "before" | "startup" | "first", source?: string) {
  const scene = phone(source);
  const { world, page, body } = scene;
  let app = page("A");
  if (who !== "first") app.changed();
  await world.pass();
  if (who !== "before") app.client.close();
  world.copies.set("lt-shell-a-100", { "/offline": OLD_COPY });
  void world.request("/offline", { mode: "navigate" });
  const old = page("A", null);
  await world.pass(1000);
  assert.equal(body(), null, "closed by the hold");
  old.client.close();
  world.copies.set("lt-shell-b-200", { "/offline": NEW_COPY });
  if (who !== "before") {
    app = page("A");
    app.changed(true);
    await world.pass(1000);
    assert.equal(app.asked, 0, "nobody is asked during it");
  }
  world.kill();
  await world.pass(20_000);
  assert.deepEqual([body(), world.timers], [null, 0], "past the deadline, the timer gone with the worker");
  app.changed(false);
  await world.pass(100);
  return { ...scene, app };
}

for (const who of ["before", "startup", "first"] as const) {
  test(`R8-1: a worker stopped during the hold, the app ${who}: the next change brings it back, once`, async () => {
    const { world, app, body } = await stoppedHold(who);
    assert.equal(body(), "Started one", "without an edit");
    assert.equal(world.notes.size, 0, "nothing is owed any more");
    for (const stopped of [false, true]) {
      world.shade = null;
      if (stopped) world.kill();
      app.changed(false);
      await world.pass(60_000);
      assert.equal(body(), null, `then swiped away, ${stopped ? "and the worker stopped" : "in the same worker"}`);
    }
    assert.equal((await stoppedHold(who, FORGETS)).body(), null, "without the note it stays empty");
  });
}

test("R8-1: whatever the worker closed itself comes back after a stop: an old window, a workout in memory", async () => {
  for (const what of ["window", "left", "memory"]) {
    const { world, page, body } = phone();
    const a = page("A");
    a.changed();
    await world.pass();
    const other = page("A", what === "memory" ? "tab" : null);
    if (what === "memory") other.client.lock("lift-tracker:unstored");
    if (what === "left") world.request("/notification-left", { method: "POST" });
    else a.changed(false);
    await world.pass(5000);
    assert.equal(body(), null, what);
    world.kill();
    world.clients = [a.client];
    world.locks = world.locks.filter((lock) => lock.client === a.client);
    a.changed(false);
    await world.pass(100);
    assert.equal(body(), "Started one", what);
  }
});

test("R8-1: one swiped away during the last look for old windows isn't brought back", async () => {
  const { world, page, body } = phone();
  const a = page("A");
  a.changed();
  await world.pass();
  const old = page("A", null);
  world.request("/notification-left", { method: "POST" });
  await world.pass(2000);
  world.shade = null;
  await world.pass(5000);
  old.client.close();
  a.changed(false);
  await world.pass(100);
  assert.equal(body(), null);
});

test("R8-1: a phone that refuses the note: closed all the same, and back in the same worker", async () => {
  const { world, page, body, open, refresh } = await oldCopyScene();
  world.refuses = (what) => ["open", "has", "delete"].includes(what);
  const old = await open();
  assert.equal(body(), null);
  refresh(old);
  page("A").changed(false);
  await world.pass(11_000);
  assert.equal(body(), "Started one");
});

/**
 * The owner swipes at `swipe` ms, somewhere in the worker's own close, whose
 * note takes 500 ms. Then nothing stands in the way any more, and the app only
 * says that it is visible. Was it the owner who closed it, and is it back?
 */
async function swipeDuringClose(how: "left" | "look" | "tap" | "memory" | "hold", swipe: number, source?: string) {
  const { world, page, body } = phone(source);
  const a = page("A", "tab");
  a.changed();
  await world.pass();
  world.delay = (kind) => (kind === "note" ? 500 : kind === "browser" ? 7 : 0);
  let other: { client: Client } | null = null;
  if (how === "memory") a.client.lock("lift-tracker:unstored");
  else other = page("A", null);
  if (how === "left") world.request("/notification-left", { method: "POST" });
  if (how === "look" || how === "memory") a.changed(false);
  if (how === "tap") void world.tap();
  if (how === "hold") {
    world.copies.set("lt-shell-a-100", { "/offline": OLD_COPY });
    void world.request("/offline", { mode: "navigate" });
  }
  await world.pass(swipe);
  const swiped = world.shade !== null;
  world.shade = null;
  await world.pass(20_000 - swipe);
  assert.equal(body(), null);
  other?.client.close();
  a.client.unlock("lift-tracker:unstored");
  world.copies.clear();
  world.delay = () => 0;
  a.changed(false);
  await world.pass(100);
  return { swiped, back: body() !== null };
}

test("R9-1: whoever closed it first decides, at every moment of the worker's own close", async () => {
  const noteFirst = variant("  banner.close();\n  await owe();\n", "  await owe();\n  banner.close();\n");
  for (const how of ["left", "look", "tap", "memory", "hold"] as const) {
    const seen = new Set<boolean>();
    let missed = 0;
    for (let swipe = 0; swipe <= 5000; swipe += how === "memory" || how === "hold" ? 5 : 50) {
      if ((how === "memory" || how === "hold") && swipe > 700) break;
      const { swiped, back } = await swipeDuringClose(how, swipe);
      assert.equal(back, !swiped, `${how}, ${swiped ? "swiped" : "looked at"} after ${swipe} ms`);
      seen.add(swiped);
      const before = await swipeDuringClose(how, swipe, noteFirst);
      if (before.swiped && before.back) missed++;
    }
    assert.equal(seen.size, 2, `${how}: both before and after the close`);
    assert.ok(missed > 0, `${how}: with the note first, a swipe during it comes back`);
  }
});

test("R9-1: a note the phone doesn't remove is no reason to show again, and goes at the next chance", async () => {
  const readsAgain = variant("  if (recalled) return;\n", "");
  for (const source of [undefined, readsAgain]) {
    const { world, state, page, body } = phone(source);
    const a = page("A");
    a.changed();
    await world.pass();
    world.refuses = (what) => what === "delete";
    state.draft = { id: "two" };
    a.changed();
    await world.pass();
    assert.deepEqual([body(), world.notes.size], ["Started two", 1], "shown, and the note is still there");
    world.refuses = () => false;
    world.shade = null;
    a.changed(false);
    await world.pass(1000);
    assert.equal(body(), source ? "Started two" : null, source ? "read again, it comes back" : "it stays away");
    if (source) continue;
    assert.equal(world.notes.size, 0, "removed now");
    world.kill();
    a.changed(false);
    await world.pass(1000);
    assert.equal(body(), null, "also for the next worker");
    state.draft = { id: "three" };
    a.changed();
    await world.pass();
    assert.equal(body(), "Started three", "a changed text brings it back");
  }
});

test("R9-1: a note that can't be read is asked for again at the next change", async () => {
  const { world, page, body } = phone();
  const a = page("A");
  world.notes.add("lift-tracker:notification:owed");
  world.refuses = (what) => what === "has";
  a.changed(false);
  await world.pass(100);
  assert.deepEqual([body(), world.notes.size], [null, 1], "not known, and not thrown away");
  world.refuses = () => false;
  a.changed(false);
  await world.pass(100);
  assert.equal(body(), "Started one");
});

test("R9-1: once a text shows, a note that could neither be read nor removed is old", async () => {
  const { world, page, body } = phone();
  const a = page("A");
  world.notes.add("lift-tracker:notification:owed");
  world.refuses = (what) => what === "has" || what === "delete";
  a.changed();
  await world.pass();
  assert.deepEqual([body(), world.notes.size], ["Started one", 1]);
  world.refuses = () => false;
  world.shade = null;
  a.changed(false);
  await world.pass(1000);
  assert.deepEqual([body(), world.notes.size], [null, 0]);
});

test("without the step at the end of the hold it stays empty, so the check sees that fault", async () => {
  const { world, page, body, open, refresh } = await oldCopyScene(variant("  await ended;\n  await run();\n", "  await ended;\n"));
  refresh(await open());
  page("A").changed(false);
  await world.pass(60_000);
  assert.equal(body(), null);
});

/** A page of this version is left, with an old one kept for Back, and `next` in its place. */
async function leaveScene(next: string, { kept, asleep }: { kept: boolean; asleep: boolean }, source?: string) {
  const { world, page, body } = phone(source);
  const a = page("A", "tab");
  const old = page("A", null);
  old.client.stored = true;
  a.changed();
  await world.pass();
  if (asleep) world.kill();
  a.client.close();
  world.left(a.client, { kept });
  if (next === "old") old.client.stored = false;
  if (next === "new") page("A", "tab");
  if (next === "slow") {
    const late = page("A", null);
    world.at(2000, () => late.client.lock(`lift-tracker:tab:${late.client.id}`));
  }
  await world.pass(5000);
  return body();
}

test("a page that is left: closed when an old one came back, untouched when a new one follows", async () => {
  for (const kept of [true, false]) {
    for (const asleep of [true, false]) {
      for (const next of ["old", "new", "slow", "none"]) {
        const what = `${next}, ${kept ? "kept" : "discarded"}, worker ${asleep ? "asleep" : "awake"}`;
        assert.equal(await leaveScene(next, { kept, asleep }), next === "old" ? null : "Started one", what);
      }
    }
  }
});

test("the beacon alone, or the message alone, misses an old page that came back", async () => {
  const noMessage = variant('  } else if (type === "left") {\n    event.waitUntil(pageLeft());\n', "");
  assert.equal(await leaveScene("old", { kept: false, asleep: true }, noMessage), "Started one");
  const noBeacon = variant("    if (NOTIFICATION) event.waitUntil(pageLeft());\n", "");
  assert.equal(await leaveScene("old", { kept: true, asleep: false }, noBeacon), "Started one");
});

test("a page that is left while a show is under way: looked at after it", async () => {
  const { world, page, body } = phone();
  const a = page("A", "tab");
  const old = page("A", null);
  old.client.stored = true;
  world.heldShows = [];
  a.changed();
  await world.pass();
  a.client.close();
  old.client.stored = false;
  world.request("/notification-left", { method: "POST" });
  await world.pass(2000);
  world.heldShows[0]();
  await world.pass(5000);
  assert.equal(body(), null);
});

test("R4-N1: a killed worker's show that lands late is corrected at the next change", async () => {
  const { world, state, page, body } = phone();
  const a = page("A");
  world.heldShows = [];
  a.changed();
  await world.pass();
  world.kill();
  state.draft = null;
  a.changed();
  await world.pass();
  world.heldShows[0]();
  await world.pass();
  assert.equal(body(), "Started one", "the accepted limit");
  a.changed(false);
  await world.pass();
  assert.equal(body(), null);
});

test("a show the phone refuses is tried once for each change, and stays owed, also after a stop", async () => {
  for (const stopped of [false, true]) {
    const { world, page, body } = phone();
    const a = page("A");
    world.refuses = (what) => what === "show";
    for (let i = 1; i <= 3; i++) {
      a.changed(i === 1);
      await world.pass(60_000);
      assert.deepEqual([a.asked, world.tried.length, body(), world.timers], [i, i, null, 0]);
    }
    world.refuses = () => false;
    if (stopped) world.kill();
    a.changed(false);
    await world.pass();
    assert.equal(body(), "Started one");
  }
});

/** A second text is being shown, which the phone will refuse; `meanwhile` happens before it does. */
async function refusedShow(meanwhile: (scene: ReturnType<typeof phone> & { a: ReturnType<ReturnType<typeof phone>["page"]> }) => Promise<void> | void, source?: string) {
  const scene = phone(source);
  const { world, state, page } = scene;
  const a = page("A", "tab");
  a.changed();
  await world.pass();
  world.heldShows = [];
  state.draft = { id: "two" };
  a.changed();
  await world.pass();
  assert.equal(world.heldShows.length, 1);
  await meanwhile({ ...scene, a });
  await world.pass();
  const [land] = world.heldShows;
  world.heldShows = null;
  land(false);
  await world.pass(30_000);
  return { ...scene, a };
}

test("R9-2: what came in during a show the phone refuses is still done: a tap, a discard, a newer text, a page left", async () => {
  const cases: [string, Parameters<typeof refusedShow>[0], string | null][] = [
    [
      "a refused tap and a discard",
      async ({ world, state, page, a }) => {
        page("A", null);
        void world.tap();
        await world.pass(4000);
        state.draft = null;
        a.changed();
      },
      null,
    ],
    [
      "a refused tap",
      async ({ world, page }) => {
        page("A", null);
        void world.tap();
        await world.pass(4000);
      },
      null,
    ],
    [
      "a discard",
      ({ state, a }) => {
        state.draft = null;
        a.changed();
      },
      null,
    ],
    [
      "a newer text",
      ({ state, a }) => {
        state.draft = { id: "three" };
        a.changed();
      },
      "Started three",
    ],
    [
      "a page that is left for an old one",
      async ({ world, page }) => {
        page("A", null);
        world.request("/notification-left", { method: "POST" });
        await world.pass(2000);
      },
      null,
    ],
  ];
  // As it was: the refusal ends the whole round, and all that was waiting is dropped.
  const drops = variant(
    "        edit ||= edited;\n        await withdraw(await shown());\n        continue;\n",
    "        waiting = [];\n        look = false;\n        refused = false;\n        continue;\n",
  );
  for (const [what, meanwhile, expected] of cases) {
    const { world, body } = await refusedShow(meanwhile);
    assert.deepEqual([body(), world.actions, world.timers], [expected, [], 0], what);
    assert.equal(world.tried.filter((text) => text === "Started two").length, 1, `${what}: the refused text isn't tried again by itself`);
    const dropped = await refusedShow(meanwhile, drops);
    assert.equal(dropped.body(), "Started one", `${what}: dropped, the first text stays`);
  }
});

test("R9-2: after a refused show the older text is gone too, and the next change brings the new one", async () => {
  const { world, a, body } = await refusedShow(() => {});
  assert.deepEqual([body(), world.timers], [null, 0], "out of date");
  a.changed(false);
  await world.pass();
  assert.equal(body(), "Started two");
});

test("R9-2: a refused tap that is still owed comes back once that window is gone", async () => {
  let old: { client: Client } | null = null;
  const { world, a, body } = await refusedShow(async ({ world, page }) => {
    old = page("A", null);
    void world.tap();
    await world.pass(4000);
  });
  assert.equal(body(), null);
  old!.client.close();
  world.kill();
  a.changed(false);
  await world.pass(100);
  assert.equal(body(), "Started two");
});

test("R9-2: a list the phone refuses once is asked for again; refused every time, all of it waits for the next event", async () => {
  for (const times of [1, Infinity]) {
    const { world, state, page, body } = phone();
    const a = page("A", "tab");
    a.changed();
    await world.pass();
    const old = page("A", null);
    void world.tap();
    await world.pass(2900);
    let left = times;
    world.refuses = (what) => what === "list" && left-- > 0;
    await world.pass(60_000);
    assert.deepEqual([body(), world.actions, world.timers], [times === 1 ? null : "Started one", [], 0]);
    if (times === 1) continue;
    state.draft = null;
    a.changed();
    await world.pass(60_000);
    assert.equal(world.timers, 0, "it doesn't try forever");
    world.refuses = () => false;
    page(null).changed(false);
    await world.pass(60_000);
    assert.equal(body(), null, "the tap and the discard weren't forgotten");
    old.client.close();
  }
});

// P9
test("the tap: at most one window, and nothing over one that didn't say what it is", async () => {
  const cases: [string, (scene: ReturnType<typeof phone>) => void, (ids: Record<string, string>) => string[], boolean?][] = [];
  const ids: Record<string, string> = {};
  const add = (scene: ReturnType<typeof phone>, name: string, kind: "app" | "tab" | null) => {
    const made = scene.page("A", kind);
    ids[name] = made.client.id;
    return made;
  };
  cases.push(["the app", (s) => void add(s, "app", "app"), () => [`focus ${ids.app}`]]);
  cases.push(["the app behind a tab used last", (s) => [add(s, "app", "app"), add(s, "tab", "tab")], () => [`focus ${ids.app}`]]);
  cases.push(["the app beside an old window", (s) => [add(s, "app", "app"), add(s, "old", null)], () => [`focus ${ids.app}`]]);
  cases.push(["two app windows: the one used last", (s) => [add(s, "first", "app"), add(s, "app", "app")], () => [`focus ${ids.app}`]]);
  cases.push(["only a tab", (s) => void add(s, "tab", "tab"), () => ["open /workout"]]);
  cases.push(["no window", () => {}, () => ["open /workout"]]);
  cases.push(["an unknown window", (s) => void add(s, "old", null), () => [], true]);
  cases.push(["an unknown window beside a tab", (s) => [add(s, "tab", "tab"), add(s, "old", null)], () => [], true]);
  cases.push([
    "one that turns out to be the app",
    (s) => {
      const late = add(s, "app", null);
      s.world.at(2000, () => late.client.lock(`lift-tracker:app:${late.client.id}`));
    },
    () => [`focus ${ids.app}`],
  ]);
  cases.push([
    "one that turns out to be a tab",
    (s) => {
      const late = add(s, "tab", null);
      s.world.at(2000, () => late.client.lock(`lift-tracker:tab:${late.client.id}`));
    },
    () => ["open /workout"],
  ]);
  cases.push(["a worker that was stopped", (s) => [add(s, "app", "app"), s.world.kill()], () => [`focus ${ids.app}`]]);
  cases.push(["locks that can't be read", (s) => [add(s, "app", "app"), (s.world.locksReadable = false)], () => [], true]);
  cases.push(["a focus that is refused", (s) => [add(s, "app", "app"), (s.world.focusWorks = false)], () => [`focus ${ids.app}`]]);
  for (const [name, open, expected, closed = false] of cases) {
    const scene = phone();
    scene.world.shade = { title: "Upper", body: "Started one", data: { userId: "u", sessionId: "A" } };
    open(scene);
    void scene.world.tap();
    await scene.world.pass(4000);
    assert.deepEqual(scene.world.actions, expected(ids), name);
    assert.equal(scene.body(), closed ? null : "Started one", name);
  }
});

/** A second text is still being shown when a window opens that says nothing, and then the first one is tapped. */
async function tapDuringShow(source?: string) {
  const scene = phone(source);
  const { world, state, page } = scene;
  const a = page("A", "tab");
  a.changed();
  await world.pass();
  world.heldShows = [];
  state.draft = { id: "two" };
  a.changed();
  await world.pass();
  assert.equal(world.heldShows.length, 1);
  const old = page("A", null);
  void world.tap();
  await world.pass(4000);
  assert.deepEqual(world.actions, [], "after its 3 seconds");
  world.heldShows[0]();
  world.heldShows = null;
  await world.pass(30_000);
  return { ...scene, a, old };
}

test("R8-2: a tap refused while a show is under way closes that one too, and touches no window", async () => {
  const { world, a, old, body } = await tapDuringShow();
  assert.deepEqual([body(), world.actions, world.shows, world.timers], [null, [], ["Started one", "Started two"], 0]);
  a.changed(false);
  await world.pass(30_000);
  assert.equal(body(), null, "nor beside that window later");
  old.client.close();
  world.kill();
  a.changed(false);
  await world.pass(100);
  assert.equal(body(), "Started two", "back once it is gone: a tap is no swipe");
  void world.tap();
  await world.pass(100);
  assert.deepEqual(world.actions, ["open /workout"]);

  const direct = await tapDuringShow(variant("    refused = true;\n    await run();\n", "    banner.close();\n"));
  assert.equal(direct.body(), "Started two", "closed outside the queue, it came back beside that window");
});

test("R8-2: a tap refused while a page is being asked closes the notification and forgets nobody", async () => {
  const { world, state, page, body } = phone();
  const a = page("A", "tab");
  a.changed();
  await world.pass();
  const old = page("A", null);
  void world.tap();
  await world.pass(2500);
  state.draft = { id: "two" };
  a.thinks = 1000;
  a.changed();
  await world.pass(600);
  old.client.close();
  assert.deepEqual([body(), world.actions], ["Started one", []], "the question is open");
  await world.pass(5000);
  assert.deepEqual([body(), world.actions], ["Started two", []], "and is asked again after the close");
});

test("the tap tells the app which session it is about, before the focus", async () => {
  const { world, page } = phone();
  const a = page("A");
  const got: unknown[] = [];
  a.changed();
  await world.pass();
  a.client.receive = (data) => got.push(data);
  a.client.asleep = true;
  void world.tap();
  await world.pass(100);
  assert.deepEqual([got, world.actions.length], [[], 1], "a sleeping app is brought forward without its answer");
  a.client.wake();
  assert.deepEqual(got, [{ type: "open-workout", sessionId: "A" }]);
});

// P13
const NO_NOTIFICATION = variant("const NOTIFICATION = true;", "const NOTIFICATION = false;");
const NO_COPY = variant("const OFFLINE_COPY = true;", "const OFFLINE_COPY = false;");

test("rollback of the notification: closed on activate and on every message, never shown", async () => {
  const { world, page, body } = phone();
  const a = page("A");
  a.changed();
  await world.pass();
  world.notes.add("lift-tracker:notification:owed");
  world.update(NO_NOTIFICATION);
  await world.pass();
  assert.deepEqual([body(), world.notes.size], [null, 0], "on activate");
  for (const type of ["changed", "ended", "hello", "anything"]) {
    world.shade = { title: "Upper", body: "late", data: { userId: "u", sessionId: "A" } };
    world.message(a.client, { type, edit: true, sessionIds: [] });
    await world.pass(5000);
    assert.equal(body(), null, type);
  }
  assert.equal(world.shows.length, 1);
});

test("rollback of the notification: a leftover tap closes it, and still follows the rule for windows", async () => {
  // A page of the rollback holds no lock; one from before it still does (R8-N2).
  for (const [kinds, expected] of [
    [[], "open /workout"],
    [[null], undefined],
    [["app"], "focus"],
    [["app", null], "focus"],
    [["tab"], "open /workout"],
    [["tab", null], undefined],
  ] as const) {
    const { world, page, body } = phone(NO_NOTIFICATION);
    for (const kind of kinds) page("A", kind);
    world.shade = { title: "Upper", body: "late", data: { userId: "u", sessionId: "A" } };
    void world.tap();
    await world.pass(4000);
    assert.deepEqual([body(), world.shows], [null, []]);
    assert.deepEqual(world.actions.map((action) => action.replace(/ client-.*/, "")), expected ? [expected] : [], kinds.join());
  }
});

test("R7-N2: both rollbacks still answer the page that is left themselves", async () => {
  for (const source of [undefined, NO_NOTIFICATION, NO_COPY]) {
    const { world } = phone(source);
    const response = (await world.request("/notification-left", { method: "POST" })) as { status: number };
    assert.equal(response.status, 204);
    assert.equal(world.request("/notification-left"), undefined, "a GET is the browser's");
    assert.equal(world.request("/notification-left", { method: "POST", origin: "https://other.test" }), undefined);
    assert.equal(world.request("/workout", { method: "POST" }), undefined);
    await world.pass(5000);
    assert.deepEqual([world.requested, world.timers], [[], 0]);
  }
});

test("rollback of the offline copy: no request but that one, and the notification goes on", async () => {
  const { world, page, body } = phone(NO_COPY);
  world.copies.set("lt-shell-a-100", { "/offline": OLD_COPY, "/_next/static/a.js": "a" });
  assert.equal(world.request("/", { mode: "navigate" }), undefined);
  assert.equal(world.request("/offline", { mode: "navigate" }), undefined);
  assert.equal(world.request("/_next/static/a.js"), undefined);
  page("A").changed();
  await world.pass(5000);
  assert.equal(body(), "Started one", "a copy that can't be served stands in nobody's way");
});

// The half that was there before (#38).
test("page loads and build files: the network, the copy without signal, and nothing else", async () => {
  const world = new World();
  const files = { "/offline": NEW_COPY, "/_next/static/a.js": "from the copy" };
  world.copies.set("lt-shell-a-100", files);
  world.copies.set("lt-shell-b-200", { "/_next/static/a.js": "unfinished" });
  const online = { ok: true };
  world.network = async () => online;
  const load = async (path: string, mode = "navigate") => {
    const response = world.request(path, { mode });
    await world.pass(10_000);
    return response;
  };
  assert.equal(await load("/history?history=all"), online);
  assert.equal(((await load("/_next/static/a.js", "no-cors")) as { from: string }).from, "lt-shell-a-100");
  assert.equal(await load("/_next/static/new.js", "no-cors"), online);
  assert.equal(await load("/login"), undefined);
  assert.equal(await load("/icons/loaded-bar-192.png", "no-cors"), undefined);
  assert.equal(((await load("/offline")) as { from: string }).from, "lt-shell-a-100");

  world.network = () => Promise.reject(new TypeError("no signal"));
  assert.deepEqual(await load("/history?history=all"), { redirect: "/offline#/history?history=all" });
  world.network = (_url, signal) => new Promise((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason)));
  assert.deepEqual(await load("/workout"), { redirect: "/offline#/workout" }, "no headers for 5 seconds");
  world.copies.clear();
  world.network = () => Promise.reject(new TypeError("no signal"));
  await assert.rejects(load("/workout"), /no signal/);
});
