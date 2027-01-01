// Proxy static-asset session-refresh skip tests (ADR-002, ADR-009, ADR-011, #103).

import assert from "node:assert/strict";
import { test } from "node:test";
import { shouldSkipSessionRefresh } from "../../src/lib/proxy-paths.ts";

test("skips session refresh for service worker, manifest, favicon, and /icons/* paths", () => {
  for (const pathname of [
    "/sw.js",
    "/manifest.webmanifest",
    "/favicon.ico",
    "/icons/",
    "/icons/icon-192.png",
    "/icons/loaded-bar-192.png",
    "/icons/loaded-bar-512.png",
    "/icons/missing.png",
    "/icons/nested/icon.svg",
  ]) {
    assert.equal(shouldSkipSessionRefresh(pathname), true, pathname);
  }
});

test("does not skip session refresh for lookalike or non-matching static paths", () => {
  for (const pathname of [
    "/icons",
    "/icons-other",
    "/icons-other/icon-192.png",
    "/sw.js/",
    "/sw.js.map",
    "/app/sw.js",
    "/manifest.webmanifest.bak",
    "/sub/manifest.webmanifest",
    "/favicon.ico.bak",
    "/assets/favicon.ico",
    "/SW.JS",
    "/ICONS/loaded-bar-192.png",
  ]) {
    assert.equal(shouldSkipSessionRefresh(pathname), false, pathname);
  }
});

test("keeps session refresh enabled for app routes and Server Action paths", () => {
  for (const pathname of [
    "/",
    "/login",
    "/workout",
    "/history",
    "/history/edit",
    "/history/report",
    "/progress",
    "/progress/lift",
    "/routines",
    "/settings",
    "/weight",
    "/offline",
  ]) {
    assert.equal(shouldSkipSessionRefresh(pathname), false, pathname);
  }
});
