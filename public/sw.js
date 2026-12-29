// Opens the app without signal, and shows the notification during a workout
// (docs/decisions.md, ADR-002). It handles build files and page loads, and
// leaves every other request to the browser. It puts nothing in a cache:
// src/lib/offline.ts fills `lt-shell-<build>-<time>`, the `/offline` page
// last, so a cache without that page is incomplete.

// The two rollbacks (ADR-002): each turns off one half and keeps this file.
const OFFLINE_COPY = true;
const NOTIFICATION = true;

const SHELL = "lt-shell-";
const PAGE = "/offline";
/** How long a page load may go without response headers. */
const PATIENCE_MS = 5000;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
  if (!NOTIFICATION) event.waitUntil(Promise.all([closeAll(), caches.delete(OWED)]));
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.method === "POST" && url.pathname === LEFT) {
    event.respondWith(new Response(null, { status: 204 }));
    if (NOTIFICATION) event.waitUntil(pageLeft());
    return;
  }
  if (!OFFLINE_COPY || request.method !== "GET") return;
  if (url.pathname.startsWith("/_next/static/")) event.respondWith(buildFile(request));
  // `/login` never comes from the copy, and never waits for it.
  else if (request.mode === "navigate" && url.pathname !== "/login") event.respondWith(pageLoad(event, url));
});

/**
 * A page or file from the newest complete copy that has it. A copy a refresh
 * didn't finish has no `/offline` page, and answers nothing.
 */
async function fromCopy(url) {
  try {
    const names = (await caches.keys()).filter((name) => name.startsWith(SHELL));
    const time = (name) => Number(name.slice(name.lastIndexOf("-") + 1));
    for (const name of names.sort((a, b) => time(b) - time(a))) {
      // Not `caches.open`, which would bring a copy back that was just removed.
      const inCopy = { cacheName: name, ignoreVary: true };
      const found = await caches.match(url, inCopy);
      if (found && (await caches.match(PAGE, inCopy))) return found;
    }
  } catch {
    // No copy that can be read: the network decides.
  }
  return undefined;
}

async function buildFile(request) {
  return (await fromCopy(request.url)) ?? fetch(request);
}

async function pageLoad(event, url) {
  const { request } = event;
  const offline = fromCopy(PAGE);
  if (url.pathname === PAGE) {
    const page = await offline;
    if (page && NOTIFICATION) event.waitUntil(copyServed(page.clone()));
    return page ?? fetch(request);
  }

  const limit = new AbortController();
  const timer = setTimeout(async () => {
    if (await offline) limit.abort();
  }, PATIENCE_MS);
  try {
    // Settles once the headers arrive, so a page that streams is never cut off.
    return await fetch(request, { signal: limit.signal });
  } catch (error) {
    if (!(await offline)) throw error;
    return Response.redirect(`${PAGE}#${url.pathname}${url.search}`);
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// The notification during a workout (#31). Only this worker shows and closes
// it, one step at a time. Pages say that something changed; the worker then
// asks one page for the state now, and uses the answer only if no newer
// change came in meanwhile. What it remembers lasts as long as it runs, all
// but `OWED`: after a restart the next `changed` begins again.

const TAG = "active-workout";
/** Where a page that is being left says so, beside a message (src/lib/workout-notification.ts). */
const LEFT = "/notification-left";
/** On `<html>` of every page that can correct the notification. */
const MARK = 'data-notification="1"';
/** How long a window that is still starting gets to say what it is. */
const STARTING_MS = 3000;
/** How long a page gets to answer. */
const ANSWER_MS = 2000;
/** How long after a page was left the next one is there. */
const NEXT_PAGE_MS = 1000;
/** How long an old offline page gets to count as an open window. */
const OLD_COPY_MS = 10_000;

/** Sessions that ended. Final, like the list on the phone (ADR-009). */
const over = new Set();
/** Who sent `changed` and wasn't asked yet, the newest last. */
let waiting = [];
/**
 * Whether an empty place gets a notification again: the text was changed since
 * the last show, or the worker itself closed it. If not, it was swiped away.
 */
let edit = false;
/** The same for the next worker, as an empty cache of this name: Chrome can stop this one at any moment. */
const OWED = "lift-tracker:notification:owed";
/** Whether that note was read. From then on `edit` alone counts: a note the phone failed to remove is old. */
let recalled = false;
/** Counts every `changed`. */
let heard = 0;
/** Look again whether an old page takes part. */
let look = false;
/** A tap was refused, because a window didn't say what it is: the notification closes. */
let refused = false;
/** While an old offline page opens: `{ timer, ended, end }`. Nothing is shown, and nobody asked. */
let hold = null;
let running = null;

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const shown = async () => (await self.registration.getNotifications({ tag: TAG }))[0];

async function closeAll() {
  for (const banner of await self.registration.getNotifications({ tag: TAG })) banner.close();
}

/** Notes that a notification has to come (back). When the phone refuses, only this worker knows. */
function owe() {
  edit = true;
  return caches.open(OWED).catch(() => {});
}

/** What the worker before this one left to do. When the phone doesn't say, the next `changed` asks again. */
async function recall() {
  if (recalled) return;
  try {
    if (await caches.has(OWED)) edit = true;
    recalled = true;
  } catch {
    // Not known yet.
  }
}

/**
 * Closes it until it may show again. Call it right after `shown()`, and close
 * and ask for the note in one step: a swipe in between would count as the
 * worker's own.
 */
async function withdraw(banner) {
  if (!banner) return;
  banner.close();
  await owe();
}

/** The browser's locks by name, or null when they can't be read. */
async function lockNames() {
  try {
    const { held = [], pending = [] } = await navigator.locks.query();
    return { held: held.map(({ name }) => name), all: [...held, ...pending].map(({ name }) => name) };
  } catch {
    return null;
  }
}

/**
 * Every open window and what it says it is, by the lock it holds: the
 * installed `app`, a `tab`, or undefined for one that is starting or from
 * before this feature. Waits for `enough`, but no longer than a start takes.
 */
async function openWindows(enough) {
  for (const until = Date.now() + STARTING_MS; ; await pause(100)) {
    const held = (await lockNames())?.held ?? [];
    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const windows = clients.map((client) => ({
      client,
      kind: ["app", "tab"].find((kind) => held.includes(`lift-tracker:${kind}:${client.id}`)),
    }));
    if (enough(windows) || Date.now() >= until) return windows;
  }
}

const allKnown = (windows) => windows.every(({ kind }) => kind);

async function isOld(page) {
  return !(await page.text()).includes(MARK);
}

/**
 * Whether anything may be shown. A page from before this feature can't
 * correct the notification, so none may be open, or open from the copy.
 */
async function mayShow() {
  const copy = OFFLINE_COPY && (await fromCopy(PAGE));
  if (copy && (await isOld(copy))) return false;
  return allKnown(await openWindows(allKnown));
}

/**
 * The offline page is being opened. An old one closes the notification at
 * once and holds everything until it counts as an open window; whoever
 * called meanwhile is asked then. A second one makes the same hold longer.
 */
async function copyServed(page) {
  if (!(await isOld(page))) return;
  if (!hold) {
    hold = {};
    hold.ended = new Promise((resolve) => {
      hold.end = resolve;
    });
  }
  const { ended, end, timer } = hold;
  clearTimeout(timer);
  hold.timer = setTimeout(() => {
    hold = null;
    end();
  }, OLD_COPY_MS);
  look = true;
  await run();
  await ended;
  await run();
}

/** A page is gone, perhaps for an old one that Back restored, which says nothing itself. */
async function pageLeft() {
  await pause(NEXT_PAGE_MS);
  look = true;
  await run();
}

/** The state now, from this page. Undefined when it sleeps or is gone; a late answer finds the port closed. */
async function ask(id, banner) {
  const client = await self.clients.get(id);
  if (!client) return undefined;
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const done = (answer) => {
      clearTimeout(timer);
      port1.close();
      resolve(answer);
    };
    const timer = setTimeout(done, ANSWER_MS);
    port1.onmessage = (event) => done(event.data);
    client.postMessage({ type: "read", banner: banner?.data ?? null }, [port2]);
  });
}

/**
 * Works through what is waiting, in one queue: a second call joins the first.
 * When the browser refuses something, what still waits is tried once more, and
 * after that it waits for the next call.
 */
function run(tries = 2) {
  running ??= steps()
    .then(
      () => tries,
      () => tries - 1,
    )
    .then((left) => {
      running = null;
      if (left > 0 && (look || refused || (waiting.length > 0 && !hold))) return run(left);
    });
  return running;
}

async function steps() {
  for (;;) {
    const before = await shown();
    if (before && (!before.data?.sessionId || over.has(before.data.sessionId))) {
      before.close();
      continue;
    }
    if (refused) {
      refused = false;
      await withdraw(before);
      continue;
    }
    if (hold) {
      // Only closes: nobody is asked, and nobody who called is forgotten.
      look = false;
      if (!before) return;
      await withdraw(before);
      continue;
    }
    if (look) {
      look = false;
      if (before && !(await mayShow())) await withdraw(await shown());
      continue;
    }
    const from = waiting.at(-1);
    if (!from) return;

    const count = heard;
    const answer = await ask(from, before);
    const wanted = answer?.wanted ?? null;
    const allowed = wanted === null || (await mayShow());
    // A workout only in a window's memory: the stored copy others read is older.
    const locks = await lockNames();
    const unstored = !locks || locks.all.includes("lift-tracker:unstored");
    await recall();
    const banner = await shown();
    if (heard !== count || look || refused) continue;

    if (answer?.over) over.add(answer.over);
    const live = Boolean(answer?.sessionId) && !over.has(answer.sessionId);
    // No answer, or none about a live session: the one before it is asked.
    waiting = live ? [] : waiting.filter((id) => id !== from);
    if (unstored || (live && !allowed)) {
      await withdraw(banner);
      continue;
    }
    if (!live) continue;
    if (wanted === null) {
      banner?.close();
      continue;
    }
    const edited = edit;
    const same =
      banner?.title === wanted.title && banner.body === wanted.body && banner.data.sessionId === answer.sessionId;
    // Nothing there and nothing changed: it was swiped away.
    if (banner ? !same : edited) {
      edit = false;
      try {
        // No icon or badge: Chrome fetches those first, which can take minutes on a bad connection.
        await self.registration.showNotification(wanted.title, {
          tag: TAG,
          silent: true,
          body: wanted.body,
          data: { userId: answer.userId, sessionId: answer.sessionId },
        });
      } catch {
        // Tried again at the next `changed`. What is there until then is out of date.
        edit ||= edited;
        await withdraw(await shown());
        continue;
      }
    } else if (banner) edit = false;
    else if (!recalled) continue;
    // Settled. An edit that came in meanwhile keeps the note.
    recalled = true;
    if (!edit) await caches.delete(OWED).catch(() => {});
  }
}

self.addEventListener("message", (event) => {
  const { type, edit: edited, sessionIds } = event.data ?? {};
  if (type === "hello") event.ports[0]?.postMessage({ able: NOTIFICATION, id: event.source.id });
  if (!NOTIFICATION) {
    event.waitUntil(closeAll());
    return;
  }
  if (type === "changed") {
    const { id } = event.source;
    waiting = [...waiting.filter((other) => other !== id), id];
    if (edited === true) event.waitUntil(owe());
    heard++;
    event.waitUntil(run());
  } else if (type === "ended") {
    for (const id of sessionIds) over.add(id);
    event.waitUntil(run());
  } else if (type === "left") {
    event.waitUntil(pageLeft());
  }
});

/**
 * A tap brings the installed app back at the workout. It loads nothing over
 * a page that may hold something unsaved: an app window gets a message, and
 * a new one opens only when every other window is a tab of this version.
 */
self.addEventListener("notificationclick", (event) => event.waitUntil(tapped(event.notification)));

async function tapped(banner) {
  if (!NOTIFICATION) banner.close();
  const windows = await openWindows((all) => all.some(({ kind }) => kind === "app") || allKnown(all));
  // The one used last comes first.
  const app = windows.find(({ kind }) => kind === "app");
  if (app) {
    app.client.postMessage({ type: "open-workout", sessionId: banner.data?.sessionId ?? null });
    // Refused: never a second window beside it.
    await app.client.focus().catch(() => {});
  } else if (allKnown(windows)) {
    await self.clients.openWindow("/workout");
  } else {
    // In the queue: a show still under way would put it back.
    refused = true;
    await run();
  }
}
