import { PageLoading } from "@/components/page-loading";

export default function SettingsLoading() {
  return <PageLoading title="Settings" activeTab="home" sub back={{ href: "/", pending: "Opening Home…" }} />;
}
