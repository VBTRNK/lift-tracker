"use client";

import { useEffect } from "react";
import { hashTargetId } from "@/lib/history-navigation";

/**
 * Scrolls the current URL hash target into view once the resolved route tree
 * is in the DOM (#16, F14). Needed because `loading.tsx` streams a Suspense
 * fallback before destination anchors (`#body-metrics`, `#history`,
 * `#workout-<id>`) exist on cold loads, redirects, and cross-route links.
 * Uses `scrollIntoView` (respecting `scroll-mt-4`) with zero inline styles
 * (ADR-009).
 */
export function HashScroll({ scrollKey }: { scrollKey: string }) {
  useEffect(() => {
    const scrollToHash = () => {
      const id = hashTargetId(window.location.hash);
      if (!id) return;
      const target = document.getElementById(id);
      if (!target) return;
      target.scrollIntoView({ block: "start", behavior: "instant" });
    };

    scrollToHash();
    window.addEventListener("hashchange", scrollToHash);
    return () => window.removeEventListener("hashchange", scrollToHash);
  }, [scrollKey]);

  return null;
}
