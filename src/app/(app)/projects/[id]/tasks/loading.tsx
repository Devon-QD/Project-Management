import { TableSkeleton } from "@/components/ui/page-skeletons";

export default function TasksLoading() {
  return <TableSkeleton label="Loading tasks" rows={12} />;
}
