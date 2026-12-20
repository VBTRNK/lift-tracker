"use client";

import Link, { useLinkStatus } from "next/link";
import type { ReactNode } from "react";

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
  children,
}: {
  href: string;
  className: string;
  pendingLabel: string;
  ariaCurrent?: "page";
  children: ReactNode;
}) {
  return (
    <Link href={href} className={className} aria-current={ariaCurrent}>
      <PendingContent idle={children} pending={pendingLabel} />
    </Link>
  );
}
