import { SkeletonBlock } from "@/components/ui/skeleton-block";

export default function ImportExportCentreLoading() {
  return (
    <div className="p-6">
      <SkeletonBlock rows={6} />
    </div>
  );
}
