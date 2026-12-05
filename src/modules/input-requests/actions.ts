"use server";

import { z } from "zod";

import { canViewProject } from "@/lib/permissions/project-acl";
import {
  flushPersistence,
  reloadSqlCollections,
} from "@/lib/persistence/sync";
import { requireSession } from "@/modules/auth/actions";
import { ANSWER_MAX, QUESTION_MAX } from "@/modules/input-requests/model";
import {
  INPUT_REQUEST_COLLECTIONS,
  createInputRequest,
  moveRequest,
} from "@/modules/input-requests/service";
import { mentionableUsersForProject } from "@/modules/mentions/scope";
import { getTask } from "@/modules/tasks/store";

async function reload() {
  await reloadSqlCollections(new Set(INPUT_REQUEST_COLLECTIONS), {
    force: true,
  });
}

/** People who can be asked on this task's project (team + org Admins, not you). */
export async function listRequestRecipientsAction(taskId: string) {
  const session = await requireSession();
  await reloadSqlCollections(new Set(["tasks", "project_members", "users"]), {
    force: true,
  });
  const task = getTask(String(taskId ?? ""));
  if (!task || !canViewProject(session, task.project_id)) return [];
  return mentionableUsersForProject(task.project_id, session.org_id)
    .filter((p) => p.id !== session.sub)
    .map((p) => ({ id: p.id, name: p.name, role: p.role, member: p.member }));
}

const createSchema = z.object({
  taskId: z.string().uuid(),
  version: z.number().int().nonnegative(),
  toUserId: z.string().min(1).max(64),
  question: z
    .string()
    .trim()
    .min(1, "Write a short question.")
    .max(QUESTION_MAX, `Keep the question to ${QUESTION_MAX} characters.`),
  deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a deadline."),
  blocking: z.boolean(),
});

/**
 * Flag blocker / Request input from the task drawer. A blocker also posts a
 * Blocked status pulse when you can edit the task (tasks.at_risk follows it).
 */
export async function createInputRequestAction(input: {
  taskId: string;
  version: number;
  toUserId: string;
  question: string;
  deadline: string;
  blocking: boolean;
}) {
  const session = await requireSession();
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false as const,
      error: "invalid" as const,
      message: parsed.error.issues[0]?.message ?? "Invalid request.",
    };
  }
  await reload();
  const res = await createInputRequest(session, parsed.data);
  if (res.ok) await flushPersistence(null);
  return res;
}

const moveSchema = z.object({
  requestId: z.string().uuid(),
  answer: z
    .string()
    .trim()
    .min(1, "Write an answer.")
    .max(ANSWER_MAX, `Keep the answer to ${ANSWER_MAX} characters.`)
    .optional(),
});

async function move(
  requestId: string,
  kind: "answer" | "acknowledge" | "cancel",
  answer?: string
) {
  const session = await requireSession();
  const parsed = moveSchema.safeParse({ requestId, answer });
  if (!parsed.success) {
    return {
      ok: false as const,
      error: "invalid" as const,
      message: parsed.error.issues[0]?.message ?? "Invalid request.",
    };
  }
  await reload();
  const res = await moveRequest(session, parsed.data.requestId, kind, parsed.data.answer);
  if (res.ok) await flushPersistence(null);
  return res;
}

/** The person asked answers: status answered, the asker is told. */
export async function answerInputRequestAction(input: {
  requestId: string;
  answer: string;
}) {
  return move(input.requestId, "answer", String(input.answer ?? ""));
}

/** The person asked has seen it and needs no reply. */
export async function acknowledgeInputRequestAction(requestId: string) {
  return move(requestId, "acknowledge");
}

/** The asker (or someone who manages tasks) withdraws the request. */
export async function cancelInputRequestAction(requestId: string) {
  return move(requestId, "cancel");
}
