"use client";

import { useEffect, useRef, useState } from "react";
import { exportHistory, type ExportResult } from "@/app/actions/export";
import { useSession } from "@/components/session-gate";
import { buttonSecondary, errorText, heading, switchButton, switchGroup } from "@/components/styles";
import type { ExportRange } from "@/domain/export";

const RANGES: readonly { id: ExportRange; label: string }[] = [
  { id: "30d", label: "30D" },
  { id: "90d", label: "90D" },
  { id: "all", label: "All" },
];

const BLOB_REVOKE_DELAY_MS = 10_000;

type PendingExport = "copy" | "markdown" | "json" | null;

/** Shown in the part of the page it is about: both have a Download. */
interface Message {
  about: "digest" | "backup";
  text: string;
  failed?: boolean;
}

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
 * Export on `/settings` (#37, W4-3), always in view:
 * - AI Markdown digest (`30D | 90D | All`, default `90D`) to copy (with a
 *   synchronous `Tap to copy` fallback if mobile clipboard user activation
 *   expires after the Server Action) or download as `.md`.
 * - The full JSON backup, which always has the whole history.
 */
export function ExportSection() {
  const session = useSession();
  const [range, setRange] = useState<ExportRange>("90d");
  const [pending, setPending] = useState<PendingExport>(null);
  const [pendingCopy, setPendingCopy] = useState<string | null>(null);
  const [message, setMessage] = useState<Message | null>(null);

  const mountedRef = useRef(true);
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

  function selectRange(next: ExportRange) {
    if (pending !== null || next === range) return;
    scopeRef.current += 1;
    setRange(next);
    setPendingCopy(null);
    setMessage(null);
  }

  async function runExport(mode: Exclude<PendingExport, null>) {
    if (pending !== null || session.ended()) return;
    const scope = scopeRef.current;
    const about = mode === "json" ? "backup" : "digest";
    setPending(mode);
    setPendingCopy(null);
    setMessage(null);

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
        if (scope === scopeRef.current) {
          setMessage({ about, text: "Couldn't export right now. Check the connection and try again.", failed: true });
        }
        return;
      }
      if (scope !== scopeRef.current) return;

      if (mode === "copy") {
        const copied = await writeClipboard(result.content);
        if (!mountedRef.current || session.ended() || scope !== scopeRef.current) return;
        if (copied) {
          setMessage({ about, text: "Copied AI digest." });
        } else {
          setPendingCopy(result.content);
        }
        return;
      }

      triggerDownload(result.content, result.filename, result.mime);
      setMessage({ about, text: `Downloaded ${result.filename}.` });
    } finally {
      if (mountedRef.current) setPending(null);
    }
  }

  async function handleTapToCopy() {
    if (pendingCopy === null || pending !== null || session.ended()) return;
    const text = pendingCopy;
    const scope = scopeRef.current;
    setMessage(null);
    const copied = await writeClipboard(text);
    if (!mountedRef.current || session.ended() || scope !== scopeRef.current) return;
    if (copied) {
      setPendingCopy(null);
      setMessage({ about: "digest", text: "Copied AI digest." });
    } else {
      setMessage({ about: "digest", text: "Couldn't copy automatically. Download the digest instead.", failed: true });
    }
  }

  const busy = pending !== null;

  // The visible words are short, because their row says what they are about.
  const action = (mode: Exclude<PendingExport, null>, text: string, name: string) => (
    <button
      type="button"
      className={`${buttonSecondary} text-meta`}
      aria-label={pending === mode ? undefined : name}
      disabled={busy}
      onClick={() => runExport(mode)}
    >
      {pending === mode ? "Preparing…" : text}
    </button>
  );

  const messageFor = (about: Message["about"]) =>
    message?.about === about ? (
      <p
        role={message.failed ? "alert" : "status"}
        className={`wrap-anywhere ${about === "backup" ? "pb-3" : ""} ${message.failed ? errorText : ""}`}
      >
        {message.text}
      </p>
    ) : null;

  return (
    <section aria-labelledby="export-heading" className="flex flex-col border-t-3 border-ink">
      <h2 id="export-heading" className={`flex min-h-[46px] items-center ${heading}`}>
        Export
      </h2>
      <div className="flex flex-col gap-2 border-t border-line pt-1.5 pb-3 pl-20">
        <div className="flex items-center justify-between gap-2">
          <h3>AI digest</h3>
          <div role="group" aria-label="Digest range" className={`${switchGroup} w-[180px]`}>
            {RANGES.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={range === option.id}
                disabled={busy}
                onClick={() => selectRange(option.id)}
                className={`${switchButton} basis-0`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {action("copy", "Copy", "Copy AI digest")}
          {action("markdown", "Download", "Download .md")}
        </div>
        {pendingCopy !== null ? (
          <>
            <p role="status">Digest ready. Tap to copy it to your clipboard.</p>
            <button type="button" className={buttonSecondary} disabled={busy} onClick={handleTapToCopy}>
              Tap to copy
            </button>
          </>
        ) : null}
        {messageFor("digest")}
      </div>
      <div className="border-t border-line pl-20">
        <div className="grid min-h-[60px] grid-cols-2 items-center gap-2">
          <h3>Full backup</h3>
          {action("json", "Download", "Download full JSON backup")}
        </div>
        {messageFor("backup")}
      </div>
    </section>
  );
}
