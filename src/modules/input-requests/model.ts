/**
 * "Flag blocker / Request input" (1.12.0): one person asks another project
 * member a short question about a task, with a deadline, optionally saying
 * the task is blocked until it is answered. Pure types and rules only, so
 * the drawer, the inbox and unit tests share them without a database.
 *
 * Lifecycle
 * ---------
 *   open ──answer──────▶ answered      (the person asked; answer is stored)
 *     ├──acknowledge───▶ acknowledged  (the person asked; seen, no reply)
 *     └──cancel────────▶ cancelled     (the asker, or someone who manages tasks)
 * Only open requests move. Every move is audited and the other side is told.
 *
 * Blocking requests and the at-risk flag
 * --------------------------------------
 * "This blocks the task" posts a Blocked status pulse through the 1.11.0
 * pulse flow (task_status_updates + tasks.at_risk, see tasks/activity.ts)
 * when the asker can edit the task. Answering does not post On track for
 * anyone: the asker is told and decides (the 1.11.0 rule that a pulse is a
 * person's own judgement).
 */

export const INPUT_REQUEST_STATUSES = [
  "open",
  "answered",
  "acknowledged",
  "cancelled",
] as const;
export type InputRequestStatus = (typeof INPUT_REQUEST_STATUSES)[number];

export const INPUT_REQUEST_STATUS_LABEL: Record<InputRequestStatus, string> = {
  open: "Waiting",
  answered: "Answered",
  acknowledged: "Acknowledged",
  cancelled: "Cancelled",
};

export const QUESTION_MAX = 500;
export const ANSWER_MAX = 2000;

export type InputRequest = {
  id: string;
  org_id: string;
  project_id: string;
  task_id: string;
  /** Who asked. */
  from_user_id: string;
  from_name: string;
  /** Who is asked (another project member). */
  to_user_id: string;
  to_name: string;
  question: string;
  /** YYYY-MM-DD (Trinidad and Tobago day); null = no deadline. */
  deadline: string | null;
  /** "This blocks the task". */
  blocking: boolean;
  status: InputRequestStatus;
  answer: string | null;
  /** The Blocked status pulse posted with the request, if any. */
  pulse_id: string | null;
  /** The addressee's "needs your input" notification. */
  notification_id: string | null;
  created_at: string;
  updated_at: string;
  answered_at: string | null;
  acknowledged_at: string | null;
  cancelled_at: string | null;
  cancelled_by_name: string | null;
};

export type InputRequestMove = "answer" | "acknowledge" | "cancel";

export function isInputRequestStatus(v: unknown): v is InputRequestStatus {
  return (
    typeof v === "string" &&
    (INPUT_REQUEST_STATUSES as readonly string[]).includes(v)
  );
}

/**
 * Why `actorId` may not make this move, in words, or null when allowed.
 * `canManage`: the actor may manage tasks on the project (may cancel
 * anyone's request, e.g. when the asker has left).
 */
export function inputRequestMoveRefusal(
  req: Pick<InputRequest, "status" | "from_user_id" | "to_user_id">,
  move: InputRequestMove,
  actorId: string,
  canManage = false
): string | null {
  if (req.status !== "open") {
    return `This request is already ${INPUT_REQUEST_STATUS_LABEL[req.status].toLowerCase()}.`;
  }
  if (move === "cancel") {
    if (req.from_user_id === actorId || canManage) return null;
    return "Only the person who asked can cancel this request.";
  }
  if (req.to_user_id !== actorId) {
    return "Only the person this request is addressed to can answer it.";
  }
  return null;
}

export function moveStatus(move: InputRequestMove): InputRequestStatus {
  return move === "answer"
    ? "answered"
    : move === "acknowledge"
      ? "acknowledged"
      : "cancelled";
}

/** /projects/…/tasks?task=…&highlight=request-… (the drawer jumps to it). */
export function inputRequestHref(
  r: Pick<InputRequest, "id" | "project_id" | "task_id">
) {
  const q = new URLSearchParams({ task: r.task_id, highlight: `request-${r.id}` });
  return `/projects/${r.project_id}/tasks?${q.toString()}`;
}

/** Status pulse text for a blocking request (the pulse summary limit is 280). */
export function blockedPulseSummary(
  toName: string,
  question: string,
  max = 280
): string {
  const text = `Waiting on ${toName}: ${question.replace(/\s+/g, " ").trim()}`;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** When the request last changed state (its place on the timeline). */
export function inputRequestLastActivity(
  r: Pick<
    InputRequest,
    "created_at" | "answered_at" | "acknowledged_at" | "cancelled_at"
  >
): string {
  return [r.created_at, r.answered_at, r.acknowledged_at, r.cancelled_at]
    .filter((x): x is string => Boolean(x))
    .reduce((a, b) => (b > a ? b : a));
}

function dayNum(iso: string) {
  const n = Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(n) ? Math.floor(n / 86_400_000) : Number.NaN;
}

/** Whole days from `todayIso` to `deadline` (negative = overdue), or null. */
export function daysUntil(
  deadline: string | null | undefined,
  todayIso: string
): number | null {
  if (!deadline) return null;
  const d = dayNum(deadline);
  const t = dayNum(todayIso);
  if (!Number.isFinite(d) || !Number.isFinite(t)) return null;
  return d - t;
}

/** "Due today", "Due tomorrow", "Due in 3 days", "2 days overdue". */
export function deadlineLabel(
  deadline: string | null | undefined,
  todayIso: string
): string | null {
  const n = daysUntil(deadline, todayIso);
  if (n === null) return null;
  if (n < 0) return `${-n} day${n === -1 ? "" : "s"} overdue`;
  if (n === 0) return "Due today";
  if (n === 1) return "Due tomorrow";
  return `Due in ${n} days`;
}

/** Open requests on a task, blockers and the soonest deadline first. */
export function openRequestsFirst(rows: InputRequest[]): InputRequest[] {
  return rows
    .filter((r) => r.status === "open")
    .sort(
      (a, b) =>
        Number(b.blocking) - Number(a.blocking) ||
        (a.deadline ?? "9999").localeCompare(b.deadline ?? "9999") ||
        a.created_at.localeCompare(b.created_at)
    );
}
