"use client";

import { useLinkStatus } from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { SafeLink, useMayMove } from "@/components/move-guard";
import { OpenOffline, useOffline } from "@/components/offline-mode";

function PendingContent({
  idle,
  pending,
  onPending,
}: {
  idle: ReactNode;
  pending: string;
  onPending: (pending: boolean) => void;
}) {
  const { pending: isPending } = useLinkStatus();
  useEffect(() => onPending(isPending), [isPending, onPending]);
  if (!isPending) return <>{idle}</>;
  return (
    <span role="status" aria-live="polite" className="opacity-75">
      {pending}
    </span>
  );
}

/**
 * Link with immediate client-side pending feedback via `useLinkStatus()`
 * whenever a route's `loading.tsx` fallback isn't cached yet (ADR-009: no
 * inline styles, reduced-motion safe). On `/offline` it moves within that
 * page instead, by the hash.
 */
export function NavLink({
  href,
  className,
  pendingLabel,
  ariaCurrent,
  onNavigate,
  offline,
  children,
}: {
  href: string;
  className: string;
  pendingLabel: string;
  ariaCurrent?: "page";
  /** Replaces the store-before-moving guard; `preventDefault()` stops the move. */
  onNavigate?: (event: { preventDefault: () => void }) => void;
  /** Offers `Open offline`, with these classes, while the move hangs. */
  offline?: { to: "/" | "/workout"; className?: string };
  children: ReactNode;
}) {
  const [pending, setPending] = useState(false);
  const isOffline = useOffline();
  const mayMove = useMayMove();
  if (isOffline) {
    return (
      <a
        href={`#${href}`}
        className={className}
        onClick={(event) => {
          if (onNavigate) onNavigate(event);
          else if (!mayMove()) event.preventDefault();
        }}
      >
        {children}
      </a>
    );
  }
  return (
    <>
      <SafeLink href={href} className={className} aria-current={ariaCurrent} onNavigate={onNavigate}>
        <PendingContent idle={children} pending={pendingLabel} onPending={setPending} />
      </SafeLink>
      {offline && pending ? <OpenOffline {...offline} /> : null}
    </>
  );
}
