import { SkeletonBlock } from "@/components/ui/skeleton-block";

export default function ProcurementLoading() {
  return (
    <div className="p-6">
      <SkeletonBlock rows={5} />
    </div>
  );
}
