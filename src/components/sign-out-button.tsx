import { signOutAction } from "@/app/actions/auth";
import { buttonSecondary } from "@/components/styles";

export function SignOutButton() {
  return (
    <form action={signOutAction}>
      <button type="submit" className={buttonSecondary}>
        Sign out
      </button>
    </form>
  );
}
