import { Icon } from "@/components/icon";
import { NavLink } from "@/components/nav-link";
import type { SavedRecap } from "@/domain/recap";
import { workoutHref } from "@/lib/history-navigation";

const row = "flex min-h-[66px] items-center py-2";

/** After a finish the server confirmed (#44): one row to the workout, with its recap where Home could read it. */
export function SavedBanner({ recap = null }: { recap?: SavedRecap | null }) {
  const check = (
    <span aria-hidden="true" className="flex w-20 shrink-0">
      <span className="flex size-7.5 items-center justify-center bg-ink text-paper">
        <Icon name="check" className="size-5" strokeWidth={2.8} />
      </span>
    </span>
  );
  if (!recap) {
    return (
      <p role="status" className={`${row} font-bold`}>
        {check}
        Workout saved
      </p>
    );
  }
  return (
    // Around the link: a status inside it would be left out of the link's name.
    <div role="status">
      <NavLink href={workoutHref(recap.id)} pendingLabel="Opening workout…" className={row} icon={check}>
        <span className="min-w-0 flex-1 pr-3">
          <span className="block font-bold wrap-anywhere">{recap.title} saved</span>
          <span className="block text-meta text-muted">{recap.text}</span>
        </span>
        <Icon name="forward" className="size-5 text-muted" />
      </NavLink>
    </div>
  );
}
