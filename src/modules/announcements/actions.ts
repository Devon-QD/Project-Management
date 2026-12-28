"use server";

import { z } from "zod";

import { queueEmail } from "@/lib/email/send";
import { listLocalUsers } from "@/lib/auth/local-users";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { processMentions } from "@/modules/mentions/service";
import {
  createAnnouncement,
  listAnnouncements,
} from "@/modules/announcements/store";
import { procurementKpis } from "@/modules/procurement/kpis";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { ensureProcurementDemoSeed } from "@/modules/procurement/store";
import { commitBeforeReply } from "@/lib/persistence/request";

export async function listAnnouncementsAction() {
  await requireSession();
  return listAnnouncements();
}

export async function createAnnouncementAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "settings.manage");
  const parsed = z
    .object({
      title: z.string().min(1),
      body: z.string().min(1),
      severity: z.enum(["info", "warning", "critical"]),
    })
    .safeParse({
      title: String(formData.get("title") ?? ""),
      body: String(formData.get("body") ?? ""),
      severity: String(formData.get("severity") ?? "info"),
    });
  if (!parsed.success) return { ok: false as const, error: "Invalid" };
  const row = createAnnouncement({
    org_id: session.org_id,
    created_by: session.sub,
    ...parsed.data,
  });
  await processMentions({
    session,
    source_type: "announcement",
    source_id: row.id,
    source_label: row.title,
    text: row.body,
    project_id: null,
  });
  await commitBeforeReply(session);
  return { ok: true as const, row };
}

export async function sendProcurementDigestAction() {
  const session = await requireSession();
  await requirePermission(session, "procurement.approve");
  ensureDemoSeed();
  ensureProcurementDemoSeed();
  const kpis = procurementKpis();
  const html = `<h1>EdgeProjects procurement digest</h1>
  <ul>
    <li>Open POs: ${kpis.openPoCount}</li>
    <li>Pending approvals: ${kpis.pendingApprovals}</li>
    <li>Late deliveries: ${kpis.lateDeliveries}</li>
    <li>On-time %: ${kpis.onTimePct}</li>
  </ul>`;
  const recipients = listLocalUsers().filter((u) =>
    ["Admin", "Project Manager", "Procurement Officer"].includes(u.role_name)
  );
  const queued = [];
  for (const u of recipients) {
    queued.push(
      await queueEmail({
        org_id: session.org_id,
        to_email: u.email,
        to_name: u.full_name,
        subject: "[EdgeProjects] Procurement digest",
        html,
        template_key: "procurement_digest",
      })
    );
  }
  return { ok: true as const, count: queued.length };
}
