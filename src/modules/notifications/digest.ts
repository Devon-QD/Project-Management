/**
 * Notification digest email (1.54.0). The Digest setting (Off / Daily /
 * Weekly) existed since Phase 1 but nothing sent it. Now, from 07:00 AST,
 * each person whose setting is on gets one email listing the task changes on
 * their projects that they have not read and were not already emailed about
 * (progress, date moves, completions, and flags that landed in quiet hours).
 * Idempotent per person per day: `last_digest_at` moves on every run.
 *
 * No "server-only" marker so unit tests can load it.
 */
import { listLocalUsers } from "@/lib/auth/local-users";
import { publicAppUrl } from "@/lib/install/config";
import { tzDateIso } from "@/lib/schedule/progress";
import { getPrefs, savePrefs } from "@/modules/notifications/rules";
import { listAllNotificationsRaw, type AppNotification } from "@/modules/notifications/store";
import { isTaskChangeEvent } from "@/modules/notifications/task-change-model";
import { getProject } from "@/modules/projects/store";

/** Notifications, prefs and projects the digest reads. */
export const DIGEST_COLLECTIONS = ["notifications", "user_notification_prefs", "projects", "users"] as const;

const MAX_LINES_PER_PROJECT = 25;

export type DigestResult = { users: number; emails: number; skipped: number };

function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

/** Monday in the app time zone (weekly digests go out then). */
function isMonday(at: Date) {
  return new Date(`${tzDateIso(at)}T12:00:00Z`).getUTCDay() === 1;
}

export function digestDue(
  prefs: { digest: string; email_enabled: boolean; last_digest_at?: string | null },
  at = new Date()
): boolean {
  if (!prefs.email_enabled || prefs.digest === "off") return false;
  const last = prefs.last_digest_at ?? null;
  if (last && tzDateIso(last) === tzDateIso(at)) return false;
  if (prefs.digest === "weekly") {
    if (!isMonday(at)) return false;
    if (last && at.getTime() - Date.parse(last) < 6 * 86_400_000) return false;
  }
  return true;
}

/** What goes in this person's digest: unread, not emailed, newer than the last one. */
export function digestItems(
  userId: string,
  rows: readonly AppNotification[],
  sinceIso: string
): AppNotification[] {
  return rows.filter(
    (n) =>
      n.user_id === userId &&
      !n.read_at &&
      n.created_at > sinceIso &&
      isTaskChangeEvent(n.event_key) &&
      n.meta?.emailed !== true
  );
}

export function digestHtml(name: string, items: AppNotification[], base: string): string {
  const byProject = new Map<string, AppNotification[]>();
  for (const n of items) {
    const key = n.project_id ?? "";
    byProject.set(key, [...(byProject.get(key) ?? []), n]);
  }
  const sections: string[] = [];
  for (const [projectId, rows] of byProject) {
    const p = projectId ? getProject(projectId) : null;
    const label = p ? `${p.code ? `${p.code} · ` : ""}${p.name}` : "Projects";
    const shown = rows.slice(-MAX_LINES_PER_PROJECT).reverse();
    const more = rows.length - shown.length;
    const lines = shown
      .map((n) => {
        const href = n.href ? (n.href.startsWith("http") ? n.href : `${base}${n.href}`) : null;
        const title = href ? `<a href="${esc(href)}">${esc(n.title)}</a>` : esc(n.title);
        return `<li>${title}${n.body ? `<br><span style="color:#555">${esc(n.body)}</span>` : ""}</li>`;
      })
      .join("");
    sections.push(
      `<h3 style="margin:16px 0 4px">${esc(label)}</h3><ul style="padding-left:18px;margin:0">${lines}</ul>${
        more > 0 ? `<p style="color:#555">…and ${more} more in the app.</p>` : ""
      }`
    );
  }
  return `<p>Hi ${esc(name.split(" ")[0] || name)},</p><p>Here is what your project teams changed that you have not seen yet.</p>${sections.join(
    ""
  )}<p style="color:#777;font-size:12px">Change how often this comes in Account → Notifications.</p>`;
}

export async function runNotificationDigest(at = new Date()): Promise<DigestResult> {
  const result: DigestResult = { users: 0, emails: 0, skipped: 0 };
  const rows = listAllNotificationsRaw();
  const base = publicAppUrl();
  for (const user of listLocalUsers()) {
    if (user.status !== "active" || !user.email) continue;
    const prefs = getPrefs(user.id);
    if (!digestDue(prefs, at)) continue;
    result.users += 1;
    const window = prefs.digest === "weekly" ? 7 : 1;
    const since =
      prefs.last_digest_at ?? new Date(at.getTime() - window * 86_400_000).toISOString();
    const items = digestItems(user.id, rows, since);
    savePrefs(user.id, { last_digest_at: at.toISOString() });
    if (!items.length) {
      result.skipped += 1;
      continue;
    }
    const projects = new Set(items.map((n) => n.project_id)).size;
    // Loaded on use: the mailer is server-only.
    const { queueEmail } = await import("@/lib/email/send");
    await queueEmail({
      org_id: user.org_id,
      to_email: user.email,
      to_name: user.full_name,
      subject: `${prefs.digest === "weekly" ? "Weekly" : "Daily"} digest: ${items.length} change${
        items.length === 1 ? "" : "s"
      } on ${projects} project${projects === 1 ? "" : "s"}`,
      html: digestHtml(user.full_name, items, base),
      template_key: "notification_digest",
      meta: { count: items.length },
    });
    result.emails += 1;
  }
  return result;
}
