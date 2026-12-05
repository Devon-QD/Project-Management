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

export async function drainEmailQueue(limit = 10) {
  const batch = listQueuedEmails(limit);
  const results = [];
  for (const m of batch) {
    results.push(await processEmailMessage(m.id));
  }
  return results;
}
