import { redirect } from "next/navigation";
import { PageShell, SignInUnavailable } from "@/components/page-shell";
import { SignInForm } from "@/components/sign-in-form";
import { getAccess } from "@/lib/access";

export default async function LoginPage() {
  const access = await getAccess();
  if (access.state === "unconfigured") return <SignInUnavailable />;
  // Signed in already: the home page says what this account may see.
  if (access.state !== "signed_out") redirect("/");

  return (
    <PageShell>
      <h2 className="text-xl font-semibold">Sign in</h2>
      <SignInForm />
    </PageShell>
  );
}
