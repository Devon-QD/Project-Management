import { randomUUID } from "node:crypto";

import { DEMO_ORG_ID } from "@/lib/permissions";
import type {
  EmailMessage,
  EmailSettings,
  SendEmailInput,
} from "@/lib/email/types";

const settingsByOrg = new Map<string, EmailSettings>();
const messages: EmailMessage[] = [];

function defaultSettings(orgId: string): EmailSettings {
  return {
    org_id: orgId,
    provider: "stub",
    from_name: "PM-TU",
    from_email: "noreply@pm-tu.local",
    reply_to: null,
    smtp_host: process.env.EMAIL_SMTP_HOST ?? null,
    smtp_port: Number(process.env.EMAIL_SMTP_PORT ?? 587),
    smtp_username: process.env.EMAIL_SMTP_USER ?? null,
    has_smtp_password: Boolean(process.env.EMAIL_SMTP_PASSWORD),
    has_resend_api_key: Boolean(process.env.RESEND_API_KEY),
    fallback_provider: null,
    enabled: true,
  };
}

export function getEmailSettings(orgId: string = DEMO_ORG_ID): EmailSettings {
  if (!settingsByOrg.has(orgId)) {
    settingsByOrg.set(orgId, defaultSettings(orgId));
  }
  return { ...settingsByOrg.get(orgId)! };
}

export function updateEmailSettings(
  orgId: string,
  patch: Partial<EmailSettings> & {
    smtp_password?: string;
    resend_api_key?: string;
  }
): EmailSettings {
  const current = getEmailSettings(orgId);
  const next: EmailSettings = {
    ...current,
    ...patch,
    org_id: orgId,
    has_smtp_password:
      patch.smtp_password !== undefined
        ? Boolean(patch.smtp_password)
        : current.has_smtp_password,
    has_resend_api_key:
      patch.resend_api_key !== undefined
        ? Boolean(patch.resend_api_key)
        : current.has_resend_api_key,
  };
  // Strip secret fields from stored settings object
  delete (next as EmailSettings & { smtp_password?: string }).smtp_password;
  delete (next as EmailSettings & { resend_api_key?: string }).resend_api_key;
  settingsByOrg.set(orgId, next);

  // Persist secrets to process env for local stub (Vault substitute)
  if (patch.smtp_password) process.env.EMAIL_SMTP_PASSWORD = patch.smtp_password;
  if (patch.resend_api_key) process.env.RESEND_API_KEY = patch.resend_api_key;

  return getEmailSettings(orgId);
}

export function enqueueEmail(input: SendEmailInput): EmailMessage {
  const row: EmailMessage = {
    id: randomUUID(),
    org_id: input.org_id,
    to_email: input.to_email,
    to_name: input.to_name ?? null,
    subject: input.subject,
    template_key: input.template_key ?? null,
    html_body: input.html,
    text_body: input.text ?? stripHtml(input.html),
    status: "queued",
    attempts: 0,
    max_attempts: 3,
    provider: null,
    provider_message_id: null,
    last_error: null,
    scheduled_at: new Date().toISOString(),
    sent_at: null,
    meta: input.meta ?? {},
    created_at: new Date().toISOString(),
  };
  messages.push(row);
  return row;
}

export function listEmailMessages(orgId: string, limit = 50) {
  return messages
    .filter((m) => m.org_id === orgId)
    .slice(-limit)
    .reverse();
}

export function getEmailMessage(id: string) {
  return messages.find((m) => m.id === id) ?? null;
}

export function listQueuedEmails(limit = 20) {
  return messages
    .filter((m) => m.status === "queued" || m.status === "failed")
    .filter((m) => m.attempts < m.max_attempts)
    .slice(0, limit);
}

export function saveEmailMessage(row: EmailMessage) {
  const idx = messages.findIndex((m) => m.id === row.id);
  if (idx >= 0) messages[idx] = row;
}

function stripHtml(html: string) {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}
