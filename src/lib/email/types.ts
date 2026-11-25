export type EmailProviderKind = "smtp" | "resend" | "stub";

export type EmailSettings = {
  org_id: string;
  provider: EmailProviderKind;
  from_name: string;
  from_email: string;
  reply_to: string | null;
  smtp_host: string | null;
  smtp_port: number;
  smtp_username: string | null;
  /** Never exposed to client — local stub uses env EMAIL_SMTP_PASSWORD */
  has_smtp_password: boolean;
  has_resend_api_key: boolean;
  fallback_provider: EmailProviderKind | null;
  enabled: boolean;
};

export type EmailMessageStatus =
  | "queued"
  | "sending"
  | "sent"
  | "failed"
  | "bounced";

export type EmailMessage = {
  id: string;
  org_id: string;
  to_email: string;
  to_name: string | null;
  subject: string;
  template_key: string | null;
  html_body: string;
  text_body: string;
  status: EmailMessageStatus;
  attempts: number;
  max_attempts: number;
  provider: string | null;
  provider_message_id: string | null;
  last_error: string | null;
  scheduled_at: string;
  sent_at: string | null;
  meta: Record<string, unknown>;
  created_at: string;
};

export type SendEmailInput = {
  org_id: string;
  to_email: string;
  to_name?: string | null;
  subject: string;
  html: string;
  text?: string;
  template_key?: string;
  meta?: Record<string, unknown>;
  created_by?: string | null;
};
