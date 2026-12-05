/**
 * Who gets a talk push on their live stream (1.20.0). No "server-only"
 * marker so unit tests can load it; the stream route is its only caller.
 */
import type { SessionPayload } from "@/lib/auth/session";
import type { TalkMessage, TalkPush } from "@/lib/live/talk-types";
import { canViewProject } from "@/lib/permissions/project-acl";

type Viewer = Pick<SessionPayload, "sub" | "org_id" | "role_id" | "role_name"> &
  Partial<Pick<SessionPayload, "role_ids" | "role_names">>;

/**
 * Personal pushes go only to the people named. Task pushes go to everyone in
 * the org who can open the project (any of them may have the task open),
 * the same rule as live events. The browser learns only whether it is for
 * them, never who else it is for.
 */
export function talkForViewer(
  viewer: Viewer,
  push: TalkPush,
  canView: (viewer: Viewer, projectId: string) => boolean = (v, id) =>
    canViewProject(v as SessionPayload, id)
): TalkMessage | null {
  if (push.orgId && push.orgId !== viewer.org_id) return null;
  const forMe = push.userIds.includes(viewer.sub);
  if (push.scope === "personal") {
    if (!forMe) return null;
  } else if (push.projectId) {
    let visible = false;
    try {
      visible = canView(viewer, push.projectId);
    } catch {
      visible = false;
    }
    if (!visible) return null;
  } else {
    // A task push always names its project; without one, only its people.
    if (!forMe) return null;
  }
  return {
    kind: push.kind,
    projectId: push.scope === "personal" ? null : push.projectId,
    taskId: push.scope === "personal" ? null : push.taskId,
    actorId: push.actorId,
    forMe,
  };
}

/** The SSE chunk for one viewer, or null. */
export function talkChunk(viewer: Viewer, push: TalkPush): string | null {
  const msg = talkForViewer(viewer, push);
  return msg ? `event: talk\ndata: ${JSON.stringify(msg)}\n\n` : null;
}
