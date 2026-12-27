import { Icon } from "@/components/icon";
import { NavLink } from "@/components/nav-link";
import { workoutHref } from "@/lib/history-navigation";

/** After a finish the server confirmed (#44): with the workout's recap where Home could read it. */
export function SavedBanner({ recap = null }: { recap?: { id: string; text: string } | null }) {
  return (
    <div className="flex flex-col">
      <p role="status" className="flex items-center gap-2 font-bold">
        <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center bg-ink text-paper">
          <Icon name="check" className="size-5" strokeWidth={2.8} />
        </span>
        Workout saved
      </p>
      {recap ? (
        <NavLink
          href={workoutHref(recap.id)}
          pendingLabel="Opening workout…"
          className="flex min-h-[44px] items-center tabular-nums underline underline-offset-4"
        >
          {recap.text}
        </NavLink>
      ) : null}
    </div>
  );
}
