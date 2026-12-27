"use client";

import { useEffect } from "react";
import { pageHeader, pageTitle, shellFrame } from "@/components/page-frame";
import { buttonPrimary } from "@/components/styles";

/** Whether this address was reached by a move inside the app, not by loading a page. */
function movedHere(): boolean {
  const [load] = performance.getEntriesByType("navigation");
  return load !== undefined && new URL(load.name).pathname !== window.location.pathname;
}

/**
 * Next.js loads a page's build files ahead of the tap. When signal drops
 * meanwhile, the move ends here instead of in the full page load Next.js
 * makes of a refused one (ADR-013). So this makes it, and the worker can
 * answer it. Only after a move: the page it loads can't get here again by
 * itself, so it never loops.
 */
export default function ErrorPage({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    if (error.name === "ChunkLoadError" && movedHere()) window.location.reload();
  }, [error]);

  return (
    <main className={shellFrame}>
      <header className={`${pageHeader} -mb-6`}>
        <h1 className={pageTitle}>Lift Tracker</h1>
      </header>
      <p role="alert">This page couldn&apos;t load.</p>
      <button type="button" className={`${buttonPrimary} self-start`} onClick={() => window.location.reload()}>
        Reload
      </button>
    </main>
  );
}
