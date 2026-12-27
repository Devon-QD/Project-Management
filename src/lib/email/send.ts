import "server-only";

import {
  enqueueEmail,
  getEmailMessage,
  getEmailSettings,
  listQueuedEmails,
  saveEmailMessage,
} from "@/lib/email/store";
import { sendViaProvider } from "@/lib/email/providers";
import type { EmailMessage, SendEmailInput } from "@/lib/email/types";
import { inngest } from "@/inngest/client";
import { flushPersistence, persistenceDb } from "@/lib/persistence/sync";

/**
 * Put an email in the outbox and hand it to Inngest. Without Inngest keys it
 * stays queued; `sendNow` (invite / reset links) then sends it straight away
 * so the person is not left waiting for a worker that never runs.
 */
export async function queueEmail(
  input: SendEmailInput,
  opts: { sendNow?: boolean } = {}
) {
  const row = enqueueEmail(input);
  let handedOff = false;
  try {
    await inngest.send({
      name: "email/message.queued",
      data: { id: row.id, org_id: row.org_id },
    });
    handedOff = true;
  } catch {
    // no Inngest keys — still queued locally
  }
  if (opts.sendNow && !handedOff) {
    try {
      await processEmailMessage(row.id);
    } catch (err) {
      console.warn("[email] immediate send failed; left queued:", err);
    }
  }
  return row;
}

/**
 * Link emails (invite / reset) carry a one-time token. Once a real provider
 * has delivered one, the outbox copy no longer needs the link, so it is
 * removed and the database never holds a working token in clear. The stub
 * provider (no email set up) keeps it: there the outbox is the only copy.
 */
function redactDeliveredLink(message: EmailMessage) {
  if (message.meta?.redact_after_send !== true) return;
  const note = "[one-time link removed after sending]";
  message.html_body = `<p>${note}</p>`;
  message.text_body = note;
  message.meta = { ...message.meta, redacted: true };
}

export async function processEmailMessage(id: string) {
  const message = getEmailMessage(id);
  if (!message) return { ok: false, error: "not_found" };
  if (message.attempts >= message.max_attempts) {
    return { ok: false, error: "max_attempts" };
  }

  const settings = getEmailSettings(message.org_id);
  message.status = "sending";
  message.attempts += 1;
  // If the app stops before this finishes, the message is due again then.
  message.scheduled_at = new Date(Date.now() + SENDING_MS).toISOString();
  saveEmailMessage(message);

  const result = await sendViaProvider(settings, message);
  message.provider = result.provider;
  if (result.ok) {
    message.status = "sent";
    message.sent_at = new Date().toISOString();
    message.provider_message_id = result.messageId ?? null;
    message.last_error = null;
    if (result.provider !== "stub") redactDeliveredLink(message);
  } else {
    message.status =
      message.attempts >= message.max_attempts ? "failed" : "queued";
    message.last_error = result.error ?? "send_failed";
    // backoff scheduling stub
    const backoff = [60_000, 300_000, 1_800_000][message.attempts - 1] ?? 60_000;
    message.scheduled_at = new Date(Date.now() + backoff).toISOString();
  }
  saveEmailMessage(message);
  return { ok: result.ok, message };
}

/** Longer than any mail server takes to answer or time out. */
const SENDING_MS = 15 * 60_000;

/** Older than this and never tried: the news is stale, so it is not sent. */
const STALE_AFTER_MS = 24 * 3_600_000;

/**
 * Only one worker sends a message: it flips the stored row to "sending" for
 * SENDING_MS. The try is counted here, so one that is cut off still counts.
 */
async function claim(id: string, now: number) {
  const db = persistenceDb();
  if (!db) return true;
  const { rows } = await db.query(
    `UPDATE email_messages
        SET status = 'sending', attempts = attempts + 1, scheduled_at = $2::timestamptz
      WHERE id = $1 AND status IN ('queued', 'sending') AND scheduled_at <= $3::timestamptz
      RETURNING id`,
    [id, new Date(now + SENDING_MS).toISOString(), new Date(now).toISOString()]
  );
  return rows.length > 0;
}

/** True once an Admin has set up SMTP or Resend and switched email on. */
function canDeliver(orgId: string) {
  const settings = getEmailSettings(orgId);
  return settings.enabled && settings.provider !== "stub";
}

export async function drainEmailQueue(limit = 10, now = Date.now()) {
  const results = [];
  for (const m of listQueuedEmails(Infinity, now)) {
    if (results.length >= limit) break;
    if (m.status === "sending" && m.attempts >= m.max_attempts) {
      m.status = "failed";
      m.last_error = "Sending was interrupted too many times.";
      saveEmailMessage(m);
      continue;
    }
    if ((m.attempts === 0 || m.status === "sending") && now - Date.parse(m.created_at) > STALE_AFTER_MS) {
      m.status = "failed";
      m.last_error = "Not sent: it waited more than a day.";
      saveEmailMessage(m);
      continue;
    }
    // Without a mail server the message waits; it is never marked sent.
    if (!canDeliver(m.org_id)) continue;
    // Its row must exist before it can be claimed.
    await flushPersistence(null, { live: false });
    if (!(await claim(m.id, now))) continue;
    results.push(await processEmailMessage(m.id));
    await flushPersistence(null, { live: false });
  }
  return results;
}
