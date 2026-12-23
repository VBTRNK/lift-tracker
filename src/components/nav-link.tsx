"use client";

import { useLinkStatus } from "next/link";
import type { ReactNode } from "react";
import { SafeLink } from "@/components/move-guard";

function PendingContent({ idle, pending }: { idle: ReactNode; pending: string }) {
  const { pending: isPending } = useLinkStatus();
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
 * inline styles, reduced-motion safe).
 */
export function NavLink({
  href,
  className,
  pendingLabel,
  ariaCurrent,
  onNavigate,
  children,
}: {
  href: string;
  className: string;
  pendingLabel: string;
  ariaCurrent?: "page";
  /** Replaces the store-before-moving guard; `preventDefault()` stops the move. */
  onNavigate?: (event: { preventDefault: () => void }) => void;
  children: ReactNode;
}) {
  return (
    <SafeLink href={href} className={className} aria-current={ariaCurrent} onNavigate={onNavigate}>
      <PendingContent idle={children} pending={pendingLabel} />
    </SafeLink>
  );
}
