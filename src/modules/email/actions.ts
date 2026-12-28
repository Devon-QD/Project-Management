"use server";

import { z } from "zod";

import { requirePermission } from "@/lib/permissions/check";
import {
  emailSecretSource,
  getEmailSettings,
  listEmailMessages,
  updateEmailSettings,
  type EmailSecretSource,
} from "@/lib/email/store";
import { processEmailMessage, queueEmail } from "@/lib/email/send";
import { renderTestEmail } from "@/lib/email/templates";
import { logAudit } from "@/lib/audit/log";
import { requireSession } from "@/modules/auth/actions";
import { commitBeforeReply } from "@/lib/persistence/request";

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
  clear_smtp_password: z.boolean().optional(),
  clear_resend_api_key: z.boolean().optional(),
});

export type EmailSecretStatus = {
  smtp_password: EmailSecretSource;
  resend_api_key: EmailSecretSource;
};

function secretStatus(orgId: string): EmailSecretStatus {
  return {
    smtp_password: emailSecretSource(orgId, "smtp_password"),
    resend_api_key: emailSecretSource(orgId, "resend_api_key"),
  };
}

export async function getEmailSecretStatusAction() {
  const session = await requireSession();
  await requirePermission(session, "email_settings.manage");
  return secretStatus(session.org_id);
}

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
    clear_smtp_password: formData.get("clear_smtp_password") === "on",
    clear_resend_api_key: formData.get("clear_resend_api_key") === "on",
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
    clear_smtp_password: data.clear_smtp_password,
    clear_resend_api_key: data.clear_resend_api_key,
  }, session.full_name);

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
      smtp_password_set: settings.has_smtp_password,
      resend_api_key_set: settings.has_resend_api_key,
    },
  });

  await commitBeforeReply(session);
  return { ok: true as const, settings, secrets: secretStatus(session.org_id) };
}

export async function sendTestEmailAction(toEmail: string) {
  const session = await requireSession();
  await requirePermission(session, "email_settings.manage");

  const email = z.string().email().parse(toEmail);
  const { html, subject } = await renderTestEmail({ orgName: "EdgeProjects Demo" });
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
