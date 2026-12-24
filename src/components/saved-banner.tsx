import { NavLink } from "@/components/nav-link";
import { workoutHref } from "@/lib/history-navigation";

/** After a finish the server confirmed (#44): with the workout's recap where Home could read it. */
export function SavedBanner({ recap = null }: { recap?: { id: string; text: string } | null }) {
  return (
    <div className="rounded-lg bg-emerald-50 px-3 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">
      <p role="status" className={`pt-3 font-medium ${recap ? "" : "pb-3"}`}>
        ✓ Workout saved
      </p>
      {recap ? (
        <NavLink
          href={workoutHref(recap.id)}
          pendingLabel="Opening workout…"
          className="flex min-h-[44px] items-center tabular-nums underline underline-offset-4 focus-visible:outline-3 focus-visible:outline-emerald-500"
        >
          {recap.text}
        </NavLink>
      ) : null}
    </div>
  );
}
