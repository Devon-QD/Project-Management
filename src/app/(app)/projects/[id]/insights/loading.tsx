import { PageShell } from "@/components/page-shell";
import { SkeletonBlock } from "@/components/ui/skeleton-block";

export default function InsightsLoading() {
  return (
    <PageShell width="wide" rhythm="dense">
      <SkeletonBlock rows={6} />
    </PageShell>
  );
}
