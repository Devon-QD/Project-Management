export function liveTaskStamp(
  tasks: {
    id: string;
    version: number;
    updated_at?: string | null;
    start_date?: string | null;
    end_date?: string | null;
  }[]
) {
  return tasks
    .map(
      (t) =>
        `${t.id}:${t.version}:${t.updated_at ?? ""}:${t.start_date ?? ""}:${t.end_date ?? ""}`
    )
    .join("|");
}
