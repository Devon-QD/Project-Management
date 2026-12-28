import { formatDayMonth } from "@/lib/format";
import { isoDay, scheduleLeaves } from "@/lib/schedule/progress";
import type { Task } from "@/modules/tasks/store";

export type ProjectOutlook = {
  /** Where the schedule finishes now, and where the baseline did. */
  finish: string | null;
  planned: string | null;
  /** Finish minus planned finish in days; null without a baseline. */
  slipDays: number | null;
  tone: "good" | "slipping" | "late" | "none";
  headline: string;
};

const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
const last = (dates: (string | null | undefined)[]) =>
  dates.reduce<string | null>((m, d) => (d && (!m || d > m) ? d : m), null);

/** The project's finish in one sentence, for the top of its overview. */
export function projectOutlook(
  tasks: Task[],
  today: string,
  /** Work done and what the plan says, in %: dates alone can hide a stall. */
  work?: { done: number; planned: number | null }
): ProjectOutlook {
  const leaves = scheduleLeaves(tasks);
  const finish = last(leaves.map((t) => t.end_date));
  const planned = last(leaves.map((t) => t.baseline_due));
  if (!finish) {
    return { finish, planned, slipDays: null, tone: "none", headline: "No dates in the schedule yet" };
  }
  const on = formatDayMonth(finish);
  const slipDays = planned ? isoDay(finish) - isoDay(planned) : null;
  const base = { finish, planned, slipDays };
  if (leaves.every((t) => t.status === "done" || t.progress >= 100)) {
    return { ...base, tone: "good", headline: `Finished ${on}` };
  }
  const over = isoDay(today) - isoDay(finish);
  if (over > 0) {
    return { ...base, tone: "late", headline: `Was due to finish ${on}, ${days(over)} ago` };
  }
  if (slipDays && slipDays > 0) {
    return { ...base, tone: slipDays > 14 ? "late" : "slipping", headline: `Heading for ${on}, ${days(slipDays)} late` };
  }
  const behind = work?.planned == null ? 0 : work.planned - work.done;
  if (behind > 4) {
    return { ...base, tone: behind > 15 ? "late" : "slipping", headline: `Due ${on}, but work is behind plan` };
  }
  if (slipDays && slipDays < 0) {
    return { ...base, tone: "good", headline: `Heading for ${on}, ${days(-slipDays)} early` };
  }
  return { ...base, tone: "good", headline: slipDays === 0 ? `Heading for ${on}, on plan` : `Heading for ${on}` };
}

/** Why, in plain words: "83% should be done by now, 7% is. 8 tasks are late." */
export function outlookReason(k: {
  taskCount: number;
  pctComplete: number;
  planned: number | null;
  overdueCount: number;
  blockedCount: number;
}): string {
  if (!k.taskCount) return "No tasks yet.";
  const planned = k.planned == null ? null : Math.round(k.planned);
  const parts = [
    planned != null && planned - k.pctComplete > 4
      ? `${planned}% should be done by now, ${k.pctComplete}% is.`
      : "",
    k.overdueCount ? `${k.overdueCount} task${k.overdueCount === 1 ? " is" : "s are"} behind plan.` : "",
    k.blockedCount ? `${k.blockedCount} ${k.blockedCount === 1 ? "is" : "are"} blocked.` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" ") : "Nothing is late or blocked.";
}
