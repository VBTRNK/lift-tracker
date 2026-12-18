import { signOutAction } from "@/app/actions/auth";

export function SignOutButton() {
  return (
    <form action={signOutAction}>
      <button
        type="submit"
        className="rounded-md border border-neutral-400 px-4 py-2 font-medium"
      >
        Sign out
      </button>
    </form>
  );
}
