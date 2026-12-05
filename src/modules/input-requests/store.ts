import { persistentArray, touch } from "@/lib/persistence/state";
import {
  moveStatus,
  type InputRequest,
  type InputRequestMove,
} from "@/modules/input-requests/model";

/** Rows of `input_requests` (1.12.0), SQL source of truth. */
function requests() {
  return persistentArray<InputRequest>("input_requests", () => []);
}

export function addInputRequest(input: {
  /** Chosen up front when a Blocked pulse is posted first and points here. */
  id?: string;
  task: { id: string; org_id: string; project_id: string };
  from: { id: string; name: string };
  to: { id: string; name: string };
  question: string;
  deadline: string | null;
  blocking: boolean;
  /** Restores keep the original state and times. */
  status?: InputRequest["status"];
  answer?: string | null;
  created_at?: string;
  answered_at?: string | null;
  acknowledged_at?: string | null;
  cancelled_at?: string | null;
  cancelled_by_name?: string | null;
}): InputRequest {
  const now = new Date().toISOString();
  const created = input.created_at ?? now;
  const row: InputRequest = {
    id: input.id ?? crypto.randomUUID(),
    org_id: input.task.org_id,
    project_id: input.task.project_id,
    task_id: input.task.id,
    from_user_id: input.from.id,
    from_name: input.from.name,
    to_user_id: input.to.id,
    to_name: input.to.name,
    question: input.question,
    deadline: input.deadline,
    blocking: input.blocking,
    status: input.status ?? "open",
    answer: input.answer ?? null,
    pulse_id: null,
    notification_id: null,
    created_at: created,
    updated_at: [
      created,
      input.answered_at,
      input.acknowledged_at,
      input.cancelled_at,
    ]
      .filter((x): x is string => Boolean(x))
      .reduce((a, b) => (b > a ? b : a)),
    answered_at: input.answered_at ?? null,
    acknowledged_at: input.acknowledged_at ?? null,
    cancelled_at: input.cancelled_at ?? null,
    cancelled_by_name: input.cancelled_by_name ?? null,
  };
  requests().push(row);
  touch("input_requests");
  return row;
}

export function getInputRequest(id: string): InputRequest | null {
  return requests().find((r) => r.id === id) ?? null;
}

/** Link the pulse / notification written alongside the request. */
export function linkInputRequest(
  id: string,
  patch: Partial<Pick<InputRequest, "pulse_id" | "notification_id">>
) {
  const row = requests().find((r) => r.id === id);
  if (!row) return null;
  if (patch.pulse_id !== undefined) row.pulse_id = patch.pulse_id;
  if (patch.notification_id !== undefined) {
    row.notification_id = patch.notification_id;
  }
  touch("input_requests");
  return row;
}

/**
 * Move an open request on (answer / acknowledge / cancel). Returns null when
 * it is missing; the caller checks who may move it (inputRequestMoveRefusal).
 */
export function moveInputRequest(
  id: string,
  move: InputRequestMove,
  opts: { answer?: string; actorName?: string; at?: string } = {}
): InputRequest | null {
  const row = requests().find((r) => r.id === id);
  if (!row) return null;
  const at = opts.at ?? new Date().toISOString();
  row.status = moveStatus(move);
  row.updated_at = at;
  if (move === "answer") {
    row.answer = opts.answer ?? "";
    row.answered_at = at;
  } else if (move === "acknowledge") {
    row.acknowledged_at = at;
  } else {
    row.cancelled_at = at;
    row.cancelled_by_name = opts.actorName ?? null;
  }
  touch("input_requests");
  return row;
}

/** Every request on a task, oldest first. */
export function listTaskInputRequests(taskId: string): InputRequest[] {
  return requests()
    .filter((r) => r.task_id === taskId)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

/** Every request on a project's tasks, oldest first (.pmtu backups). */
export function listProjectInputRequests(projectId: string): InputRequest[] {
  return requests()
    .filter((r) => r.project_id === projectId)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

/** Open requests addressed to someone (their "needs my input"). */
export function listOpenInputRequestsFor(userId: string): InputRequest[] {
  return requests().filter(
    (r) => r.to_user_id === userId && r.status === "open"
  );
}

/** Keep stored display names in step when an admin renames someone. */
export function renameUserInInputRequests(userId: string, fullName: string) {
  let touched = 0;
  for (const r of requests()) {
    let changed = false;
    if (r.from_user_id === userId && r.from_name !== fullName) {
      r.from_name = fullName;
      changed = true;
    }
    if (r.to_user_id === userId && r.to_name !== fullName) {
      r.to_name = fullName;
      changed = true;
    }
    if (changed) touched += 1;
  }
  if (touched) touch("input_requests");
  return touched;
}
