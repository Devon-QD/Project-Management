import "server-only";

import {
  enqueueEmail,
  getEmailMessage,
  getEmailSettings,
  listQueuedEmails,
  saveEmailMessage,
} from "@/lib/email/store";
import { sendViaProvider } from "@/lib/email/providers";
import type { SendEmailInput } from "@/lib/email/types";
import { inngest } from "@/inngest/client";

export async function queueEmail(input: SendEmailInput) {
  const row = enqueueEmail(input);
  try {
    await inngest.send({
      name: "email/message.queued",
      data: { id: row.id, org_id: row.org_id },
    });
  } catch {
    // no Inngest keys — still queued locally
  }
  return row;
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
