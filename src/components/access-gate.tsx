import { redirect } from "next/navigation";
import { PageShell, SignInUnavailable } from "@/components/page-shell";
import { RetryButton } from "@/components/retry-button";
import { MarkSignedOut } from "@/components/session-gate";
import { SignOutButton } from "@/components/sign-out-button";
import type { OwnerRead } from "@/lib/access";
import { loginHref } from "@/lib/signed-out";

/** What a page shows to anyone but the owner (ADR-005). */
export function NotOwner({ access }: { access: Exclude<OwnerRead<never>, { state: "owner" }> }) {
  switch (access.state) {
    case "unconfigured":
      return <SignInUnavailable />;
    case "signed_out":
      redirect(access.sessionId ? loginHref(access.sessionId) : "/login");
    case "no_access":
      return (
        <PageShell>
          <MarkSignedOut sessionId={access.sessionId} />
          <p>No access. This account can&apos;t use Lift Tracker.</p>
          <SignOutButton sessionId={access.sessionId} />
        </PageShell>
      );
    case "unavailable":
      return <DataUnavailable sessionId={access.sessionId} />;
  }
}

/** `sessionId` is null when Auth couldn't be reached to verify one; there is then no Sign out. */
export function DataUnavailable({ sessionId }: { sessionId: string | null }) {
  return (
    <PageShell sessionId={sessionId ?? undefined}>
      <div className="flex flex-col gap-3">
        <p>Lift Tracker can&apos;t reach its data right now. A workout in progress stays on this device.</p>
        <RetryButton />
      </div>
    </PageShell>
  );
}
