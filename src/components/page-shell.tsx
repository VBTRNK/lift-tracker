import type { ReactNode } from "react";
import { SignOutButton } from "@/components/sign-out-button";

export function PageShell({ children, signedIn = false }: { children: ReactNode; signedIn?: boolean }) {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-6 px-3 pt-4 pb-16">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Lift Tracker</h1>
      </header>
      {children}
      {signedIn ? <SignOutButton /> : null}
    </main>
  );
}

export function SignInUnavailable() {
  return (
    <PageShell>
      <p>Sign-in isn&apos;t available on this deployment.</p>
    </PageShell>
  );
}
