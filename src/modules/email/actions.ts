"use server";

import { z } from "zod";

import { requirePermission } from "@/lib/permissions/check";
import {
  getEmailSettings,
  listEmailMessages,
  updateEmailSettings,
} from "@/lib/email/store";
import { processEmailMessage, queueEmail } from "@/lib/email/send";
import { renderTestEmail } from "@/lib/email/templates";
import { logAudit } from "@/lib/audit/log";
import { requireSession } from "@/modules/auth/actions";

const settingsSchema = z.object({
  provider: z.enum(["smtp", "resend", "stub"]),
  from_name: z.string().min(1).max(120),
  from_email: z.string().email(),
  reply_to: z.string().email().optional().or(z.literal("")),
  smtp_host: z.string().optional(),
  smtp_port: z.coerce.number().int().min(1).max(65535).optional(),
  smtp_username: z.string().optional(),
  smtp_password: z.string().optional(),
  resend_api_key: z.string().optional(),
  enabled: z.boolean().optional(),
});

export async function getEmailSettingsAction() {
  const session = await requireSession();
  await requirePermission(session, "email_settings.manage");
  return getEmailSettings(session.org_id);
}

export async function saveEmailSettingsAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "email_settings.manage");

  const raw = {
    provider: String(formData.get("provider") ?? "stub"),
    from_name: String(formData.get("from_name") ?? ""),
    from_email: String(formData.get("from_email") ?? ""),
    reply_to: String(formData.get("reply_to") ?? ""),
    smtp_host: String(formData.get("smtp_host") ?? ""),
    smtp_port: formData.get("smtp_port") ?? 587,
    smtp_username: String(formData.get("smtp_username") ?? ""),
    smtp_password: String(formData.get("smtp_password") ?? ""),
    resend_api_key: String(formData.get("resend_api_key") ?? ""),
    enabled: formData.get("enabled") === "on",
  };

  const parsed = settingsSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Invalid" };
  }

  const data = parsed.data;
  const settings = updateEmailSettings(session.org_id, {
    provider: data.provider,
    from_name: data.from_name,
    from_email: data.from_email,
    reply_to: data.reply_to || null,
    smtp_host: data.smtp_host || null,
    smtp_port: data.smtp_port ?? 587,
    smtp_username: data.smtp_username || null,
    smtp_password: data.smtp_password || undefined,
    resend_api_key: data.resend_api_key || undefined,
    enabled: data.enabled ?? true,
  });

  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "email_settings",
    entity_label: settings.provider,
    after_data: {
      provider: settings.provider,
      from_email: settings.from_email,
      enabled: settings.enabled,
    },
  });

  return { ok: true as const, settings };
}

export async function sendTestEmailAction(toEmail: string) {
  const session = await requireSession();
  await requirePermission(session, "email_settings.manage");

  const email = z.string().email().parse(toEmail);
  const { html, subject } = await renderTestEmail({ orgName: "PM-TU Demo" });
  const queued = await queueEmail({
    org_id: session.org_id,
    to_email: email,
    to_name: session.full_name,
    subject,
    html,
    template_key: "test",
    created_by: session.sub,
  });
  const result = await processEmailMessage(queued.id);
  return {
    ok: result.ok,
    message: result.message,
    error: result.ok ? null : result.error ?? result.message?.last_error,
  };
}

export async function listEmailMessagesAction() {
  const session = await requireSession();
  await requirePermission(session, "email_settings.manage");
  return listEmailMessages(session.org_id, 50);
}
