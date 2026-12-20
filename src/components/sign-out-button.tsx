import { signOutAction } from "@/app/actions/auth";
import { buttonQuiet } from "@/components/styles";

export function SignOutButton() {
  return (
    <form action={signOutAction} className="self-start">
      <button type="submit" className={`${buttonQuiet} text-sm`}>
        Sign out
      </button>
    </form>
  );
}
