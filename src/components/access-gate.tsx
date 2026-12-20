import { redirect } from "next/navigation";
import { PageShell, SignInUnavailable } from "@/components/page-shell";
import { RetryButton } from "@/components/retry-button";
import type { Access } from "@/lib/access";

/** What a page shows to anyone but the owner (ADR-005). */
export function NotOwner({ access }: { access: Exclude<Access, { state: "owner" }> }) {
  switch (access.state) {
    case "unconfigured":
      return <SignInUnavailable />;
    case "signed_out":
      redirect("/login");
    case "no_access":
      return (
        <PageShell signedIn>
          <p>No access. This account can&apos;t use Lift Tracker.</p>
        </PageShell>
      );
    case "unavailable":
      return <DataUnavailable />;
  }
}

export function DataUnavailable() {
  return (
    <PageShell signedIn>
      <div className="flex flex-col gap-3">
        <p>Lift Tracker can&apos;t reach its data right now. A workout in progress stays on this device.</p>
        <RetryButton />
      </div>
    </PageShell>
  );
}
