"use client";

import { useLinkStatus } from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { SafeLink, useMayMove } from "@/components/move-guard";
import { OpenOffline, useOffline } from "@/components/offline-mode";

function PendingContent({
  idle,
  pending,
  hidden,
  onPending,
}: {
  idle: ReactNode;
  pending: string;
  /** Only for a screen reader, beside an icon that stands alone. */
  hidden: boolean;
  onPending: (pending: boolean) => void;
}) {
  const { pending: isPending } = useLinkStatus();
  useEffect(() => onPending(isPending), [isPending, onPending]);
  if (!isPending) return <>{idle}</>;
  return (
    <span role="status" aria-live="polite" className={hidden ? "sr-only" : "opacity-75"}>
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
  replace = false,
  className,
  pendingLabel,
  icon,
  ariaLabel,
  ariaCurrent,
  onNavigate,
  offline,
  children,
}: {
  href: string;
  replace?: boolean;
  className: string;
  pendingLabel: string;
  /** Stays while the label beside it says the move is pending. */
  icon?: ReactNode;
  /** The name of a link that is only an icon. */
  ariaLabel?: string;
  ariaCurrent?: "page";
  /** Replaces the store-before-moving guard; `preventDefault()` stops the move. */
  onNavigate?: (event: { preventDefault: () => void }) => void;
  /** Offers `Open offline`, with these classes, while the move hangs. */
  offline?: { to: "/" | "/workout"; className?: string };
  children?: ReactNode;
}) {
  const [pending, setPending] = useState(false);
  const isOffline = useOffline();
  const mayMove = useMayMove();
  if (isOffline) {
    return (
      <a
        href={`#${href}`}
        className={className}
        aria-label={ariaLabel}
        onClick={(event) => {
          if (onNavigate) onNavigate(event);
          else if (!mayMove(href)) event.preventDefault();
        }}
      >
        {icon}
        {children}
      </a>
    );
  }
  return (
    <>
      <SafeLink
        href={href}
        replace={replace}
        className={className}
        aria-label={ariaLabel}
        aria-current={ariaCurrent}
        onNavigate={onNavigate}
      >
        {icon}
        <PendingContent
          idle={children}
          pending={pendingLabel}
          hidden={ariaLabel !== undefined}
          onPending={setPending}
        />
      </SafeLink>
      {offline && pending ? <OpenOffline {...offline} /> : null}
    </>
  );
}
