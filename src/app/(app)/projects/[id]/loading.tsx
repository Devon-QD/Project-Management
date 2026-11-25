import { SkeletonBlock } from "@/components/ui/skeleton-block";

export default function ProjectSegmentLoading() {
  return (
    <div className="p-6">
      <SkeletonBlock rows={4} />
    </div>
  );
}
