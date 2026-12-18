import { DataUnavailable, NotOwner } from "@/components/access-gate";
import { HistoryList } from "@/components/history-list";
import { HomePrimary } from "@/components/home-primary";
import { PageShell } from "@/components/page-shell";
import { presetTemplate } from "@/domain/draft";
import { ROUTINES } from "@/domain/routines";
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
        template={presetTemplate(ROUTINES.A, history.workouts)}
        saved={params.saved === "1"}
      />
      <HistoryList workouts={history.workouts} showAll={params.history === "all"} />
    </PageShell>
  );
}
