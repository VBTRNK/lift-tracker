// Opens the app without signal (docs/decisions.md, ADR-002). It handles build
// files and page loads, and leaves everything else to the browser. It caches
// nothing itself: src/lib/offline.ts fills `lt-shell-<build>-<time>`, the
// `/offline` page last, so a cache without that page is incomplete.

const SHELL = "lt-shell-";
const PAGE = "/offline";
/** How long a page load may go without response headers. */
const PATIENCE_MS = 5000;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/_next/static/")) event.respondWith(buildFile(request));
  // `/login` never comes from the copy, and never waits for it.
  else if (request.mode === "navigate" && url.pathname !== "/login") event.respondWith(pageLoad(request, url));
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

async function pageLoad(request, url) {
  const offline = fromCopy(PAGE);
  if (url.pathname === PAGE) return (await offline) ?? fetch(request);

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
