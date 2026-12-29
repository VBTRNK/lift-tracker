// A small browser for public/sw.js: the real worker code in `node:vm`, on a
// clock that only the test moves. Windows, locks, cached copies and the
// notification are stand-ins; what the worker does with them is not.

import { readFileSync } from "node:fs";
import { compileFunction } from "node:vm";

export const WORKER = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8").replaceAll("\r\n", "\n");
export const ORIGIN = "https://app.test";
export const NEW_COPY = '<html lang="en" data-notification="1">';
export const OLD_COPY = '<html lang="en">';

/** The worker with one piece of its code changed: a rollback, or a rule left out. */
export function variant(from: string, to: string): string {
  if (WORKER.split(from).length !== 2) throw new Error(`Not exactly once in sw.js: ${from}`);
  return WORKER.replace(from, () => to);
}

export interface Banner {
  title: string;
  body: string;
  data: { userId: string; sessionId: string } | undefined;
}

interface Port {
  onmessage: ((event: { data: unknown }) => void) | null;
  postMessage: (data: unknown) => void;
  close: () => void;
}

type Handler = (event: Record<string, unknown>) => void;

interface Instance {
  dead: boolean;
  handlers: Map<string, Handler>;
}

/** A window. `receive` stands in for the page's script. */
export class Client {
  static count = 0;
  readonly id = `client-${++Client.count}`;
  gone = false;
  /** Kept in the back/forward cache: no window any more, until Back. */
  stored = false;
  asleep = false;
  private box: (() => void)[] = [];
  readonly world: World;
  receive: (data: { type: string; [key: string]: unknown }, port?: Port) => void = () => {};

  constructor(world: World) {
    this.world = world;
    world.clients.unshift(this);
  }
  get open(): boolean {
    return !this.gone && !this.stored;
  }
  /** Runs `f` in the page: later when it sleeps, never when it is gone. */
  run(f: () => void): void {
    if (!this.open) return;
    if (this.asleep) this.box.push(f);
    else f();
  }
  wake(): void {
    this.asleep = false;
    for (const f of this.box.splice(0)) f();
  }
  /** Holds a lock, as a page of this version does. */
  lock(name: string, state: "held" | "pending" = "held"): { name: string; state: "held" | "pending" } {
    const lock = { name, state, client: this };
    this.world.locks.push(lock);
    return lock;
  }
  unlock(name: string): void {
    this.world.locks = this.world.locks.filter((lock) => lock.client !== this || lock.name !== name);
  }
  close(): void {
    this.gone = true;
    this.world.locks = this.world.locks.filter((lock) => lock.client !== this);
  }
}

export class World {
  now = Date.UTC(2026, 11, 29, 17, 0, 0);
  source: string;
  /** What Android shows. */
  shade: Banner | null = null;
  /** Every text that was shown, in order. */
  shows: string[] = [];
  /** What a tap did to the windows. */
  actions: string[] = [];
  /** The one used last comes first. */
  clients: Client[] = [];
  locks: { name: string; state: "held" | "pending"; client: Client }[] = [];
  locksReadable = true;
  focusWorks = true;
  /** The cached copies: name → path → text. */
  copies = new Map<string, Record<string, string>>();
  /** The empty caches the worker keeps as notes. They outlive it. */
  notes = new Set<string>();
  /** Whether the phone refuses this one: a note, the list of notifications, or a show. */
  refuses: (what: "open" | "has" | "delete" | "list" | "show") => boolean = () => false;
  network: (url: string, signal?: AbortSignal) => Promise<unknown> = () => Promise.reject(new TypeError("no signal"));
  requested: string[] = [];
  /** Every show the worker asked for. */
  tried: string[] = [];
  /** When set, a show lands only once the test calls what is kept here; `false`: the phone refuses it. */
  heldShows: ((works?: boolean) => void)[] | null = null;
  /** How long a message, a question to the browser, a change of a note, or a show takes. */
  delay: (kind: "message" | "browser" | "note" | "show") => number = () => 0;
  private heap: { at: number; n: number; f: () => void }[] = [];
  private count = 0;
  private worker: Instance | null = null;

  constructor(source = WORKER) {
    this.source = source;
  }

  // ---------- time ----------

  at(ms: number, f: () => void): number {
    const n = ++this.count;
    this.heap.push({ at: this.now + ms, n, f });
    return n;
  }
  cancel(n: number): void {
    this.heap = this.heap.filter((entry) => entry.n !== n);
  }
  /** Moves the clock, running everything due on the way, and all that follows from it. */
  async pass(ms = 0): Promise<void> {
    const end = this.now + ms;
    for (let same = 0, last = this.now; ; ) {
      await new Promise((resolve) => setImmediate(resolve));
      const next = this.heap.reduce<(typeof this.heap)[number] | null>(
        (first, entry) => (!first || entry.at < first.at || (entry.at === first.at && entry.n < first.n) ? entry : first),
        null,
      );
      if (!next || next.at > end) break;
      this.heap.splice(this.heap.indexOf(next), 1);
      this.now = Math.max(this.now, next.at);
      same = this.now === last ? same + 1 : 0;
      last = this.now;
      if (same > 2000) throw new Error("The worker goes round in circles");
      next.f();
    }
    this.now = end;
  }
  /** Timers that are waiting. */
  get timers(): number {
    return this.heap.length;
  }

  // ---------- the worker ----------

  /** The browser ends the worker. Its memory goes; a show it had started may still land. */
  kill(): void {
    if (this.worker) this.worker.dead = true;
    this.worker = null;
  }
  /** A new version takes over. */
  update(source: string): void {
    this.kill();
    this.source = source;
    void this.dispatch("activate", {});
  }
  private started(): Instance {
    return (this.worker ??= this.start());
  }
  /** Sends the worker an event, starting it if it doesn't run. Settles with what it waited for. */
  dispatch(type: string, event: Record<string, unknown>): Promise<unknown> {
    const waits: unknown[] = [];
    this.started().handlers.get(type)?.({ ...event, waitUntil: (promise: unknown) => void waits.push(promise) });
    return Promise.all(waits);
  }
  message(from: Client, data: Record<string, unknown>, port?: Port): void {
    this.at(this.delay("message"), () => {
      void this.dispatch("message", { data, source: { id: from.id }, ports: port ? [port] : [] });
    });
  }
  /** A request from a page, answered as the clock moves; undefined when the worker leaves it to the browser. */
  request(path: string, { method = "GET", mode = "cors", origin = ORIGIN } = {}): Promise<unknown> | undefined {
    const answer: { with?: Promise<unknown> } = {};
    void this.dispatch("fetch", {
      request: { url: origin + path, method, mode },
      respondWith: (response: unknown) => {
        answer.with = Promise.resolve(response);
        answer.with.catch(() => {});
      },
    }).catch(() => {});
    return answer.with;
  }
  /**
   * A page is left, and says so both ways. Chrome loses the message of one it
   * keeps for Back, and the beacon of one it discards while the worker sleeps.
   */
  left(from: Client, { kept = false } = {}): void {
    if (kept || this.worker) this.at(this.delay("message"), () => void this.request("/notification-left", { method: "POST" }));
    if (!kept) this.message(from, { type: "left" });
  }
  tap(): Promise<unknown> {
    const banner = this.shade;
    if (!banner) throw new Error("Nothing to tap");
    return this.dispatch("notificationclick", { notification: this.handle(banner) });
  }

  private handle(banner: Banner) {
    return {
      title: banner.title,
      body: banner.body,
      data: banner.data,
      // By its tag, as Chrome does: also when a newer text stands there by now.
      close: () => {
        this.shade = null;
      },
    };
  }

  channel(): { port1: Port; port2: Port } {
    const make = (): Port & { closed: boolean; other?: Port & { closed: boolean } } => {
      const port: Port & { closed: boolean; other?: Port & { closed: boolean } } = {
        closed: false,
        onmessage: null,
        postMessage: (data) => {
          this.at(this.delay("message"), () => {
            if (!port.closed && port.other && !port.other.closed) port.other.onmessage?.({ data });
          });
        },
        close: () => {
          port.closed = true;
        },
      };
      return port;
    };
    const [port1, port2] = [make(), make()];
    port1.other = port2;
    port2.other = port1;
    return { port1, port2 };
  }

  private start(): Instance {
    // The world outlives each worker, whose code calls these without a `this`.
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const world = this;
    const instance: Instance = { dead: false, handlers: new Map() };
    /** An answer from the browser; a worker that was ended never gets it. */
    const browser = <T>(read: () => T) =>
      new Promise<T>((resolve, reject) =>
        world.at(world.delay("browser"), () => {
          if (instance.dead) return;
          try {
            resolve(read());
          } catch (error) {
            reject(error);
          }
        }),
      );
    const windowOf = (client: Client) => ({
      id: client.id,
      postMessage: (data: { type: string }, [port]: Port[] = []) =>
        world.at(world.delay("message"), () => client.run(() => client.receive(data, port))),
      focus: () =>
        browser(() => {
          world.actions.push(`focus ${client.id}`);
          if (!world.focusWorks) throw new TypeError("Not allowed to focus a window.");
        }),
    });
    const self = {
      location: { origin: ORIGIN },
      skipWaiting: () => {},
      addEventListener: (type: string, handler: Handler) => instance.handlers.set(type, handler),
      registration: {
        getNotifications: () =>
          browser(() => {
            if (world.refuses("list")) throw new Error("list");
            return world.shade ? [world.handle(world.shade)] : [];
          }),
        showNotification: (title: string, options: { body: string; data: Banner["data"] }) =>
          new Promise<void>((resolve, reject) => {
            if (instance.dead) return;
            world.tried.push(options.body);
            const refused = world.refuses("show");
            const land = (works = !refused) => {
              if (!works) {
                if (!instance.dead) reject(new Error("show"));
                return;
              }
              world.shade = { title, body: options.body, data: structuredClone(options.data) };
              world.shows.push(options.body);
              if (!instance.dead) resolve();
            };
            if (world.heldShows) world.heldShows.push(land);
            else world.at(world.delay("show"), () => land());
          }),
      },
      clients: {
        claim: () => browser(() => {}),
        get: (id: string) => browser(() => {
          const client = world.clients.find((one) => one.id === id && one.open);
          return client && windowOf(client);
        }),
        matchAll: () => browser(() => world.clients.filter((client) => client.open).map(windowOf)),
        openWindow: (url: string) => browser(() => void world.actions.push(`open ${url}`)),
      },
    };
    /** Lands also when the worker is stopped meanwhile: Chrome does what was asked for (note-stop-probe.mjs, 60 of 60). */
    const note = (what: "open" | "delete", change: () => void) => {
      const refused = world.refuses(what);
      return new Promise<void>((resolve, reject) => {
        if (instance.dead) return;
        world.at(world.delay("note"), () => {
          if (!refused) change();
          if (instance.dead) return;
          if (refused) reject(new Error(what));
          else resolve();
        });
      });
    };
    const inCopy = (name: string, url: string) => {
      const { pathname, search } = new URL(url, ORIGIN);
      const text = world.copies.get(name)?.[pathname + search];
      const response = text === undefined ? undefined : { from: name, text: async () => text, clone: () => response };
      return response;
    };
    const env = {
      self,
      navigator: {
        locks: {
          query: () =>
            browser(() => {
              if (!world.locksReadable) throw new Error("locks");
              const named = (state: string) => world.locks.filter((lock) => lock.state === state && lock.client.open);
              return { held: named("held"), pending: named("pending") };
            }),
        },
      },
      caches: {
        keys: () => browser(() => [...world.copies.keys(), ...world.notes]),
        has: (name: string) =>
          browser(() => {
            if (world.refuses("has")) throw new Error("has");
            return world.notes.has(name);
          }),
        open: (name: string) => note("open", () => void world.notes.add(name)),
        delete: (name: string) => note("delete", () => void world.notes.delete(name)),
        match: (url: string, { cacheName }: { cacheName: string }) => browser(() => inCopy(cacheName, url)),
      },
      fetch: (request: { url: string }, init?: { signal?: AbortSignal }) => {
        world.requested.push(new URL(request.url).pathname);
        return world.network(request.url, init?.signal);
      },
      Response: class {
        status: number;
        constructor(_body: null, { status }: { status: number }) {
          this.status = status;
        }
        static redirect = (to: string) => ({ redirect: to });
      },
      MessageChannel: class {
        constructor() {
          return world.channel();
        }
      },
      Date: { now: () => world.now },
      setTimeout: (f: () => void, ms: number) => world.at(ms, () => void (instance.dead || f())),
      clearTimeout: (n: number) => world.cancel(n),
    };
    compileFunction(world.source, Object.keys(env))(...Object.values(env));
    return instance;
  }
}
