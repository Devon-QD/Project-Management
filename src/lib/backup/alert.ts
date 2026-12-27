import "server-only";

import { listLocalUsers } from "@/lib/auth/local-users";
import { readBackupStatus, type BackupStatus } from "@/lib/backup/status";
import { queueEmail } from "@/lib/email/send";
import { formatDate } from "@/lib/format";
import { pushNotification } from "@/modules/notifications/store";

export function backupSentence(b: BackupStatus): string {
  const last = b.lastOkAt
    ? `The last good backup was ${formatDate(b.lastOkAt, { withTime: true })}.`
    : "No good backup is recorded.";
  if (b.state === "ok") return last;
  if (b.state === "failed") return `The last backup failed${b.error ? `: ${b.error}` : ""}. ${last}`;
  if (b.state === "late") return `Last night's backup did not run. ${last}`;
  return "The server has not reported a backup to the app yet.";
}

/** Tell every Admin, once a day, while backups are failing or late. */
export async function runBackupCheck() {
  const status = readBackupStatus();
  // "unknown" shows on the Updates page; it is not a failure to email about.
  if (status.state === "ok" || status.state === "unknown") {
    return { state: status.state, told: 0 };
  }
  const body = backupSentence(status);
  const admins = listLocalUsers().filter(
    (u) => u.status === "active" && (u.role_names ?? [u.role_name]).includes("Admin")
  );
  for (const u of admins) {
    pushNotification({
      org_id: u.org_id,
      user_id: u.id,
      title: "Backups need attention",
      body,
      event_key: "backup.failed",
      project_id: null,
      entity_type: "backup",
      entity_id: "backup",
      href: "/settings/updates",
      channels: ["in_app", "email"],
    });
    await queueEmail({
      org_id: u.org_id,
      to_email: u.email,
      to_name: u.full_name,
      subject: "[EdgeProjects] Backups need attention",
      html: `<p>${body.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</p><p>Ask whoever runs the server to look at the backup log.</p>`,
      template_key: "backup_failed",
    });
  }
  return { state: status.state, told: admins.length };
}
