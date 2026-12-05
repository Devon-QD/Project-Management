import { SkeletonBlock } from "@/components/ui/skeleton-block";

export default function WorkloadLoading() {
  return (
    <div className="p-4" data-testid="workload-loading">
      <SkeletonBlock rows={8} />
    </div>
  );
}
