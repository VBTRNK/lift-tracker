// What the notification says, and the pages' side of it (#31, ADR-013): two
// windows with their own module memory on one phone, talking to the real
// worker (worker-world.ts). Invented data only.

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { beforeEach, test, type TestContext } from "node:test";
import { applyDraftAction, buildSubmission, createDraft, nextRevision, presetTemplate, type LocalDraft } from "../../src/domain/draft.ts";
import { ROUTINES } from "../../src/domain/routines.ts";
import { notificationFor } from "../../src/domain/workout-notification.ts";
import { draftKey } from "../../src/lib/draft-storage.ts";
import { SIGNED_OUT_KEY } from "../../src/lib/signed-out.ts";
import { NOTIFICATION_KEY } from "../../src/lib/workout-notification.ts";
import { Client, World } from "./worker-world.ts";

const ZONE = "Europe/Amsterdam";
const START = "2026-12-29T17:05:20.000Z";
const at = (time: string) => Date.parse(`2026-12-29T${time}Z`);

function draft(ends?: number): LocalDraft {
  const made = createDraft(presetTemplate(ROUTINES.A, []), "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", START);
  return ends === undefined ? made : { ...made, timer: { ends_at: ends, duration_sec: 90 } };
}

// ---------- P1: the text ----------

test("every state of the workout", () => {
  const now = at("17:42:00.000");
  const say = (d: LocalDraft | null, t = now) => notificationFor(d, t, ZONE)?.body ?? null;
  assert.deepEqual(notificationFor(draft(), now, ZONE), { title: ROUTINES.A.title, body: "Started 18:05" });
  assert.equal(say(draft(at("17:42:30.000"))), "Rest until 18:42:30");
  assert.equal(say(draft(at("17:41:59.999"))), "Rest over");
  assert.equal(say(null), null);
  const submit = { type: "submit", workout: { id: draft().id } as NonNullable<LocalDraft["submission"]> } as const;
  const frozen = applyDraftAction(draft(at("17:42:30.000")), submit, { now, newKey: () => "k" });
  assert.ok(frozen.submission);
  assert.equal(say(frozen), null, "a frozen finish");
  assert.equal(say(applyDraftAction(frozen, { type: "unlock" }, { now, newKey: () => "k" })), "Started 18:05", "refused by the server");
  assert.equal(say({ ...draft(), started_at: "yesterday" }), null, "a start that can't be read");
  assert.equal(notificationFor({ ...draft(), title: "  " }, now, ZONE)?.title, "Workout");
});

test("a rest that ends now is over, and its end is rounded up to a second, past the minute and midnight", () => {
  const end = at("17:42:30.000");
  assert.equal(notificationFor(draft(end), end, ZONE)?.body, "Rest over");
  assert.equal(notificationFor(draft(end), end - 1, ZONE)?.body, "Rest until 18:42:30");
  assert.equal(notificationFor(draft(end + 1), end, ZONE)?.body, "Rest until 18:42:31");
  assert.equal(notificationFor(draft(at("17:42:59.001")), end, ZONE)?.body, "Rest until 18:43:00");
  assert.equal(notificationFor(draft(at("22:59:59.400")), end, ZONE)?.body, "Rest until 00:00:00");
});

test("times are the phone's own", () => {
  assert.equal(notificationFor(draft(), 0, "America/New_York")?.body, "Started 12:05");
  assert.equal(notificationFor(draft(), 0, "Asia/Kolkata")?.body, "Started 22:35");
});

// ---------- two windows ----------

const USER = "11111111-1111-4111-8111-111111111111";
const KEY = draftKey(USER);
let sessions = 0;
let session: string;
let items: Map<string, string>;
/** The phone is full: it refuses these keys. */
let refuse: (key: string) => boolean;

beforeEach(() => {
  session = `5e551000-0000-4000-8000-${String(++sessions).padStart(12, "0")}`;
  items = new Map([[NOTIFICATION_KEY, "1"]]);
  refuse = () => false;
  const storage = {
    get length() {
      return items.size;
    },
    key: (index: number) => [...items.keys()][index] ?? null,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (refuse(key)) throw new Error("QuotaExceededError");
      items.set(key, value);
    },
    removeItem: (key: string) => void items.delete(key),
  };
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
  Object.defineProperty(globalThis, "Notification", {
    value: { permission: "granted", requestPermission: async () => Notification.permission },
    configurable: true,
    writable: true,
  });
});

let windows = 0;
type Storage = typeof import("../../src/lib/draft-storage.ts");
type SignedOut = typeof import("../../src/lib/signed-out.ts");
type Page = typeof import("../../src/lib/workout-notification.ts");

function phone(t: TestContext) {
  const world = new World();
  world.now = at("17:42:00.000");
  t.mock.method(Date, "now", () => world.now);
  t.mock.method(globalThis, "setTimeout", (f: () => void, ms = 0) => world.at(ms, f));
  t.mock.method(globalThis, "clearTimeout", (n: number) => world.cancel(n));
  const all: { target: EventTarget; client: Client }[] = [];

  /** Opens a window: its own modules, on the same storage. `owner: false` is a page without the workout, such as History. */
  async function open({ owner = true, app = false, controlled = true, who = session } = {}) {
    const name = `n${++windows}`;
    const hooks = registerHooks({
      resolve(specifier, context, next) {
        const found = next(specifier, context);
        const mine = specifier.includes(`window=${name}`) || context.parentURL?.includes(`window=${name}`);
        return mine && found.url.startsWith("file:") && !found.url.includes("?") ? { ...found, url: `${found.url}?window=${name}` } : found;
      },
    });
    const load = (file: string): Promise<unknown> => import(`../../src/lib/${file}.ts?window=${name}`);
    const storage = (await load("draft-storage")) as Storage;
    const signedOut = (await load("signed-out")) as SignedOut;
    const page = (await load("workout-notification")) as Page;
    hooks.deregister();

    const client = new Client(world);
    const sent: { type: string; [key: string]: unknown }[] = [];
    const beacons: string[] = [];
    const lag = { grant: 0 };
    const worker = {
      postMessage: (data: { type: string }, [port]: Parameters<World["message"]>[2][] = []) => {
        sent.push(data);
        world.message(client, data, port);
      },
    };
    const container = Object.assign(new EventTarget(), {
      controller: controlled ? worker : null,
      ready: Promise.resolve({ active: worker }),
      startMessages: () => {},
    });
    client.receive = (data, port) => container.dispatchEvent(Object.assign(new Event("message"), { data, ports: [port] }));
    const locks = {
      request: (lockName: string, { signal }: { signal: AbortSignal }, run: () => Promise<void>) =>
        new Promise<void>((resolve, reject) => {
          const lock = client.lock(lockName, "pending");
          const drop = () => {
            world.locks = world.locks.filter((other) => other !== lock);
          };
          signal.addEventListener("abort", () => {
            drop();
            reject(signal.reason);
          });
          world.at(lag.grant, () => {
            if (signal.aborted) return;
            lock.state = "held";
            void run().then(() => {
              drop();
              resolve();
            });
          });
        }),
    };
    const display = Object.assign(new EventTarget(), { matches: app });
    const document = Object.assign(new EventTarget(), { visibilityState: "visible" });
    const win = Object.assign(new EventTarget(), {
      document,
      navigator: {
        serviceWorker: container,
        locks,
        sendBeacon: (path: string) => {
          beacons.push(path);
          world.request(path, { method: "POST" });
          return true;
        },
      },
      matchMedia: () => display,
      MessageChannel: class {
        constructor() {
          return world.channel();
        }
      },
    });
    all.push({ target: win, client });
    // `subscribeSignedOut` listens to the page it is called in.
    Object.defineProperty(globalThis, "window", { value: win, configurable: true });
    Object.defineProperty(globalThis, "document", { value: document, configurable: true });
    const stop = page.startWorkoutNotification(win as unknown as Window & typeof globalThis);
    const unname = owner ? page.nameOwner({ userId: USER, sessionId: who }) : () => {};
    const others = (key: string) => {
      for (const other of all) {
        if (other.target !== win && other.client.open) other.client.run(() => other.target.dispatchEvent(Object.assign(new Event("storage"), { key })));
      }
    };
    return {
      client, sent, beacons, container, worker, display, win, document, lag, page, storage, signedOut, stop, unname,
      changes: () => sent.filter(({ type }) => type === "changed").length,
      /** Writes over what is stored, as the logger does, and other windows hear it. */
      write: (next: LocalDraft, over: number | null) => {
        const result = storage.writeDraft(USER, next, over);
        if (result === "stored") others(KEY);
        return result;
      },
      clear: (d: LocalDraft) => {
        storage.clearDraft(USER, d.id, d.rev);
        others(KEY);
      },
      others,
      close: () => {
        client.close();
        stop();
      },
    };
  }
  return { world, open, body: () => world.shade?.body ?? null };
}

/** One change of the logger's. */
function change(d: LocalDraft, action: Parameters<typeof applyDraftAction>[1]): LocalDraft {
  return nextRevision(d, applyDraftAction(d, action, { now: Date.now(), newKey: () => "new" }));
}
/** In the zone the tests run in, like the phone's own. */
const until = (ms: number) => notificationFor(draft(ms), ms - 1)!.body;
const STARTED = notificationFor(draft(), 0)!.body;

test("a rest, its adjustments, Skip and Discard, from the logger's own writes", async (t) => {
  const { world, open, body } = phone(t);
  const a = await open();
  await world.pass();
  assert.equal(body(), null, "no workout");
  const one = draft(world.now + 90_000);
  a.write(one, null);
  await world.pass();
  assert.equal(body(), until(world.now + 90_000));
  const more = change(one, { type: "timer_adjust", delta_sec: 15 });
  a.write(more, one.rev);
  await world.pass();
  assert.equal(body(), until(more.timer!.ends_at));
  const less = change(more, { type: "timer_adjust", delta_sec: -15 });
  a.write(less, more.rev);
  await world.pass();
  assert.equal(body(), until(world.now + 90_000));
  const skipped = change(less, { type: "timer_skip" });
  a.write(skipped, less.rev);
  await world.pass();
  assert.equal(body(), STARTED);
  a.clear(skipped);
  await world.pass();
  assert.equal(body(), null);
});

test("a change that leaves the text alone says nothing", async (t) => {
  const { world, open } = phone(t);
  const a = await open();
  a.write(draft(), null);
  await world.pass();
  const before = a.changes();
  const next = { ...draft(), rev: 1, note: "Slept well." };
  assert.equal(a.write(next, 0), "stored");
  await world.pass();
  assert.equal(a.changes(), before);
});

test("the end of the rest is said by one timer, also in a page without the workout", async (t) => {
  const { world, open, body } = phone(t);
  const a = await open();
  a.write(draft(world.now + 60_000), null);
  await world.pass();
  a.unname(); // On to History, in the same document.
  await world.pass(59_999);
  assert.equal(body(), until(world.now + 1));
  await world.pass(1);
  assert.equal(body(), "Rest over");
  assert.equal(world.timers, 0);

  const b = await open({ owner: false });
  b.write({ ...draft(world.now + 5000), rev: 1 }, 0);
  await world.pass(100);
  a.close();
  await world.pass(6000);
  assert.equal(body(), "Rest over", "History, opened by itself, armed one when it was asked");
});

test("a rest that ended while the app was gone is corrected by the first page, whichever it is", async (t) => {
  const { world, open, body } = phone(t);
  const a = await open();
  a.write(draft(world.now + 1000), null);
  await world.pass();
  a.close();
  await world.pass(60_000);
  assert.match(body()!, /^Rest until/, "nobody was there to say so");
  await open({ owner: false });
  await world.pass();
  assert.equal(body(), "Rest over");
});

// P4
for (const [what, next] of [
  ["+15 s", (d: LocalDraft) => change(d, { type: "timer_adjust", delta_sec: 15 })],
  ["Finish", (d: LocalDraft) => change(d, { type: "submit", workout: { id: d.id } as NonNullable<LocalDraft["submission"]> })],
] as const) {
  for (const grant of [0, 200]) {
    test(`the phone refuses ${what}, its lock granted after ${grant} ms: another window can't bring the older copy back`, async (t) => {
      const { world, open, body } = phone(t);
      const a = await open();
      a.lag.grant = grant;
      const one = draft(world.now + 90_000);
      a.write(one, null);
      await world.pass(500);
      const shown = body();
      assert.match(shown!, /^Rest until/);
      const two = next(one);
      refuse = (key) => key === KEY;
      assert.equal(a.write(two, one.rev), "memory");
      await world.pass(100);
      const b = await open();
      await world.pass(500);
      assert.equal(body(), null, "B reads the older copy, but it isn't shown");

      // Dropped: what the phone has is the workout again.
      a.storage.dropUnstoredDraft();
      await world.pass(500);
      assert.equal(body(), shown);

      assert.equal(a.write(two, one.rev), "memory");
      await world.pass(500);
      assert.equal(body(), null);
      // Retry: stored after all.
      refuse = () => false;
      assert.equal(a.storage.storeUnstoredDraft(), true);
      b.win.dispatchEvent(Object.assign(new Event("storage"), { key: KEY }));
      await world.pass(500);
      assert.equal(body(), what === "Finish" ? null : until(two.timer!.ends_at));
      assert.ok(!world.locks.some((lock) => lock.name === "lift-tracker:unstored"));
    });
  }
}

test("a worker that fails never touches the write", async (t) => {
  const { world, open } = phone(t);
  const a = await open();
  await world.pass();
  a.worker.postMessage = () => {
    throw new Error("gone");
  };
  assert.equal(a.write(draft(world.now + 1000), null), "stored");
  refuse = () => true;
  assert.equal(a.write({ ...draft(), rev: 1 }, 0), "memory");
  refuse = () => false;
  assert.equal(a.storage.storeUnstoredDraft(), true);
  assert.equal(a.storage.clearDraft(USER, draft().id, 1), true);
});

// P8
test("nothing is said before the page holds its lock, and then what was owed", async (t) => {
  const { world, open, body } = phone(t);
  const a = await open();
  a.lag.grant = 1000;
  a.write(draft(), null);
  await world.pass(900);
  assert.deepEqual(a.sent.map(({ type }) => type), ["hello"]);
  await world.pass(200);
  assert.deepEqual(a.sent.slice(1), [{ type: "changed", edit: true }]);
  assert.equal(body(), STARTED);
  assert.deepEqual(world.locks.map(({ name }) => name), [`lift-tracker:tab:${a.client.id}`]);
});

test("the lock says app or tab, and follows the window", async (t) => {
  const { world, open } = phone(t);
  const a = await open({ app: true });
  await world.pass();
  assert.deepEqual(world.locks.map(({ name }) => name), [`lift-tracker:app:${a.client.id}`]);
  a.display.matches = false;
  a.display.dispatchEvent(new Event("change"));
  await world.pass();
  assert.deepEqual(world.locks.map(({ name }) => name), [`lift-tracker:tab:${a.client.id}`]);
});

test("R7-N2: under a worker from before this feature nothing is said and no beacon sent, until the new one takes over", async (t) => {
  const { world, open, body } = phone(t);
  const old = { postMessage: () => {} };
  const a = await open({ controlled: false });
  // The dance has started with the new one; the page is in fact controlled by the old one.
  Object.assign(a.container, { controller: old });
  a.container.dispatchEvent(new Event("controllerchange"));
  a.write(draft(), null);
  await world.pass(5000);
  assert.equal(body(), null);
  a.win.dispatchEvent(new Event("pagehide"));
  assert.deepEqual(a.beacons, []);
  Object.assign(a.container, { controller: a.worker });
  a.container.dispatchEvent(new Event("controllerchange"));
  await world.pass();
  assert.equal(body(), STARTED);
  a.win.dispatchEvent(new Event("pagehide"));
  assert.deepEqual(a.beacons, ["/notification-left"]);
  assert.deepEqual(a.sent.at(-1), { type: "left" });
  // Uncontrolled again, as after a forced reload: it would go to the server.
  Object.assign(a.container, { controller: null });
  a.win.dispatchEvent(new Event("pagehide"));
  assert.equal(a.beacons.length, 1);
});

// P5, P6
test("a session named for the first time brings one that was swiped away back, once", async (t) => {
  const { world, open, body } = phone(t);
  const a = await open();
  a.write(draft(), null);
  await world.pass();
  world.shade = null;
  a.unname();
  a.page.nameOwner({ userId: USER, sessionId: session });
  a.document.dispatchEvent(new Event("visibilitychange"));
  await world.pass();
  assert.equal(body(), null);
  a.close();
  await open();
  await world.pass();
  assert.equal(body(), STARTED);
});

for (const full of [false, true]) {
  test(`signing out closes it, also ${full ? "when the phone refuses the list" : "from another window"}`, async (t) => {
    const { world, open, body } = phone(t);
    const a = await open();
    const b = await open();
    a.write(draft(), null);
    await world.pass();
    assert.equal(body(), STARTED);
    if (full) refuse = (key) => key === SIGNED_OUT_KEY;
    a.signedOut.markSignedOut(session);
    if (!full) a.others(SIGNED_OUT_KEY);
    await world.pass();
    assert.equal(body(), null);
    b.document.dispatchEvent(new Event("visibilitychange"));
    await world.pass(5000);
    assert.equal(body(), null, "the other window can't bring it back");
    assert.ok(items.has(KEY), "the workout stays");
    const next = `5e551000-0000-4000-8000-${String(++sessions).padStart(12, "0")}`;
    refuse = () => false;
    await open({ who: next });
    await world.pass(5000);
    assert.deepEqual([body(), world.shade?.data?.sessionId], [STARTED, next], "back after signing in again");
  });
}

test("a page that marks a session of another page, as /login does, says so too", async (t) => {
  const { world, open, body } = phone(t);
  const a = await open();
  a.write(draft(), null);
  await world.pass();
  a.close();
  const login = await open({ owner: false });
  login.signedOut.markSignedOut(session);
  await world.pass();
  assert.equal(body(), null);
});

// P10
test("a tap is carried out once, by a page of the same session, within 30 seconds", async (t) => {
  const { world, open } = phone(t);
  const a = await open({ owner: false });
  await world.pass();
  const tap = (id: string) => a.client.receive({ type: "open-workout", sessionId: id });
  const moves: string[] = [];
  const page = (name: string, id = session) => a.page.onWorkoutReturn(id, () => moves.push(name));

  const leave = page("History");
  tap(session);
  leave();
  page("next")();
  assert.deepEqual(moves, ["History"], "once");

  tap(session); // On a loading screen: no page can carry it out yet.
  await world.pass(5000);
  page("after loading")();
  assert.deepEqual(moves, ["History", "after loading"]);

  tap(session);
  await world.pass(30_000);
  page("too late")();
  tap(session);
  page("another session", session.replace("5e551", "5e552"))();
  page("and it is gone")();
  tap(session);
  a.signedOut.markSignedOut(session);
  page("signed out")();
  assert.equal(moves.length, 2);
});

// P11
test("the switch: off until Android and the phone both said yes", async (t) => {
  const { world, open, body } = phone(t);
  items.delete(NOTIFICATION_KEY);
  Object.assign(Notification, { permission: "default" });
  const a = await open();
  a.write(draft(), null);
  await world.pass();
  assert.equal(body(), null);

  let updates = 0;
  const registration = { update: async () => void updates++ };
  const navigator = { serviceWorker: { register: async () => registration }, locks: {} };
  Object.defineProperty(globalThis, "navigator", { value: navigator, configurable: true });
  let heard = 0;
  a.page.subscribeSwitch(() => heard++);
  const answers = async (permission: NotificationPermission) => {
    Notification.requestPermission = async () => {
      Object.assign(Notification, { permission });
      return permission;
    };
    await a.page.turnOn();
    await world.pass();
    return [a.page.switchState(), body()];
  };
  assert.deepEqual(await answers("default"), ["off", null], "dismissed");
  assert.deepEqual(await answers("denied"), ["blocked", null]);
  assert.equal(updates, 0);
  refuse = (key) => key === NOTIFICATION_KEY;
  assert.deepEqual(await answers("granted"), ["off", null], "not stored");
  refuse = () => false;
  assert.deepEqual(await answers("granted"), ["on", STARTED]);
  assert.deepEqual([heard, updates], [4, 2]);
  a.page.turnOff();
  await world.pass();
  assert.deepEqual([a.page.switchState(), body()], ["off", null]);
});

test("a finish that is refused by its own checks writes nothing, so it stays", () => {
  assert.equal(buildSubmission(draft(), Date.parse(START) + 60_000).ok, false);
});
