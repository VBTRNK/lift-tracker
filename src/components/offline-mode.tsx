"use client";

import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { useMayMove } from "@/components/move-guard";
import { buttonSecondary } from "@/components/styles";
import { subscribeUnstoredDraft } from "@/lib/draft-storage";
import { keepOffline, offlineReady, subscribeOffline } from "@/lib/offline";
import { offlineView } from "@/lib/offline-path";
import { SNAPSHOT_PREFIX, type OfflineSnapshot } from "@/lib/offline-snapshot";
import { retryButtonProps } from "@/lib/retry";
import { SIGNED_OUT_KEY } from "@/lib/signed-out";

/** True on `/offline`, where Home and the logger call no server and move by the address's hash. */
export const OfflineContext = createContext(false);

export function useOffline(): boolean {
  return useContext(OfflineContext);
}

function moveWithin(path: "/" | "/workout"): void {
  window.location.hash = path;
}

/** Moves between Home and the logger: through Next.js, or within `/offline`. */
export function useGo() {
  const router = useRouter();
  const offline = useOffline();
  return useMemo(
    () => ({
      push: (path: "/" | "/workout") => (offline ? moveWithin(path) : router.push(path)),
      replace: (path: "/" | "/workout") => (offline ? window.location.replace(`#${path}`) : router.replace(path)),
    }),
    [offline, router],
  );
}

/** After a verified render of `/`: keeps what the phone needs without signal. */
export function KeepOffline({ snapshot }: { snapshot: OfflineSnapshot }) {
  useEffect(() => void keepOffline(snapshot), [snapshot]);
  return null;
}

/**
 * Marks `<html>` while `/offline` would open and lose nothing; the
 * stylesheet shows `Open offline` only then. It stands in the root layout,
 * because a loading screen's own effects don't run while its page stalls.
 */
export function OfflineReady() {
  useEffect(() => {
    let latest = 0;
    const check = async () => {
      const mine = ++latest;
      const ready = await offlineReady();
      if (mine === latest) document.documentElement.toggleAttribute("data-offline-ready", ready);
    };
    const onStorage = (event: StorageEvent) => {
      const { key } = event;
      if (key === null || key === SIGNED_OUT_KEY || key.startsWith(SNAPSHOT_PREFIX)) void check();
    };
    void check();
    const stops = [subscribeOffline(check), subscribeUnstoredDraft(check)];
    window.addEventListener("storage", onStorage);
    return () => {
      latest = -1;
      for (const stop of stops) stop();
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  return null;
}

/**
 * The way out of a move that hangs. The stylesheet shows it after 5 seconds,
 * so it also works on a loading screen whose script never runs. The move
 * itself keeps going. A full page load, for the worker to answer.
 */
export function OpenOffline({ to, className = "" }: { to: "/" | "/workout"; className?: string }) {
  return (
    <a
      href={`/offline#${to}`}
      className={`open-offline rounded-lg px-3 font-medium underline underline-offset-4 focus-visible:outline-3 focus-visible:outline-emerald-500 ${className}`}
    >
      Open offline
    </a>
  );
}

/** Loads the live page this offline one stands in for. */
export function OfflineRetry() {
  const mayMove = useMayMove();
  const [pending, setPending] = useState(false);
  const props = retryButtonProps(pending);
  return (
    <button
      type="button"
      className={`${buttonSecondary} self-start`}
      disabled={props.disabled}
      aria-busy={props.ariaBusy}
      onClick={() => {
        if (!mayMove()) return;
        setPending(true);
        window.location.replace(offlineView(window.location.hash).path);
      }}
    >
      {props.label}
    </button>
  );
}
