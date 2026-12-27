import { randomUUID } from "node:crypto";

import { DEMO_ORG_ID } from "@/lib/permissions";
import type {
  EmailMessage,
  EmailSettings,
  SendEmailInput,
} from "@/lib/email/types";
import { persistentArray, persistentMap, touch } from "@/lib/persistence/state";
import {
  deleteOrgSecret,
  getOrgSecret,
  orgSecretMeta,
  setOrgSecret,
} from "@/lib/secrets/store";

const settingsByOrg = persistentMap<EmailSettings>(
  "email_settings",
  () => new Map(),
  (r) => r.org_id
);
const messages: EmailMessage[] = persistentArray<EmailMessage>("email_messages", () => []);

function defaultSettings(orgId: string): EmailSettings {
  const hasSmtp =
    Boolean(process.env.EMAIL_SMTP_HOST) &&
    Boolean(process.env.EMAIL_SMTP_PASSWORD || process.env.EMAIL_SMTP_USER);
  return {
    org_id: orgId,
    provider: hasSmtp ? "smtp" : "stub",
    // A hosted install sets these so invite links come from its own domain
    // (SPF / DKIM). Settings → Email still overrides them once saved.
    from_name: process.env.EMAIL_FROM_NAME?.trim() || "EdgeProjects",
    from_email: process.env.EMAIL_FROM_ADDRESS?.trim() || "noreply@pm-tu.local",
    reply_to: null,
    smtp_host: process.env.EMAIL_SMTP_HOST ?? null,
    smtp_port: Number(process.env.EMAIL_SMTP_PORT ?? 587),
    smtp_username: process.env.EMAIL_SMTP_USER ?? null,
    has_smtp_password: false,
    has_resend_api_key: false,
    fallback_provider: null,
    enabled: true,
  };
}

export type EmailSecretName = "smtp_password" | "resend_api_key";

const SECRET_ENV: Record<EmailSecretName, string> = {
  smtp_password: "EMAIL_SMTP_PASSWORD",
  resend_api_key: "RESEND_API_KEY",
};

export type EmailSecretSource = "stored" | "env" | "unreadable" | "none";

/** Org secret (encrypted in org_secrets) first, then the server env fallback. */
export function resolveEmailSecret(
  orgId: string,
  name: EmailSecretName
): string | null {
  return getOrgSecret(orgId, name) ?? process.env[SECRET_ENV[name]] ?? null;
}

export function emailSecretSource(
  orgId: string,
  name: EmailSecretName
): EmailSecretSource {
  const meta = orgSecretMeta(orgId, name);
  if (meta?.readable) return "stored";
  if (process.env[SECRET_ENV[name]]) return "env";
  return meta ? "unreadable" : "none";
}

export function getEmailSettings(orgId: string = DEMO_ORG_ID): EmailSettings {
  if (!settingsByOrg.has(orgId)) {
    settingsByOrg.set(orgId, defaultSettings(orgId));
  }
  const row = settingsByOrg.get(orgId)!;
  // The flags always reflect whether a usable secret exists right now.
  const hasSmtp = Boolean(resolveEmailSecret(orgId, "smtp_password"));
  const hasResend = Boolean(resolveEmailSecret(orgId, "resend_api_key"));
  if (row.has_smtp_password !== hasSmtp || row.has_resend_api_key !== hasResend) {
    settingsByOrg.set(orgId, {
      ...row,
      has_smtp_password: hasSmtp,
      has_resend_api_key: hasResend,
    });
  }
  return { ...settingsByOrg.get(orgId)! };
}

export function updateEmailSettings(
  orgId: string,
  patch: Partial<EmailSettings> & {
    smtp_password?: string;
    resend_api_key?: string;
    clear_smtp_password?: boolean;
    clear_resend_api_key?: boolean;
  },
  updatedBy: string | null = null
): EmailSettings {
  const current = getEmailSettings(orgId);
  const {
    smtp_password,
    resend_api_key,
    clear_smtp_password,
    clear_resend_api_key,
    ...fields
  } = patch;
  if (clear_smtp_password) deleteOrgSecret(orgId, "smtp_password");
  else if (smtp_password) setOrgSecret(orgId, "smtp_password", smtp_password, updatedBy);
  if (clear_resend_api_key) deleteOrgSecret(orgId, "resend_api_key");
  else if (resend_api_key)
    setOrgSecret(orgId, "resend_api_key", resend_api_key, updatedBy);
  settingsByOrg.set(orgId, { ...current, ...fields, org_id: orgId });
  touch("email_settings");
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
  touch("email_messages");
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

/** Due messages: waiting ones, and ones whose sending was cut off (their time ran out). */
export function listQueuedEmails(limit = 20, now = Date.now()) {
  return messages
    .filter(
      (m) => (m.status === "queued" && m.attempts < m.max_attempts) || m.status === "sending"
    )
    .filter((m) => Date.parse(m.scheduled_at) <= now)
    .slice(0, limit);
}

export function saveEmailMessage(row: EmailMessage) {
  const idx = messages.findIndex((m) => m.id === row.id);
  if (idx >= 0) messages[idx] = row;
  touch("email_messages");
}

function stripHtml(html: string) {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}
