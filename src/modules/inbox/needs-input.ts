/**
 * Inbox → "Needs my input" (1.12.0). One list of what is waiting on the
 * signed-in person, whatever it came from:
 *   - unread @mentions;
 *   - open input requests addressed to them (blockers stand out);
 *   - approvals their role can decide that are due soon or overdue;
 *   - tasks whose ball is explicitly in their court;
 *   - their open tasks whose deadline (1.15) is 5 working days away or less,
 *     or has passed (1.19.1).
 * Overdue first, then by deadline; things with no deadline last, newest
 * first. Pure functions only: the server loader (needs-input-server.ts)
 * resolves names, permissions and links, and unit tests need no database.
 */
import type { ResolvedDeadline } from "@/lib/schedule/deadline";
import { countWorkingDays, type WorkCalendar } from "@/lib/working-days";
import {
  daysUntil,
  deadlineLabel,
  type InputRequest,
} from "@/modules/input-requests/model";

export const NEEDS_INPUT_KINDS = ["request", "mention", "approval", "ball", "deadline"] as const;
export type NeedsInputKind = (typeof NEEDS_INPUT_KINDS)[number];

export const NEEDS_INPUT_KIND_LABEL: Record<NeedsInputKind, string> = {
  request: "Input request",
  mention: "Mention",
  approval: "Approval",
  ball: "Ball in court",
  deadline: "Deadline",
};

/** A task deadline this many working days away, or fewer, shows (1.19.1). */
export const NEEDS_INPUT_DEADLINE_WORKING_DAYS = 5;

/** Same window as task "due soon" (tasks/overdue.ts DUE_SOON_DAYS). */
export const NEEDS_INPUT_DUE_SOON_DAYS = 3;

const DAY_MS = 86_400_000;
/** Trinidad and Tobago is UTC−4 all year (no daylight saving). */
const TT_END_OF_DAY = "T23:59:59.999-04:00";

export type DueState = "overdue" | "due_soon" | "later" | "none";

export type NeedsInputItem = {
  /** "kind:id", unique in the list. */
  key: string;
  kind: NeedsInputKind;
  /** Mention id, request id, approval id or task id (ball, deadline). */
  id: string;
  title: string;
  /** Mention snippet (may hold @tokens), question, approval summary… */
  body: string;
  /** Who it comes from, when someone asked. */
  actor: { id: string | null; name: string } | null;
  projectId: string | null;
  projectLabel: string | null;
  taskId: string | null;
  taskTitle: string | null;
  href: string | null;
  /** YYYY-MM-DD (requests, tasks) or an ISO time (approvals). */
  deadline: string | null;
  /** Deadline as epoch ms (a date counts to the end of that day). */
  dueMs: number | null;
  due: DueState;
  dueLabel: string | null;
  blocking: boolean;
  createdAt: string;
  /** Quick reply is offered (and what the button says). */
  canReply: boolean;
  replyLabel: string | null;
  canAcknowledge: boolean;
  /** For approvals / ball in court: what an acknowledgement records. */
  stamp: string | null;
};

// ---------------------------------------------------------------- due

/** Epoch ms of a deadline: a date counts until the end of that TT day. */
export function deadlineMs(deadline: string | null | undefined): number | null {
  if (!deadline) return null;
  const s = String(deadline);
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(s)
    ? Date.parse(`${s}${TT_END_OF_DAY}`)
    : Date.parse(s);
  return Number.isFinite(ms) ? ms : null;
}

/** Due state of a date deadline ("YYYY-MM-DD") against today's TT date. */
export function dateDueState(deadline: string | null | undefined, todayIso: string): DueState {
  const n = daysUntil(deadline, todayIso);
  if (n === null) return "none";
  if (n < 0) return "overdue";
  return n <= NEEDS_INPUT_DUE_SOON_DAYS ? "due_soon" : "later";
}

/** Due state of a timestamp deadline (approvals) against now. */
export function timeDueState(dueAt: string | null | undefined, nowMs: number): DueState {
  const ms = deadlineMs(dueAt);
  if (ms === null) return "none";
  if (ms <= nowMs) return "overdue";
  return ms - nowMs <= NEEDS_INPUT_DUE_SOON_DAYS * DAY_MS ? "due_soon" : "later";
}

/** "Overdue by 5 h", "2 days overdue", "Due in 20 h", "Due in 2 days". */
export function timeDueLabel(dueAt: string | null | undefined, nowMs: number): string | null {
  const ms = deadlineMs(dueAt);
  if (ms === null) return null;
  const diff = ms - nowMs;
  const hours = Math.round(Math.abs(diff) / 3_600_000);
  const days = Math.floor(Math.abs(diff) / DAY_MS);
  if (diff <= 0) {
    return days >= 1 ? `${days} day${days === 1 ? "" : "s"} overdue` : `Overdue by ${Math.max(1, hours)} h`;
  }
  return days >= 1 ? `Due in ${days} day${days === 1 ? "" : "s"}` : `Due in ${Math.max(1, hours)} h`;
}

// ---------------------------------------------------------------- selection

export type MentionLike = {
  id: string;
  mentioned_user_id: string;
  read_at: string | null;
};

/** Unread mentions of this person. */
export function selectUnreadMentions<T extends MentionLike>(rows: T[], userId: string): T[] {
  return rows.filter((m) => m.mentioned_user_id === userId && !m.read_at);
}

/** Open requests addressed to this person. */
export function selectOpenRequests(rows: InputRequest[], userId: string): InputRequest[] {
  return rows.filter((r) => r.to_user_id === userId && r.status === "open");
}

export type ApprovalLike = {
  id: string;
  status: string;
  assignee_role: string;
  due_at: string;
};

/** Pending or escalated (the 48h job hands those to Admin). */
const DECIDABLE_APPROVAL = new Set(["pending", "escalated"]);

/**
 * Approvals waiting on one of this person's roles (as My Work counts them)
 * that are due soon or overdue. The loader also checks the amount limit.
 */
export function selectDueApprovals<T extends ApprovalLike>(
  rows: T[],
  roleNames: string[],
  nowMs: number
): T[] {
  const roles = new Set(roleNames.filter(Boolean));
  return rows.filter((a) => {
    if (!DECIDABLE_APPROVAL.has(a.status) || !roles.has(a.assignee_role)) return false;
    const due = timeDueState(a.due_at, nowMs);
    return due === "overdue" || due === "due_soon";
  });
}

export type BallTaskLike = {
  id: string;
  ball_in_court_id?: string | null;
  status: string;
  progress: number;
  deleted_at?: string | null;
  version: number;
};

/**
 * Open tasks whose ball was explicitly put in this person's court (the
 * assignee fallback is everyone's own task list, so it is not "input").
 */
export function selectBallInCourt<T extends BallTaskLike>(rows: T[], userId: string): T[] {
  return rows.filter(
    (t) =>
      !t.deleted_at &&
      t.ball_in_court_id === userId &&
      t.status !== "done" &&
      t.progress < 100
  );
}

const CLOSED_TASK = new Set(["done", "cancelled", "na"]);

export type AssignedTaskLike = BallTaskLike & { assignee_id?: string | null };

/** This person's open tasks (the loader keeps those with a near deadline). */
export function selectMyOpenTasks<T extends AssignedTaskLike>(rows: T[], userId: string): T[] {
  return rows.filter(
    (t) =>
      !t.deleted_at &&
      t.assignee_id === userId &&
      !CLOSED_TASK.has(t.status) &&
      t.progress < 100
  );
}

function nextIsoDay(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export type DeadlineWindow = {
  due: Extract<DueState, "overdue" | "due_soon">;
  /** Working days to go, or (passed) working days since. */
  workingDays: number;
  label: string;
};

/**
 * Where an open task's deadline sits against today, in working days on the
 * task's calendar: passed (overdue), or at most
 * NEEDS_INPUT_DEADLINE_WORKING_DAYS away. Further off: null (not listed).
 */
export function deadlineWindow(
  deadline: string,
  todayIso: string,
  calendar?: WorkCalendar | null
): DeadlineWindow | null {
  const d = deadline.slice(0, 10);
  if (d < todayIso) {
    const n = Math.max(1, countWorkingDays(nextIsoDay(d), todayIso, calendar));
    return {
      due: "overdue",
      workingDays: n,
      label: `Deadline passed ${n} working day${n === 1 ? "" : "s"} ago`,
    };
  }
  if (d === todayIso) return { due: "due_soon", workingDays: 0, label: "Deadline today" };
  const n = countWorkingDays(nextIsoDay(todayIso), d, calendar);
  if (n > NEEDS_INPUT_DEADLINE_WORKING_DAYS) return null;
  return {
    due: "due_soon",
    workingDays: n,
    label:
      n === 0
        ? "Deadline before the next working day"
        : `Deadline in ${n} working day${n === 1 ? "" : "s"}`,
  };
}

// ---------------------------------------------------------------- acknowledgements

/**
 * What an approval looked like when acknowledged: it comes back when it
 * escalates, moves to another role or falls overdue.
 */
export function approvalAckStamp(a: ApprovalLike, nowMs: number): string {
  const overdue = timeDueState(a.due_at, nowMs) === "overdue";
  return `${a.status}|${a.assignee_role}|${overdue ? "overdue" : "due"}`;
}

/** A ball-in-court task comes back when it is edited or the ball moves. */
export function ballAckStamp(t: Pick<BallTaskLike, "ball_in_court_id" | "version">): string {
  return `${t.ball_in_court_id ?? ""}|v${t.version}`;
}

/**
 * A deadline item comes back when the deadline or the planned finish moves,
 * or when the deadline passes.
 */
export function deadlineAckStamp(
  deadline: string,
  due: DueState,
  finish: string | null | undefined
): string {
  return `${deadline}|${due === "overdue" ? "passed" : "due"}|${finish ?? ""}`;
}

/** inbox_acks.item_type for the kinds that are acknowledged there. */
export const ACK_ITEM_TYPE: Partial<Record<NeedsInputKind, "approval" | "task" | "task_deadline">> = {
  approval: "approval",
  ball: "task",
  deadline: "task_deadline",
};

/** Drop approvals, ball-in-court and deadline items acknowledged in their current state. */
export function withoutAcknowledged(
  items: NeedsInputItem[],
  acks: Map<string, string>
): NeedsInputItem[] {
  return items.filter((i) => {
    const type = ACK_ITEM_TYPE[i.kind];
    if (!type) return true;
    const stamp = acks.get(`${type}:${i.id}`);
    return !stamp || stamp !== i.stamp;
  });
}

// ---------------------------------------------------------------- items

type Common = Pick<
  NeedsInputItem,
  "projectId" | "projectLabel" | "taskId" | "taskTitle" | "href"
>;

export function requestItem(
  r: InputRequest,
  ctx: Common & { todayIso: string; fromName?: string | null }
): NeedsInputItem {
  const from = ctx.fromName ?? r.from_name;
  return {
    key: `request:${r.id}`,
    kind: "request",
    id: r.id,
    title: r.blocking
      ? `${from} is blocked until you answer`
      : `${from} needs your input`,
    body: r.question,
    actor: { id: r.from_user_id, name: from },
    projectId: ctx.projectId,
    projectLabel: ctx.projectLabel,
    taskId: ctx.taskId,
    taskTitle: ctx.taskTitle,
    href: ctx.href,
    deadline: r.deadline,
    dueMs: deadlineMs(r.deadline),
    due: dateDueState(r.deadline, ctx.todayIso),
    dueLabel: deadlineLabel(r.deadline, ctx.todayIso),
    blocking: r.blocking,
    createdAt: r.created_at,
    canReply: true,
    replyLabel: "Answer",
    canAcknowledge: true,
    stamp: null,
  };
}

export function mentionItem(
  m: MentionLike & { snippet: string; created_at: string; author_id: string },
  ctx: Common & {
    authorName: string;
    where: string;
    /** Quick reply posts a comment on the task (task / comment mentions). */
    canReply: boolean;
  }
): NeedsInputItem {
  return {
    key: `mention:${m.id}`,
    kind: "mention",
    id: m.id,
    title: `${ctx.authorName} mentioned you in ${ctx.where}`,
    body: m.snippet,
    actor: { id: m.author_id, name: ctx.authorName },
    projectId: ctx.projectId,
    projectLabel: ctx.projectLabel,
    taskId: ctx.taskId,
    taskTitle: ctx.taskTitle,
    href: ctx.href,
    deadline: null,
    dueMs: null,
    due: "none",
    dueLabel: null,
    blocking: false,
    createdAt: m.created_at,
    canReply: ctx.canReply,
    replyLabel: ctx.canReply ? "Reply" : null,
    canAcknowledge: true,
    stamp: null,
  };
}

export function approvalItem(
  a: ApprovalLike & { amount_base: number },
  ctx: Common & {
    nowMs: number;
    poNumber: string | null;
    amountLabel: string;
    createdAt: string;
  }
): NeedsInputItem {
  return {
    key: `approval:${a.id}`,
    kind: "approval",
    id: a.id,
    title: `${ctx.poNumber ?? "Purchase order"} is waiting for your approval`,
    body: `${ctx.amountLabel} · ${a.assignee_role}${a.status === "escalated" ? " · escalated" : ""}`,
    actor: null,
    projectId: ctx.projectId,
    projectLabel: ctx.projectLabel,
    taskId: null,
    taskTitle: null,
    href: ctx.href,
    deadline: a.due_at,
    dueMs: deadlineMs(a.due_at),
    due: timeDueState(a.due_at, ctx.nowMs),
    dueLabel: timeDueLabel(a.due_at, ctx.nowMs),
    blocking: false,
    createdAt: ctx.createdAt,
    canReply: false,
    replyLabel: null,
    canAcknowledge: true,
    stamp: approvalAckStamp(a, ctx.nowMs),
  };
}

export function ballItem(
  t: BallTaskLike & { title: string; end_date?: string | null; updated_at?: string | null },
  ctx: Common & {
    todayIso: string;
    assigneeName: string | null;
    canReply: boolean;
  }
): NeedsInputItem {
  return {
    key: `ball:${t.id}`,
    kind: "ball",
    id: t.id,
    title: `The ball is in your court: “${t.title}”`,
    body: ctx.assigneeName ? `Assignee: ${ctx.assigneeName}` : "No assignee",
    actor: null,
    projectId: ctx.projectId,
    projectLabel: ctx.projectLabel,
    taskId: t.id,
    taskTitle: t.title,
    href: ctx.href,
    deadline: t.end_date ?? null,
    dueMs: deadlineMs(t.end_date ?? null),
    due: dateDueState(t.end_date ?? null, ctx.todayIso),
    dueLabel: deadlineLabel(t.end_date ?? null, ctx.todayIso),
    blocking: false,
    createdAt: t.updated_at || "",
    canReply: ctx.canReply,
    replyLabel: ctx.canReply ? "Comment" : null,
    canAcknowledge: true,
    stamp: ballAckStamp(t),
  };
}

export function deadlineItem(
  t: AssignedTaskLike & { title: string; end_date?: string | null; updated_at?: string | null },
  ctx: Common & {
    deadline: ResolvedDeadline;
    window: DeadlineWindow;
    /** deadlineStatus text, e.g. "Finishes 3 working days after its deadline". */
    statusText: string | null;
    canReply: boolean;
  }
): NeedsInputItem {
  const passed = ctx.window.due === "overdue";
  const parts = [
    ctx.statusText,
    ctx.deadline.source === "contract" ? "Deadline from the contract" : null,
  ].filter(Boolean);
  return {
    key: `deadline:${t.id}`,
    kind: "deadline",
    id: t.id,
    title: passed
      ? `Deadline passed: “${t.title}”`
      : `Deadline coming up: “${t.title}”`,
    body: parts.join(" · ") || `Deadline ${ctx.deadline.date}`,
    actor: null,
    projectId: ctx.projectId,
    projectLabel: ctx.projectLabel,
    taskId: t.id,
    taskTitle: t.title,
    href: ctx.href,
    deadline: ctx.deadline.date,
    dueMs: deadlineMs(ctx.deadline.date),
    due: ctx.window.due,
    dueLabel: ctx.window.label,
    blocking: false,
    createdAt: t.updated_at || "",
    canReply: ctx.canReply,
    replyLabel: ctx.canReply ? "Comment" : null,
    canAcknowledge: true,
    stamp: deadlineAckStamp(ctx.deadline.date, ctx.window.due, t.end_date),
  };
}

// ---------------------------------------------------------------- order

const DUE_RANK: Record<DueState, number> = {
  overdue: 0,
  due_soon: 1,
  later: 1,
  none: 2,
};

const KIND_RANK: Record<NeedsInputKind, number> = {
  request: 0,
  mention: 1,
  approval: 2,
  ball: 3,
  deadline: 4,
};

/**
 * Overdue first (most overdue at the top), then by deadline, then items with
 * no deadline, newest first. Same deadline: blockers, then requests,
 * mentions, approvals, ball in court, task deadlines.
 */
export function sortNeedsInput(items: NeedsInputItem[]): NeedsInputItem[] {
  return [...items].sort((a, b) => {
    const r = DUE_RANK[a.due] - DUE_RANK[b.due];
    if (r) return r;
    if (a.dueMs !== null && b.dueMs !== null && a.dueMs !== b.dueMs) {
      return a.dueMs - b.dueMs;
    }
    if (a.due === "none" && b.due === "none" && a.createdAt !== b.createdAt) {
      return b.createdAt.localeCompare(a.createdAt);
    }
    return (
      Number(b.blocking) - Number(a.blocking) ||
      KIND_RANK[a.kind] - KIND_RANK[b.kind] ||
      b.createdAt.localeCompare(a.createdAt) ||
      a.key.localeCompare(b.key)
    );
  });
}

export type NeedsInputSummary = {
  total: number;
  overdue: number;
  blockers: number;
  byKind: Record<NeedsInputKind, number>;
};

export function summarizeNeedsInput(items: NeedsInputItem[]): NeedsInputSummary {
  const byKind: Record<NeedsInputKind, number> = {
    request: 0,
    mention: 0,
    approval: 0,
    ball: 0,
    deadline: 0,
  };
  let overdue = 0;
  let blockers = 0;
  for (const i of items) {
    byKind[i.kind] += 1;
    if (i.due === "overdue") overdue += 1;
    if (i.blocking) blockers += 1;
  }
  return { total: items.length, overdue, blockers, byKind };
}

/** Badge text: 1…99, then "99+". */
export function badgeLabel(n: number): string | null {
  if (!n || n < 0) return null;
  return n > 99 ? "99+" : String(n);
}
