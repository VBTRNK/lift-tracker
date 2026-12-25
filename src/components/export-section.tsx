"use client";

import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { exportHistory, type ExportResult } from "@/app/actions/export";
import { useSession } from "@/components/session-gate";
import { buttonSecondary, toggleButton } from "@/components/styles";
import type { ExportRange } from "@/domain/export";

const RANGES: readonly { id: ExportRange; label: string }[] = [
  { id: "30d", label: "30D" },
  { id: "90d", label: "90D" },
  { id: "all", label: "All" },
];

const BLOB_REVOKE_DELAY_MS = 10_000;
const muted = "text-sm text-neutral-600 dark:text-neutral-400";
const statusText = "text-sm text-emerald-800 dark:text-emerald-300";
const errorText = "text-sm font-medium text-red-700 dark:text-red-400";

type PendingExport = "copy" | "markdown" | "json" | null;

async function writeClipboard(text: string): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Collapsed Export disclosure at the bottom of `/history` (#37, W4-3):
 * - AI Markdown digest (`30D | 90D | All`, default `90D`) with `Copy AI digest`
 *   (+ synchronous `Tap to copy` fallback if mobile clipboard user activation
 *   expires after the Server Action) and `Download .md`.
 * - Visually separate `Download full JSON backup` (always full history).
 */
export function ExportSection() {
  const session = useSession();
  const [range, setRange] = useState<ExportRange>("90d");
  const [pending, setPending] = useState<PendingExport>(null);
  const [pendingCopy, setPendingCopy] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const openRef = useRef(false);
  const scopeRef = useRef(0);
  const blobTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    mountedRef.current = true;
    const timers = blobTimersRef.current;
    return () => {
      mountedRef.current = false;
      for (const [url, timer] of timers) {
        clearTimeout(timer);
        URL.revokeObjectURL(url);
      }
      timers.clear();
    };
  }, []);

  function triggerDownload(content: string, filename: string, mime: string) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.className = "hidden";
    document.body.append(link);
    link.click();
    link.remove();
    const timer = setTimeout(() => {
      URL.revokeObjectURL(url);
      blobTimersRef.current.delete(url);
    }, BLOB_REVOKE_DELAY_MS);
    blobTimersRef.current.set(url, timer);
  }

  function handleToggle(event: SyntheticEvent<HTMLDetailsElement>) {
    const isOpen = event.currentTarget.open;
    openRef.current = isOpen;
    if (!isOpen) {
      scopeRef.current += 1;
      setPendingCopy(null);
      setStatus(null);
      setError(null);
    }
  }

  function selectRange(next: ExportRange) {
    if (pending !== null || next === range) return;
    scopeRef.current += 1;
    setRange(next);
    setPendingCopy(null);
    setStatus(null);
    setError(null);
  }

  async function runExport(mode: Exclude<PendingExport, null>) {
    if (pending !== null || session.ended()) return;
    const scope = scopeRef.current;
    setPending(mode);
    setPendingCopy(null);
    setStatus(null);
    setError(null);

    try {
      const request =
        mode === "json"
          ? ({ format: "json" } as const)
          : ({ format: "markdown", range } as const);
      let result: ExportResult;
      try {
        result = await exportHistory(request, session.id);
      } catch {
        result = { status: "error" };
      }

      if (!mountedRef.current) return;
      if (result.status === "denied") {
        session.end();
        return;
      }
      if (session.ended()) return;
      if (result.status !== "ok") {
        if (openRef.current && scope === scopeRef.current) {
          setError("Couldn't export right now. Check the connection and try again.");
        }
        return;
      }
      if (scope !== scopeRef.current || !openRef.current) return;

      if (mode === "copy") {
        const copied = await writeClipboard(result.content);
        if (!mountedRef.current || session.ended() || scope !== scopeRef.current || !openRef.current) return;
        if (copied) {
          setStatus("Copied AI digest.");
        } else {
          setPendingCopy(result.content);
        }
        return;
      }

      triggerDownload(result.content, result.filename, result.mime);
      setStatus(`Downloaded ${result.filename}.`);
    } finally {
      if (mountedRef.current) setPending(null);
    }
  }

  async function handleTapToCopy() {
    if (pendingCopy === null || pending !== null || session.ended()) return;
    const text = pendingCopy;
    const scope = scopeRef.current;
    setError(null);
    const copied = await writeClipboard(text);
    if (!mountedRef.current || session.ended() || scope !== scopeRef.current || !openRef.current) return;
    if (copied) {
      setPendingCopy(null);
      setStatus("Copied AI digest.");
    } else {
      setError("Couldn't copy automatically. Use Download .md instead.");
    }
  }

  const busy = pending !== null;

  return (
    <section id="export" aria-label="Export" className="scroll-mt-4">
      <details
        onToggle={handleToggle}
        className="group rounded-xl border border-neutral-300 dark:border-neutral-700"
      >
        <summary className="flex min-h-[48px] cursor-pointer list-none items-center justify-between gap-3 px-4 py-2 font-semibold focus-visible:outline-3 focus-visible:outline-emerald-500 [&::-webkit-details-marker]:hidden">
          <span>Export</span>
          <span
            aria-hidden="true"
            className="text-neutral-600 transition-transform group-open:rotate-180 dark:text-neutral-400"
          >
            ▾
          </span>
        </summary>
        <div className="flex flex-col gap-4 border-t border-neutral-300 p-4 dark:border-neutral-700">
          <div className="flex flex-col gap-3">
            <h2 className="text-base font-semibold">AI digest</h2>
            <div role="group" aria-label="Digest range" className="flex flex-wrap gap-1">
              {RANGES.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={range === option.id}
                  disabled={busy}
                  onClick={() => selectRange(option.id)}
                  className={`${toggleButton} min-w-[52px]`}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={buttonSecondary}
                disabled={busy}
                onClick={() => runExport("copy")}
              >
                {pending === "copy" ? "Preparing…" : "Copy AI digest"}
              </button>
              <button
                type="button"
                className={buttonSecondary}
                disabled={busy}
                onClick={() => runExport("markdown")}
              >
                {pending === "markdown" ? "Preparing…" : "Download .md"}
              </button>
            </div>
            {pendingCopy !== null ? (
              <div className="flex flex-col gap-2">
                <p role="status" className={statusText}>
                  Digest ready. Tap to copy it to your clipboard.
                </p>
                <button
                  type="button"
                  className={`${buttonSecondary} self-start`}
                  disabled={busy}
                  onClick={handleTapToCopy}
                >
                  Tap to copy
                </button>
              </div>
            ) : null}
          </div>

          <div className="flex flex-col gap-2 border-t border-neutral-300 pt-4 dark:border-neutral-700">
            <h2 className="text-base font-semibold">Full backup</h2>
            <p className={muted}>Always includes all workouts and weigh-ins.</p>
            <button
              type="button"
              className={`${buttonSecondary} self-start`}
              disabled={busy}
              onClick={() => runExport("json")}
            >
              {pending === "json" ? "Preparing…" : "Download full JSON backup"}
            </button>
          </div>

          {status ? (
            <p role="status" className={statusText}>
              {status}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className={errorText}>
              {error}
            </p>
          ) : null}
        </div>
      </details>
    </section>
  );
}
