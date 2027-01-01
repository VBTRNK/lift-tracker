import type { ReactNode } from "react";
import { Icon } from "@/components/icon";
import { NavLink } from "@/components/nav-link";

/** The workout's own frame: a black header instead of tabs, and room below for the timer bar. */
export function WorkoutFrame({
  title = "Workout",
  busy = false,
  onLeave,
  offline,
  elapsed,
  status,
  children,
}: {
  title?: string;
  busy?: boolean;
  onLeave?: Parameters<typeof NavLink>[0]["onNavigate"];
  offline?: Parameters<typeof NavLink>[0]["offline"];
  elapsed?: ReactNode;
  /** Whether the workout is stored or sent, when there is something to say. */
  status?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main aria-busy={busy || undefined}>
      <header className="on-dark bg-bar text-on-bar">
        <div className="mx-auto grid min-h-[60px] w-full max-w-xl grid-cols-[6rem_minmax(0,1fr)_6rem] items-center px-4">
          <NavLink
            href="/"
            className="-ml-1 inline-flex min-h-[44px] max-w-full items-center gap-2 justify-self-start text-left leading-5 font-semibold"
            pendingLabel="Opening Home…"
            onNavigate={onLeave}
            offline={offline}
            icon={<Icon name="back" className="size-[22px]" strokeWidth={2.4} />}
          >
            Home
          </NavLink>
          <h1 className="min-w-0 text-center text-heading font-bold wrap-anywhere">{title}</h1>
          <div className="justify-self-end text-right text-heading font-bold tabular-nums">{elapsed}</div>
          {status}
        </div>
      </header>
      <div className="mx-auto flex w-full max-w-xl flex-col px-4 pb-[calc(11.5rem+env(safe-area-inset-bottom))]">
        {children}
      </div>
    </main>
  );
}
