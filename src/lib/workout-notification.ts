// The page's side of the notification during a workout (#31, ADR-002,
// ADR-013). public/sw.js alone shows and closes it. A page says that something
// changed, and reads the workout only when the worker asks, so an answer is
// never older than the question. Every page also holds a browser lock that says
// whether it is the installed app or a tab: that is how a tap finds the app.
// Whatever fails here, logging goes on. Browser-only; relative imports for the
// unit tests (ADR-011).

import { notificationFor, type NotificationText } from "../domain/workout-notification.ts";
import { hasUnstoredDraft, readDraft, subscribeDraft, subscribeUnstoredDraft } from "./draft-storage.ts";
import { subscribeOffline } from "./offline.ts";
import { isSignedOut, listedHere, SIGNED_OUT_KEY, subscribeSignedOut } from "./signed-out.ts";

/** The owner's choice on this phone: "1" when on. */
export const NOTIFICATION_KEY = "lift-tracker:notification:v1";
const DRAFT_PREFIX = "lift-tracker:draft:v1:";
/** The one notification, and the address the worker answers itself (public/sw.js). */
const TAG = "active-workout";
const LEFT = "/notification-left";
/** Held while a workout is only in this window's memory: the stored copy is older. */
const UNSTORED_LOCK = "lift-tracker:unstored";
const STANDALONE = "(display-mode: standalone)";
/** How long a tap on the notification waits for a page that can carry it out. */
const REQUEST_MS = 30_000;
const LONGEST_TIMEOUT_MS = 2 ** 31 - 1;

/** The verified user and session of a page. */
export interface Owner {
  userId: string;
  sessionId: string;
}

/** What the worker hears: the text for a live session, a session that is over, or nothing it can use. */
export type Answer = (Owner & { wanted: NotificationText | null }) | { over: string } | { none: true };

let owner: Owner | null = null;
/** Sessions this document showed a workout page of; the first time, a notification that was swiped away comes back. */
const named = new Set<string>();
/** Every session this document showed a page of. */
const pageSessions = new Set<string>();
/** A change of the text the worker hasn't heard of. */
let owed = false;
let send: (() => void) | null = null;
let lastText = "";
let rest: { endsAt: number; timer: ReturnType<typeof setTimeout> } | null = null;
let request: { sessionId: unknown; at: number } | null = null;
const switchListeners = new Set<() => void>();
const returnListeners = new Set<() => void>();

// ---------- the switch ----------

function isChosen(): boolean {
  try {
    return globalThis.localStorage.getItem(NOTIFICATION_KEY) === "1";
  } catch {
    return false;
  }
}

function isOn(): boolean {
  return isChosen() && globalThis.Notification?.permission === "granted";
}

/** `none`: this browser has no notifications. `blocked`: only Android's settings can allow them again. */
export function switchState(): "on" | "off" | "blocked" | "none" {
  if (!("Notification" in globalThis) || !("serviceWorker" in navigator) || !("locks" in navigator)) return "none";
  if (Notification.permission === "denied") return "blocked";
  return isOn() ? "on" : "off";
}

/** Calls back when the switch may have changed: here, in another window, or in Android's settings meanwhile. */
export function subscribeSwitch(listener: () => void): () => void {
  switchListeners.add(listener);
  window.addEventListener("storage", listener);
  document.addEventListener("visibilitychange", listener);
  return () => {
    switchListeners.delete(listener);
    window.removeEventListener("storage", listener);
    document.removeEventListener("visibilitychange", listener);
  };
}

function switched(): void {
  for (const listener of [...switchListeners]) listener();
  changed(true);
}

/** Call it inside the tap: Android asks right away. The switch stays off without a yes, or when the phone doesn't store it. */
export async function turnOn(): Promise<void> {
  try {
    if ((await Notification.requestPermission()) === "granted") {
      // Not waited for: a worker that takes over later makes the page say all of it again.
      void refreshWorker();
      globalThis.localStorage.setItem(NOTIFICATION_KEY, "1");
    }
  } catch {
    // Stays off.
  }
  switched();
}

export function turnOff(): void {
  try {
    globalThis.localStorage.removeItem(NOTIFICATION_KEY);
  } catch {
    // Stays as it was.
  }
  switched();
}

async function refreshWorker(): Promise<void> {
  try {
    await (await navigator.serviceWorker.register("/sw.js")).update();
  } catch {
    // No signal: the next page load tries again.
  }
}

// ---------- what this page knows ----------

function wantedFor(userId: string): NotificationText | null {
  // While this window has a newer copy than the phone, none is better than an old one.
  if (!isOn() || hasUnstoredDraft()) return null;
  const read = readDraft(userId);
  return read.status === "draft" ? notificationFor(read.draft, Date.now()) : null;
}

const textFor = (userId: string) => JSON.stringify([userId, wantedFor(userId)]);

/**
 * The answer to the worker's question. A page without a live session of its
 * own speaks for the one in the notification.
 */
export function answer(banner: Owner | null): Answer {
  const who = owner && !isSignedOut(owner.sessionId) ? owner : banner;
  if (!who) return { none: true };
  if (isSignedOut(who.sessionId)) return { over: who.sessionId };
  watchRest(who.userId);
  return { userId: who.userId, sessionId: who.sessionId, wanted: wantedFor(who.userId) };
}

/** One plain timer to the end of the rest that runs now. A sleeping page runs it late; the text never depends on it. */
function watchRest(userId: string): void {
  const read = isOn() ? readDraft(userId) : null;
  const timer = read?.status === "draft" && !read.draft.submission ? read.draft.timer : null;
  if (timer && rest?.endsAt === timer.ends_at) return;
  if (rest) clearTimeout(rest.timer);
  rest = null;
  const left = timer ? timer.ends_at - Date.now() : 0;
  if (!timer || left <= 0) return;
  const over = () => {
    rest = null;
    changed(true);
  };
  rest = { endsAt: timer.ends_at, timer: setTimeout(over, Math.min(left, LONGEST_TIMEOUT_MS)) };
}

/** Something may be different. `edit`: the text itself was changed, so one that was swiped away comes back. */
function changed(edit: boolean): void {
  owed ||= edit;
  try {
    if (owner) {
      lastText = textFor(owner.userId);
      watchRest(owner.userId);
    }
    send?.();
  } catch {
    // The next change tries again.
  }
}

/** The workout was written or removed here. Most changes, such as reps, don't touch the text. */
function onDraft(userId: string): void {
  const text = textFor(userId);
  if (text === lastText) return;
  lastText = text;
  changed(true);
}

/** Names the user and session of Home, the logger or Settings, for as long as it is on screen. */
export function nameOwner(next: Owner): () => void {
  owner = next;
  const first = !named.has(next.sessionId);
  named.add(next.sessionId);
  pageSessions.add(next.sessionId);
  changed(first);
  return () => {
    if (owner === next) owner = null;
  };
}

/** The session the notification on screen belongs to, if the browser says so within a second. */
export async function notificationSession(): Promise<unknown> {
  const read = async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    const [banner] = (await registration?.getNotifications({ tag: TAG })) ?? [];
    return banner?.data?.sessionId;
  };
  return Promise.race([read().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 1000))]);
}

/** The sessions that ended, as far as this document has to do with them. */
function endedSessions(): string[] {
  return [...new Set([...listedHere(), ...pageSessions])].filter(isSignedOut);
}

// ---------- a tap on the notification ----------

/**
 * Runs `act` once for a tap on the notification of this page's session: now,
 * for one that came in while the page was loading, or later. A request is for
 * one page only, and never for another session's.
 */
export function onWorkoutReturn(sessionId: string, act: () => void): () => void {
  pageSessions.add(sessionId);
  const take = () => {
    const asked = request;
    request = null;
    if (asked?.sessionId === sessionId && Date.now() - asked.at < REQUEST_MS && !isSignedOut(sessionId)) act();
  };
  returnListeners.add(take);
  take();
  return () => {
    returnListeners.delete(take);
  };
}

// ---------- the worker ----------

interface HeldLock {
  held: Promise<void>;
  freed: Promise<void>;
  release: () => void;
}

function holdLock(locks: LockManager, name: string): HeldLock {
  const cancel = new AbortController();
  let release = () => cancel.abort();
  let granted = () => {};
  const held = new Promise<void>((resolve) => {
    granted = resolve;
  });
  const freed = locks
    .request(name, { mode: "shared", signal: cancel.signal }, () => {
      granted();
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    })
    .then(
      () => {},
      () => {},
    );
  return { held, freed, release: () => release() };
}

/** Starts this document's part, once, from the root layout. */
export function startWorkoutNotification(win: Window & typeof globalThis = window): () => void {
  const { navigator, document } = win;
  if (!("serviceWorker" in navigator) || !("locks" in navigator)) return () => {};
  const { serviceWorker: container, locks } = navigator;
  const display = win.matchMedia(STANDALONE);
  let latest = 0;
  let connection: ServiceWorker | null = null;
  let identity: { name: string; lock: HeldLock } | null = null;
  let unstored: HeldLock | null = null;
  const told = new Set<string>();

  send = () => {
    // Not before the lock: a window that says something can always be found.
    if (!connection) return;
    const sessionIds = endedSessions();
    if (sessionIds.length > 0) connection.postMessage({ type: "ended", sessionIds });
    for (const id of sessionIds) told.add(id);
    connection.postMessage({ type: "changed", edit: owed });
    owed = false;
  };

  /** Listening comes first, then `hello`, then the lock: a window with a lock always hears the worker. */
  const connect = async () => {
    const mine = ++latest;
    const worker = container.controller ?? (await container.ready).active;
    if (!worker) return;
    // A worker from before this feature never answers. `controllerchange` tries again.
    const { able, id } = await new Promise<{ able: boolean; id: string }>((resolve) => {
      const { port1, port2 } = new win.MessageChannel();
      port1.onmessage = (event) => {
        port1.close();
        resolve(event.data);
      };
      worker.postMessage({ type: "hello" }, [port2]);
    });
    if (mine !== latest) return;
    const name = `lift-tracker:${display.matches ? "app" : "tab"}:${id}`;
    if (identity?.name !== name) {
      const lock = holdLock(locks, name);
      await lock.held;
      if (mine !== latest) return lock.release();
      identity?.lock.release();
      identity = { name, lock };
    }
    connection = able ? worker : null;
    changed(false);
  };
  const reconnect = () => void connect().catch(() => {});

  /** A workout that is only in this window's memory, and the lock that says so. */
  const checkUnstored = () => {
    try {
      const needed = hasUnstoredDraft();
      if (needed && !unstored) {
        unstored = holdLock(locks, UNSTORED_LOCK);
        // Again once the worker can see it, for a message that came before it.
        void unstored.held.then(() => changed(true));
        void unstored.freed.then(() => changed(true));
      } else if (!needed && unstored) {
        unstored.release();
        unstored = null;
      }
    } catch {
      // The next change tries again.
    }
  };

  const onMessage = (event: MessageEvent) => {
    if (event.data?.type === "read") event.ports[0]?.postMessage(answer(event.data.banner));
    else if (event.data?.type === "open-workout") {
      request = { sessionId: event.data.sessionId, at: Date.now() };
      for (const take of [...returnListeners]) take();
    }
  };
  const onStorage = ({ key }: StorageEvent) => {
    if (key !== null && key !== NOTIFICATION_KEY && key !== SIGNED_OUT_KEY && !key.startsWith(DRAFT_PREFIX)) return;
    checkUnstored();
    changed(false);
  };
  const onVisible = () => {
    if (document.visibilityState === "visible") changed(false);
  };
  const onResume = () => changed(false);
  const onListed = () => {
    if (endedSessions().some((id) => !told.has(id))) changed(false);
  };
  const onWorker = () => {
    // The old one hears nothing any more; what is owed waits for the new one.
    connection = null;
    reconnect();
  };
  /**
   * Back can restore an old page without a word to the worker, so the page
   * that is left says so, twice: Chrome loses the message of a page it keeps
   * for Back, and the beacon of one it discards while the worker sleeps. Only
   * to a worker that answered `hello`: any other would let the beacon through
   * to the server.
   */
  const onLeave = () => {
    if (!connection || container.controller !== connection) return;
    connection.postMessage({ type: "left" });
    navigator.sendBeacon(LEFT);
  };

  container.addEventListener("message", onMessage);
  container.startMessages();
  container.addEventListener("controllerchange", onWorker);
  display.addEventListener("change", reconnect);
  win.addEventListener("storage", onStorage);
  win.addEventListener("pageshow", reconnect);
  win.addEventListener("pagehide", onLeave);
  document.addEventListener("visibilitychange", onVisible);
  document.addEventListener("resume", onResume);
  const stops = [
    subscribeDraft(onDraft),
    subscribeUnstoredDraft(checkUnstored),
    subscribeOffline(() => changed(false)),
    subscribeSignedOut(onListed),
  ];
  checkUnstored();
  reconnect();

  return () => {
    latest = -1;
    send = null;
    for (const stop of stops) stop();
    container.removeEventListener("message", onMessage);
    container.removeEventListener("controllerchange", onWorker);
    display.removeEventListener("change", reconnect);
    win.removeEventListener("storage", onStorage);
    win.removeEventListener("pageshow", reconnect);
    win.removeEventListener("pagehide", onLeave);
    document.removeEventListener("visibilitychange", onVisible);
    document.removeEventListener("resume", onResume);
    identity?.lock.release();
    unstored?.release();
  };
}
