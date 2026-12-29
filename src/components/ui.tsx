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

/** An on/off setting. Its words stand beside it, so `label` is for a screen reader. */
export function Switch({
  label,
  checked,
  disabled = false,
  onToggle,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onToggle}
      className="-mr-2 flex h-11 w-[62px] shrink-0 items-center justify-center disabled:opacity-60"
    >
      <span
        aria-hidden="true"
        className={`flex h-7 w-[46px] items-center p-1 ${checked ? "justify-end bg-ink" : "justify-start bg-fill"}`}
      >
        <span className={`size-5 ${checked ? "bg-paper" : "bg-muted"}`} />
      </span>
    </button>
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
