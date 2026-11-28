import "server-only";

import {
  appendAuditLog,
  appendAuthEvent,
  countRecentFailedLogins,
} from "@/lib/audit/store";
import type { SessionPayload } from "@/lib/auth/session";

export async function logAuthEvent(input: {
  org_id?: string | null;
  event_type: string;
  user_id?: string | null;
  email_attempted?: string | null;
  ip?: string | null;
  user_agent?: string | null;
  city?: string | null;
  region?: string | null;
  country?: string | null;
  failure_reason?: string | null;
  request_id?: string | null;
  session_id?: string | null;
  new_device?: boolean;
  new_country?: boolean;
}) {
  let suspicious = false;
  let suspicious_reason: string | null = null;

  if (input.event_type === "login_failed" && input.email_attempted) {
    const fails = countRecentFailedLogins({
      email: input.email_attempted,
      withinMs: 15 * 60_000,
    });
    if (fails + 1 >= 3) {
      suspicious = true;
      suspicious_reason = "3+ failed logins in 15 minutes";
    }
  }
  if (input.event_type === "login_failed" && input.ip) {
    const failsIp = countRecentFailedLogins({
      ip: input.ip,
      withinMs: 15 * 60_000,
    });
    if (failsIp + 1 >= 10) {
      suspicious = true;
      suspicious_reason = "10+ failed logins from one IP in 15 minutes";
    }
  }
  if (input.new_country) {
    suspicious = true;
    suspicious_reason = "Login from new country";
  }

  return appendAuthEvent({
    org_id: input.org_id ?? null,
    event_type: input.event_type,
    user_id: input.user_id ?? null,
    email_attempted: input.email_attempted ?? null,
    ip: input.ip ?? null,
    city: input.city ?? null,
    region: input.region ?? null,
    country: input.country ?? null,
    user_agent: input.user_agent ?? null,
    new_device: input.new_device ?? false,
    new_country: input.new_country ?? false,
    suspicious,
    suspicious_reason,
    failure_reason: input.failure_reason ?? null,
    request_id: input.request_id ?? null,
    session_id: input.session_id ?? null,
  });
}

export async function logAudit(input: {
  session?: SessionPayload | null;
  org_id: string;
  action: string;
  entity_type: string;
  entity_id?: string | null;
  entity_label?: string | null;
  project_id?: string | null;
  before_data?: unknown;
  after_data?: unknown;
  changed_fields?: string[];
  ip?: string | null;
  user_agent?: string | null;
  request_id?: string | null;
}) {
  return appendAuditLog({
    org_id: input.org_id,
    actor_id: input.session?.sub ?? null,
    actor_name: input.session?.full_name ?? null,
    actor_email: input.session?.email ?? null,
    actor_role: input.session?.role_name ?? null,
    action: input.action,
    entity_type: input.entity_type,
    entity_id: input.entity_id ?? null,
    entity_label: input.entity_label ?? null,
    project_id: input.project_id ?? null,
    before_data: input.before_data ?? null,
    after_data: input.after_data ?? null,
    changed_fields: input.changed_fields ?? [],
    ip: input.ip ?? null,
    user_agent: input.user_agent ?? null,
    session_id: input.session?.sid ?? null,
    request_id: input.request_id ?? null,
  });
}
