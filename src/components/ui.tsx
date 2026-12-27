"use client";

import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { buttonDanger, buttonSecondary, part } from "@/components/styles";

const noSubscribe = () => () => {};

/** False during server rendering and hydration, true after: gates localStorage reads. */
export function useIsClient(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
}

/**
 * An inline confirmation, not a modal: the consequence in words, Cancel
 * beside the action, focus on Cancel so a stray tap does nothing.
 */
export function ConfirmPanel({
  children,
  confirmLabel,
  onConfirm,
  onCancel,
  busy = false,
}: {
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => cancel.current?.focus(), []);
  return (
    <div className={`flex flex-col gap-3 ${part}`}>
      {/* The question first, large; then what it means. */}
      <div
        role="alert"
        className="flex flex-col gap-1 text-meta text-muted *:first:text-heading *:first:font-extrabold *:first:text-ink"
      >
        {children}
      </div>
      <div className="flex flex-wrap gap-2">
        <button ref={cancel} type="button" className={`${buttonSecondary} min-w-28`} onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="button" className={buttonDanger} onClick={onConfirm} disabled={busy}>
          {confirmLabel}
        </button>
      </div>
    </div>
  );
}
