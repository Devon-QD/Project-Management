import type { MentionSourceType } from "@/modules/mentions/store";

/** Where a mention was written, and its deep link (pure; no server imports). */
export const SOURCE_LABELS: Record<MentionSourceType, string> = {
  task: "task",
  task_comment: "a comment on",
  rfi: "RFI",
  meeting: "meeting",
  daily_log: "daily log",
  announcement: "announcement",
  drawing_pin: "markup",
  report: "project report",
  handover_note: "a handover note on",
};

/** "a comment on task “Pour slab”" / "RFI “RFI-003 Rebar”". */
export function describeMentionSource(
  sourceType: MentionSourceType,
  label: string
) {
  if (sourceType === "task_comment") return `a comment on task “${label}”`;
  if (sourceType === "handover_note") return `a handover note on “${label}”`;
  return `${SOURCE_LABELS[sourceType]} “${label}”`;
}

export function mentionHref(input: {
  source_type: MentionSourceType;
  source_id: string;
  project_id: string | null;
  parent_id?: string | null;
}) {
  const p = input.project_id ? `/projects/${input.project_id}` : "";
  const hl = (id: string) => `highlight=${encodeURIComponent(id)}`;
  switch (input.source_type) {
    case "task":
      return `${p}/tasks?task=${input.source_id}&${hl("task-description")}`;
    case "task_comment":
      return `${p}/tasks?task=${input.parent_id}&${hl(`comment-${input.source_id}`)}`;
    case "rfi":
      return `${p}/control?tab=rfis&${hl(`rfi-${input.source_id}`)}`;
    case "meeting":
      return `${p}/control?tab=meetings&${hl(`meeting-${input.source_id}`)}`;
    case "drawing_pin":
      return `${p}/control?tab=markups&${hl(`pin-${input.source_id}`)}`;
    case "daily_log":
      return `${p}/field/daily-logs?${hl(`log-${input.source_id}`)}`;
    case "report":
      return `${p}/reports?run=${input.source_id}&${hl(`report-text-${input.source_id}`)}`;
    case "announcement":
      return `/announcements?${hl(`announcement-${input.source_id}`)}`;
    case "handover_note":
      // The card sits on every project tab; Overview is the landing one.
      return `${p}?${hl(`handover-${input.source_id}`)}`;
  }
}
