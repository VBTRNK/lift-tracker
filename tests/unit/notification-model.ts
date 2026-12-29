// The notification's rules in random order (#31): up to six windows that log,
// sleep, go back, sign out, close or are swiped away, a phone that refuses to
// store, an offline copy that is old or turns old again, and a worker the
// browser stops; with `faults` also shows, notes and lists that it refuses. The worker is the real public/sw.js; the pages follow
// src/lib/workout-notification.ts. Then the owner opens the app while all of
// that is still under way, and what the phone shows must be true. Last, that
// is swiped away, and it must stay away.

import { Client, NEW_COPY, OLD_COPY, World } from "./worker-world.ts";

const SOON_MS = 20_000;
const LATER_MS = 90_000;

interface Store {
  v: number;
  draft: { id: string; ends: number | null } | null;
  over: string[];
  on: boolean;
}

export interface Outcome {
  /** What was untrue 20 seconds after the app was opened, or after 90. Null: nothing. */
  wrong: string | null;
  /** Nothing shown, although a page that can name the workout spoke since the last stop or refusal (ADR-002). */
  dropped: boolean;
  /** Nothing shown yet, because no such page spoke since then. */
  waits: boolean;
  shown: boolean;
  /** Swiped away, it came back without a change, in a worker that was stopped (odd seeds) or not. */
  returned: boolean;
  /** The worker's note was still there when it was swiped away: the worker was stopped right after the show. */
  noted: boolean;
}

export async function play(seed: number, source?: string, { beacon = true, kills = true, sleeps = true, faults = false } = {}): Promise<Outcome> {
  let s = seed;
  const random = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const R = (k: number) => Math.floor(random() * k);
  const world = new World(source);
  world.delay = (kind) => R({ message: 60, browser: 5, note: 5, show: 400 }[kind]);
  // With numbers of its own, so that an order is the same with and without them.
  let f = seed;
  /** Until when the worker may have lost a question: it was stopped, or something was refused. */
  let lostAt = -1;
  world.refuses = () => {
    f = Math.imul(f ^ (f >>> 15), 0x2c1b3c6d) + 0x9e3779b9;
    const refused = faults && (f >>> 8) % 6 === 0;
    if (refused) lostAt = world.now + 400;
    return refused;
  };
  let copyTime = 100;
  const copy = (state: "old" | "new") => {
    world.copies.clear();
    world.copies.set(`lt-shell-a-${++copyTime}`, { "/offline": state === "old" ? OLD_COPY : NEW_COPY });
  };
  const copyIs = (): "old" | "new" | "none" => {
    const [files] = world.copies.values();
    return files ? (files["/offline"] === OLD_COPY ? "old" : "new") : "none";
  };

  let ids = 0;
  let session = "S0";
  let killed = false;
  const refused = seed % 5 === 0;
  const ended = new Set<string>();
  const store: Store = { v: 0, draft: null, over: [], on: true };
  const pages: Page[] = [];
  const textOf = (d: Store["draft"]) => (!d ? null : d.ends === null ? `started ${d.id}` : world.now < d.ends ? `until ${d.ends}` : `over ${d.ends}`);
  const open = () => pages.filter((page) => page.client.open);

  class Page {
    client = new Client(world);
    known = false;
    prev: Page | null = null;
    unstored: Store["draft"] = null;
    seen = structuredClone(store);
    /** When the worker last heard `changed` from this page. */
    spokeAt = -1;
    private mem = new Set<string>();
    private lastIn = 0;
    private lastOut = 0;
    private timer: number | null = null;
    readonly session: string | null;
    readonly old: boolean;

    constructor(session: string | null, { old = false, home = false } = {}) {
      this.session = session;
      this.old = old;
      pages.push(this);
      if (old) return;
      this.client.receive = (data, port) => {
        if (data.type === "read") port?.postMessage(this.answer(data.banner as { sessionId: string } | null));
      };
      this.later(R(900), () => {
        this.known = true;
        this.client.lock(`lift-tracker:tab:${this.client.id}`);
        this.changed(session !== null);
      });
      if (home) {
        this.later(R(1500), () => {
          if (copyIs() !== "none") copy("new");
          this.changed(false);
        });
      }
    }
    private later(ms: number, f: () => void) {
      world.at(ms, () => this.client.run(f));
    }
    isOver(id: string) {
      return this.mem.has(id) || this.seen.over.includes(id);
    }
    get live() {
      return this.session !== null && !this.isOver(this.session);
    }
    answer(banner: { sessionId: string } | null): unknown {
      const who = this.live ? this.session : banner?.sessionId;
      if (!who) return { none: true };
      if (this.isOver(who)) return { over: who };
      this.watch();
      const body = this.unstored || !this.seen.on ? null : textOf(this.seen.draft);
      return { userId: "u", sessionId: who, wanted: body === null ? null : { title: "Upper", body } };
    }
    private watch() {
      const ends = this.seen.draft?.ends ?? 0;
      if (ends <= world.now || this.timer === ends) return;
      this.timer = ends;
      world.at(ends - world.now, () => {
        if (this.client.open && !this.client.asleep && this.timer === ends) this.changed(true);
      });
    }
    send(data: Record<string, unknown>) {
      this.lastOut = Math.max(this.lastOut, world.now + R(80));
      world.at(this.lastOut - world.now, () => {
        if (data.type === "changed") this.spokeAt = world.now;
        void world.dispatch("message", { data, source: { id: this.client.id }, ports: [] });
      });
    }
    changed(edit: boolean) {
      if (this.old || !this.known) return;
      if (this.session !== null && this.isOver(this.session)) this.send({ type: "ended", sessionIds: [this.session] });
      this.watch();
      this.send({ type: "changed", edit });
    }
    write(f: (store: Store) => void) {
      f(store);
      store.v++;
      this.seen = structuredClone(store);
      const sent = structuredClone(store);
      for (const other of open()) {
        if (other === this) continue;
        other.lastIn = Math.max(other.lastIn, world.now + R(150));
        world.at(other.lastIn - world.now, () => {
          if (sent.v > other.seen.v) other.seen = structuredClone(sent);
          other.client.run(() => other.changed(false));
        });
      }
    }
    signOut() {
      this.mem.add(this.session!);
      ended.add(this.session!);
      if (!refused) this.write((x) => void x.over.push(this.session!));
      this.send({ type: "ended", sessionIds: [this.session] });
    }
    keep(draft: Store["draft"]) {
      this.client.unlock("lift-tracker:unstored");
      this.unstored = draft;
      if (!draft) return;
      const lock = this.client.lock("lift-tracker:unstored", "pending");
      this.later(R(200), () => {
        lock.state = "held";
        if (this.unstored === draft) this.changed(true);
      });
    }
    close(swiped = false) {
      if (!swiped && !this.old && this.known && beacon) world.left(this.client, { kept: R(4) === 0 });
      this.client.close();
    }
    /** To a new page in the same window. Chrome can keep an old page for Back; one with a lock it can't. */
    leave(next: Page) {
      if (this.old && !this.unstored) {
        this.client.stored = true;
        next.prev = this;
      } else this.close();
    }
    back() {
      const { prev } = this;
      this.close();
      world.at(R(100), () => {
        prev!.client.stored = false;
        prev!.client.wake();
        prev!.seen = structuredClone(store);
      });
    }
    wake() {
      if (!this.client.asleep) return;
      this.client.wake();
      this.changed(false);
    }
  }

  /** The app opened by its icon: without signal the copy on the phone, else a live page. */
  const openPage = (): Page => {
    if (R(3) === 0 && copyIs() !== "none") {
      world.at(R(20), () => void world.request("/offline", { mode: "navigate" }));
      return new Page(session, { old: copyIs() === "old" });
    }
    return R(3) ? new Page(session, { home: true }) : new Page(null);
  };

  const step = () => {
    const awake = open().filter((page) => !page.client.asleep && !(page.session !== null && page.isOver(page.session)));
    const page = awake[R(awake.length)];
    if (!page) {
      if (open().length < 6) openPage();
      return;
    }
    const k = R(19);
    const fresh = page.seen.v === store.v;
    const can = page.session !== null && fresh && !page.unstored && (page.old || page.known);
    const next = () => ({ id: `w${++ids}`, ends: R(3) ? world.now + 300 + R(6000) : null });
    if (k < 5 && can) {
      const draft = next();
      page.write((x) => void (x.draft = draft));
      page.changed(true);
    } else if (k === 5 && can) {
      page.write((x) => void (x.draft = null));
      page.changed(true);
    } else if (k === 6 && can && store.draft && !page.old) {
      page.keep(next());
      page.changed(true);
    } else if (k === 7 && page.unstored) {
      const draft = page.unstored;
      page.keep(null);
      if (fresh) page.write((x) => void (x.draft = draft));
      page.changed(true);
    } else if (k === 8 && sleeps) {
      page.client.asleep = true;
      if (R(2)) world.at(R(4000), () => page.wake());
    } else if (k === 9 && open().length < 6) openPage();
    else if (k === 10 && kills && R(2)) {
      world.kill();
      killed = true;
      lostAt = Math.max(lostAt, world.now);
    } else if (k === 11 && page.session !== null && !page.old && R(3) === 0) {
      page.signOut();
      session = `S${++ids}`;
      const mine = session;
      world.at(R(2000), () => new Page(mine, { home: true }));
    } else if (k === 12 && !page.old && fresh) {
      page.write((x) => void (x.on = !x.on));
      page.changed(true);
    } else if (k === 13 && !page.unstored) page.close(R(2) === 0);
    else if (k === 14 && ended.size > 0 && !page.old) page.send({ type: "ended", sessionIds: [[...ended][0]] });
    else if (k === 16 && !page.unstored) page.leave(openPage());
    else if (k === 17 && page.prev && !page.unstored) page.back();
    else if (k === 18 && copyIs() === "new" && R(3) === 0) copy("old"); // It must not happen, and is held against anyway.
  };

  const first = (["old", "old", "new", "none"] as const)[R(4)];
  if (first !== "none") copy(first);
  if (R(3) === 0) new Page(session, { old: true });
  new Page(session, { home: R(2) === 0 });
  for (let i = 0; i < 18; i++) {
    step();
    await world.pass(R(3) ? R(150) : R(3000));
  }

  // The owner opens the app now: a page that is still open, by its icon or by Back, or a new one.
  world.refuses = () => false;
  const left = open();
  const inHistory = left.find((page) => page.prev && !page.unstored);
  const again = R(2) ? left[R(left.length)] : undefined;
  if (inHistory && R(2)) {
    inHistory.wake();
    inHistory.back();
  } else if (again) {
    again.wake();
    again.changed(false);
  } else openPage();

  /** `late`: a text that was still true this long ago is fine. */
  const untrue = (late: number): string | null => {
    const { shade } = world;
    if (!shade) return null;
    if (ended.has(shade.data!.sessionId)) return refused && killed ? "ended session, its list refused and the worker stopped" : "ended session";
    if (!store.draft) return "no workout";
    if (!store.on) return "switched off";
    if (open().some((page) => page.unstored)) return "an older stored copy";
    if (shade.body === textOf(store.draft)) return null;
    const { ends } = store.draft;
    if (ends !== null && world.now - late < ends && world.now >= ends) return null;
    return shade.body.startsWith("until") && Number(shade.body.slice(6)) <= world.now ? "expired rest" : "old text";
  };
  await world.pass(SOON_MS);
  const soon = untrue(1000);
  await world.pass(LATER_MS - SOON_MS);
  const later = untrue(0);
  const possible = store.draft && store.on && copyIs() !== "old" && !world.locks.some((lock) => lock.name.endsWith("unstored") && lock.client.open);
  const naming = open().filter((page) => !page.client.asleep && page.live && !ended.has(page.session!));
  const empty = !world.shade && Boolean(possible) && open().every((page) => page.known) && naming.length > 0;
  const dropped = empty && naming.some((page) => page.spokeAt > lostAt);
  const shown = world.shade !== null;
  const noted = killed && world.notes.size > 0;
  if (shown) {
    world.shade = null;
    if (seed % 2) world.kill();
    for (const page of open()) if (!page.client.asleep) page.changed(false);
    await world.pass(SOON_MS);
  }
  return { wrong: later ?? (soon && `${soon}, 20 s after opening`), dropped, waits: empty && !dropped, shown, returned: shown && world.shade !== null, noted };
}
