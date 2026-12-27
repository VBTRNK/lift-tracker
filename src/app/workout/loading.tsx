import { WorkoutFrame } from "@/components/logger/workout-frame";
import { OpenOffline } from "@/components/offline-mode";
import { LoadingLines } from "@/components/page-loading";

/** Immediate navigation feedback when opening the active workout, in the logger's own frame. */
export default function WorkoutLoading() {
  return (
    <WorkoutFrame busy>
      <div className="flex flex-col gap-4 pt-4">
        <p role="status" className="text-meta text-muted">
          Opening workout…
        </p>
        <OpenOffline to="/workout" />
        <LoadingLines rows={6} />
      </div>
    </WorkoutFrame>
  );
}
