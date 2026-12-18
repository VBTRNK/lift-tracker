import { redirect } from "next/navigation";
import { PageShell, SignInUnavailable } from "@/components/page-shell";
import { SignOutButton } from "@/components/sign-out-button";
import { getAccess } from "@/lib/access";

export default async function Home() {
  const access = await getAccess();

  switch (access.state) {
    case "unconfigured":
      return <SignInUnavailable />;
    case "signed_out":
      redirect("/login");
    case "no_access":
      // ADR-005: an account that isn't the owner sees this and nothing else.
      return (
        <PageShell>
          <p>No access. This account can&apos;t use Lift Tracker.</p>
          <SignOutButton />
        </PageShell>
      );
    case "unavailable":
      return (
        <PageShell>
          <p>Lift Tracker can&apos;t reach its data right now. Try again later.</p>
          <SignOutButton />
        </PageShell>
      );
    case "owner":
      return (
        <PageShell>
          <p>Nothing logged yet.</p>
          <SignOutButton />
        </PageShell>
      );
  }
}
