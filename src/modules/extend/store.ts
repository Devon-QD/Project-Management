import { randomUUID } from "node:crypto";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { DEMO_PROJECT_ID } from "@/lib/demo/seed";
import { persistentArray, touch } from "@/lib/persistence/state";

export type PortalUser = {
  id: string;
  org_id: string;
  email: string;
  display_name: string;
  portal: "client" | "subcontractor";
  project_ids: string[];
  user_id?: string | null;
  last_login_at: string | null;
};

export type AlertChannel = {
  id: string;
  org_id: string;
  channel: "whatsapp" | "sms" | "teams" | "slack";
  target: string;
  enabled: boolean;
  last_sent_at: string | null;
};

export type AlertDelivery = {
  id: string;
  channel_id: string;
  channel: AlertChannel["channel"];
  body: string;
  status: "queued" | "sent" | "failed";
  created_at: string;
};

export type BiView = {
  id: string;
  name: string;
  sql_hint: string;
  description: string;
};

export type AiSummary = {
  id: string;
  org_id: string;
  project_id: string;
  kind: "weekly" | "portfolio" | "risk";
  draft: string;
  status: "draft" | "approved" | "sent";
  created_at: string;
  reviewed_by: string | null;
};

const portals: PortalUser[] = persistentArray<PortalUser>("portal_users", () => [
  {
    id: randomUUID(),
    org_id: DEMO_ORG_ID,
    email: "client@portal.pm-tu.local",
    display_name: "Chaguaramas Client Portal",
    portal: "client",
    project_ids: [DEMO_PROJECT_ID],
    last_login_at: null,
  },
  {
    id: randomUUID(),
    org_id: DEMO_ORG_ID,
    email: "sub@portal.pm-tu.local",
    display_name: "Caribbean Steel Sub Portal",
    portal: "subcontractor",
    project_ids: [DEMO_PROJECT_ID],
    last_login_at: null,
  },
]);

// Kept so existing rows stay in the database; no screen uses these any more.
persistentArray<AlertChannel>("alert_channels", () => []);

persistentArray<AlertDelivery>("alert_deliveries", () => []);

persistentArray<BiView>("bi_views", () => []);

persistentArray<AiSummary>("ai_summaries", () => []);

export function listPortalUsers() {
  return portals;
}

export function invitePortalUser(input: {
  org_id: string;
  email: string;
  display_name: string;
  portal: PortalUser["portal"];
  project_ids: string[];
  user_id?: string | null;
}): PortalUser {
  const existing = portals.find(
    (p) =>
      p.org_id === input.org_id &&
      p.email.toLowerCase() === input.email.trim().toLowerCase() &&
      p.portal === input.portal
  );
  if (existing) {
    existing.display_name = input.display_name;
    // A second invite adds a project; it must not take the first one away.
    existing.project_ids = [...new Set([...existing.project_ids, ...input.project_ids])];
    if (input.user_id) existing.user_id = input.user_id;
    touch("portal_users");
    return existing;
  }
  const row: PortalUser = {
    id: randomUUID(),
    org_id: input.org_id,
    email: input.email.trim().toLowerCase(),
    display_name: input.display_name,
    portal: input.portal,
    project_ids: input.project_ids,
    user_id: input.user_id ?? null,
    last_login_at: null,
  };
  portals.push(row);
  touch("portal_users");
  return row;
}

/** A portal account signed in: shown to staff as "last signed in". */
export function recordPortalLogin(orgId: string, email: string) {
  const key = email.trim().toLowerCase();
  const own = portals.filter((p) => p.org_id === orgId && p.email.toLowerCase() === key);
  if (!own.length) return;
  const now = new Date().toISOString();
  for (const p of own) p.last_login_at = now;
  touch("portal_users");
}

export function extendBundle(projectId: string) {
  return {
    portals: listPortalUsers().filter((p) => p.project_ids.includes(projectId)),
  };
}
