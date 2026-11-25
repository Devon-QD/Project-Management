import type { EmailMessage, EmailSettings } from "@/lib/email/types";

export type ProviderResult = {
  ok: boolean;
  provider: string;
  messageId?: string;
  error?: string;
};

export async function sendViaProvider(
  settings: EmailSettings,
  message: EmailMessage
): Promise<ProviderResult> {
  const provider =
    settings.provider === "stub"
      ? "stub"
      : settings.provider === "resend"
        ? "resend"
        : "smtp";

  if (provider === "stub" || !settings.enabled) {
    // Local/no-SMTP: pretend success and log
    return {
      ok: true,
      provider: "stub",
      messageId: `stub_${message.id}`,
    };
  }

  if (provider === "resend") {
    const key = process.env.RESEND_API_KEY;
    if (!key) {
      return { ok: false, provider: "resend", error: "RESEND_API_KEY missing" };
    }
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: `${settings.from_name} <${settings.from_email}>`,
          to: [message.to_email],
          subject: message.subject,
          html: message.html_body,
          text: message.text_body,
          reply_to: settings.reply_to ?? undefined,
        }),
      });
      const data = (await res.json()) as { id?: string; message?: string };
      if (!res.ok) {
        return {
          ok: false,
          provider: "resend",
          error: data.message ?? `HTTP ${res.status}`,
        };
      }
      return { ok: true, provider: "resend", messageId: data.id };
    } catch (err) {
      return {
        ok: false,
        provider: "resend",
        error: err instanceof Error ? err.message : "resend_error",
      };
    }
  }

  // SMTP via nodemailer
  try {
    const nodemailer = await import("nodemailer");
    const transport = nodemailer.createTransport({
      host: settings.smtp_host ?? undefined,
      port: settings.smtp_port,
      secure: settings.smtp_port === 465,
      auth: settings.smtp_username
        ? {
            user: settings.smtp_username,
            pass: process.env.EMAIL_SMTP_PASSWORD ?? "",
          }
        : undefined,
    });
    const info = await transport.sendMail({
      from: `"${settings.from_name}" <${settings.from_email}>`,
      to: message.to_email,
      subject: message.subject,
      html: message.html_body,
      text: message.text_body,
      replyTo: settings.reply_to ?? undefined,
    });
    return {
      ok: true,
      provider: "smtp",
      messageId: String(info.messageId ?? ""),
    };
  } catch (err) {
    return {
      ok: false,
      provider: "smtp",
      error: err instanceof Error ? err.message : "smtp_error",
    };
  }
}
