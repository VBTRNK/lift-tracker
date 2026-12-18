import { DataUnavailable, NotOwner } from "@/components/access-gate";
import { HistoryList } from "@/components/history-list";
import { HomePrimary } from "@/components/home-primary";
import { PageShell } from "@/components/page-shell";
import { presetPlan } from "@/domain/draft";
import { ROUTINES } from "@/domain/routines";
import { nextPreset } from "@/domain/rotation";
import { getAccess } from "@/lib/access";
import { loadHistory } from "@/lib/history";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await getAccess();
  if (access.state !== "owner") return <NotOwner access={access} />;

  const [history, params] = await Promise.all([loadHistory(access.supabase), searchParams]);
  if (!history.ok) return <DataUnavailable />;

  return (
    <PageShell signedIn>
      <HomePrimary
        userId={access.userId}
        plans={{ A: presetPlan(ROUTINES.A, history.workouts), B: presetPlan(ROUTINES.B, history.workouts) }}
        suggested={nextPreset(history.workouts)}
        saved={params.saved === "1"}
      />
      <HistoryList userId={access.userId} workouts={history.workouts} showAll={params.history === "all"} />
    </PageShell>
  );
}
