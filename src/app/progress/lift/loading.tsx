import { PageLoading } from "@/components/page-loading";
import { BackToProgress } from "@/components/progress-charts";

export default function LiftLoading() {
  return <PageLoading title="Lift" activeTab="progress" sub backNode={<BackToProgress />} />;
}
