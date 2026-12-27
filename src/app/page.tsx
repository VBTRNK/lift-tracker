import { redirect } from "next/navigation";
import { DataUnavailable, NotOwner } from "@/components/access-gate";
import { HomePrimary } from "@/components/home-primary";
import { KeepOffline } from "@/components/offline-mode";
import { PageShell } from "@/components/page-shell";
import { localDate } from "@/domain/attendance";
import { lastDone, weekWorkouts } from "@/domain/home";
import { savedRecap } from "@/domain/recap";
import { readAsOwner } from "@/lib/access";
import { loadHomeWorkouts } from "@/lib/history";
import { legacyHistoryRedirect, parseSavedRev } from "@/lib/history-navigation";
import { buildSnapshot } from "@/lib/offline-data";
import {
  loadRoutines,
  resolveTemplatePrompt,
  splitHomeRoutines,
  type RoutinesRead,
} from "@/lib/routines";

/**
 * Home (#16, #33, #85, ADR-013, ADR-014, ADR-015): start or resume a workout, and this week.
 * Reads the slimmed `HomeWorkoutSummary` projection and stored routines in
 * parallel while isolating routine read errors so Resume and Custom workout
 * still work and a good offline snapshot is never overwritten on failure.
 */
async function readHome(supabase: Parameters<typeof loadHomeWorkouts>[0]) {
  const readAt = Date.now();
  const [historyResult, routinesResult] = await Promise.allSettled([
    loadHomeWorkouts(supabase),
    loadRoutines(supabase),
  ]);
  if (historyResult.status === "rejected") throw historyResult.reason;
  const routines: RoutinesRead =
    routinesResult.status === "fulfilled" ? routinesResult.value : { status: "error" };
  return { readAt, history: historyResult.value, routines };
}

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const legacy = legacyHistoryRedirect(params);
  if (legacy) redirect(legacy);

  const read = await readAsOwner(readHome);
  if (read.state !== "owner") return <NotOwner access={read} />;
  const { readAt, history, routines } = read.data;
  // `saved` and `rev` stay in the address here, so Retry can still bring the recap and prompt.
  const savedId = typeof params.saved === "string" ? params.saved : "";
  const savedRev = parseSavedRev(params.rev);
  if (!history.ok) return <DataUnavailable sessionId={read.sessionId} saved={savedId !== ""} />;

  const recap = savedRecap(history.rows, savedId);
  const templatePrompt = resolveTemplatePrompt(history.rows, savedId, savedRev, routines);
  const homeRoutines = splitHomeRoutines(routines);
  const now = new Date(readAt);
  const today = localDate(now);
  const routineKeys =
    homeRoutines.status === "ok"
      ? [...homeRoutines.routines, ...homeRoutines.invalid].map((routine) => routine.key)
      : null;
  const week = { today, workouts: weekWorkouts(history.rows, routineKeys, now), routineKeys };
  if (homeRoutines.status === "error") {
    return (
      <PageShell sessionId={read.sessionId} activeTab="home" today={today} settings>
        <HomePrimary
          userId={read.userId}
          routines={[]}
          revisions={{}}
          plans={{}}
          suggested={null}
          routinesError
          week={week}
          recap={recap}
        />
      </PageShell>
    );
  }

  const snapshot = buildSnapshot(
    read.userId,
    read.sessionId,
    readAt,
    history.rows,
    homeRoutines.routines,
    homeRoutines.revisions,
  );
  const cacheable = homeRoutines.invalid.length === 0 && homeRoutines.routines.length > 0;

  return (
    <PageShell sessionId={read.sessionId} activeTab="home" today={today} settings>
      <HomePrimary
        userId={snapshot.userId}
        routines={snapshot.routines}
        revisions={snapshot.revisions}
        plans={snapshot.plans}
        suggested={snapshot.suggested}
        invalidRoutines={homeRoutines.invalid}
        week={week}
        last={lastDone(history.rows, now)}
        recap={recap}
        templatePrompt={templatePrompt}
      />
      {cacheable ? <KeepOffline snapshot={snapshot} /> : null}
    </PageShell>
  );
}
