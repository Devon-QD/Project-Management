import "server-only";

import { listLocalUsers } from "@/lib/auth/local-users";
import type { SessionPayload } from "@/lib/auth/session";
import { queueEmail } from "@/lib/email/send";
import { resolveChannels } from "@/modules/notifications/rules";
import { pushNotification } from "@/modules/notifications/store";
import type { Task } from "@/modules/tasks/store";
import { listProjectMembers } from "@/modules/projects/store";

/** Notify project members on task update (rules + prefs). */
export async function notifyTaskUpdated(input: {
  org_id: string;
  project_id: string;
  task: Task;
  actor: SessionPayload;
}) {
  const members = listProjectMembers(input.project_id);
  const recipients = members
    .map((m) => listLocalUsers().find((u) => u.id === m.user_id))
    .filter(Boolean)
    .filter((u) => u && u.id !== input.actor.sub);

  for (const user of recipients) {
    if (!user) continue;
    const channels = resolveChannels("task.updated", user.id);
    pushNotification({
      org_id: input.org_id,
      user_id: user.id,
      title: `Task updated: ${input.task.title}`,
      body: `${input.actor.full_name} set status to ${input.task.status}`,
      event_key: "task.updated",
      project_id: input.project_id,
      entity_type: "task",
      entity_id: input.task.id,
      channels,
    });

    if (channels.includes("email")) {
      await queueEmail({
        org_id: input.org_id,
        to_email: user.email,
        to_name: user.full_name,
        subject: `[PM-TU] Task updated: ${input.task.title}`,
        html: `<p><strong>${input.actor.full_name}</strong> updated <em>${input.task.title}</em> to <strong>${input.task.status}</strong>.</p>`,
        template_key: "task_updated",
        meta: { task_id: input.task.id },
      });
    }
  }
}
