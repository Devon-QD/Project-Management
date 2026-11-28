import { randomUUID } from "node:crypto";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { DEMO_PROJECT_ID } from "@/lib/demo/seed";
import { persistentArray } from "@/lib/persistence/state";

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

const channels: AlertChannel[] = persistentArray<AlertChannel>("alert_channels", () => [
  {
    id: randomUUID(),
    org_id: DEMO_ORG_ID,
    channel: "whatsapp",
    target: "+1868…",
    enabled: false,
    last_sent_at: null,
  },
  {
    id: randomUUID(),
    org_id: DEMO_ORG_ID,
    channel: "sms",
    target: "+1868…",
    enabled: false,
    last_sent_at: null,
  },
  {
    id: randomUUID(),
    org_id: DEMO_ORG_ID,
    channel: "teams",
    target: "#pm-tu-alerts",
    enabled: false,
    last_sent_at: null,
  },
  {
    id: randomUUID(),
    org_id: DEMO_ORG_ID,
    channel: "slack",
    target: "#field-alerts",
    enabled: false,
    last_sent_at: null,
  },
]);

const deliveries: AlertDelivery[] = persistentArray<AlertDelivery>("alert_deliveries", () => []);

export const BI_VIEWS: BiView[] = persistentArray<BiView>("bi_views", () => [
  {
    id: "bi_projects_health",
    name: "v_bi_project_health",
    sql_hint: "SELECT project_id, health, pct_complete, spi, cpi FROM …",
    description: "Read-only project health for Power BI / Metabase",
  },
  {
    id: "bi_cost_by_code",
    name: "v_bi_cost_by_code",
    sql_hint: "SELECT project_id, cost_code, revised, actual, forecast FROM …",
    description: "Cost codes for BI connector",
  },
  {
    id: "bi_procurement",
    name: "v_bi_procurement",
    sql_hint: "SELECT po_number, supplier, status, amount_base FROM …",
    description: "PO status feed",
  },
]);

const summaries: AiSummary[] = persistentArray<AiSummary>("ai_summaries", () => []);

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
    existing.project_ids = input.project_ids;
    if (input.user_id) existing.user_id = input.user_id;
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
  return row;
}

export function touchPortalLogin(id: string) {
  const p = portals.find((x) => x.id === id);
  if (!p) return null;
  p.last_login_at = new Date().toISOString();
  return p;
}

export function listAlertChannels() {
  return channels;
}

export function toggleAlertChannel(id: string) {
  const c = channels.find((x) => x.id === id);
  if (!c) return null;
  c.enabled = !c.enabled;
  return c;
}

export function sendTestAlert(channelId: string, body: string) {
  const c = channels.find((x) => x.id === channelId);
  if (!c || !c.enabled) return null;
  const d: AlertDelivery = {
    id: randomUUID(),
    channel_id: c.id,
    channel: c.channel,
    body,
    status: "sent",
    created_at: new Date().toISOString(),
  };
  c.last_sent_at = d.created_at;
  deliveries.unshift(d);
  return d;
}

export function listAlertDeliveries() {
  return deliveries;
}

export function listBiViews() {
  return BI_VIEWS;
}

export function listAiSummaries(projectId: string) {
  return summaries.filter((s) => s.project_id === projectId);
}

export function generateAiSummary(input: {
  org_id: string;
  project_id: string;
  kind: AiSummary["kind"];
  projectName: string;
}) {
  const narratives: Record<AiSummary["kind"], string> = {
    weekly: `${input.projectName} is tracking against plan in local demo mode. Steel delivery risk remains; recovery plan is to resequence pier-cap pours and chase the late PO. Review before sending Monday 07:00 AST weekly.`,
    portfolio: `Portfolio snapshot: ${input.projectName} is the active demo project. Cost variance and open RFIs/punch should be reviewed by directors before distribution.`,
    risk: `Top risks on ${input.projectName}: late structural steel, open RFI on pile embedment, and weather exposure on outdoor pours. Recommend escalate supplier scorecard and hold look-ahead.`,
  };
  const row: AiSummary = {
    id: randomUUID(),
    org_id: input.org_id,
    project_id: input.project_id,
    kind: input.kind,
    draft: narratives[input.kind],
    status: "draft",
    created_at: new Date().toISOString(),
    reviewed_by: null,
  };
  summaries.unshift(row);
  return row;
}

export function approveAiSummary(id: string, reviewer: string) {
  const s = summaries.find((x) => x.id === id);
  if (!s) return null;
  s.status = "approved";
  s.reviewed_by = reviewer;
  return s;
}

/** Native mobile app is deferred — documented decision for Phase 6. */
export const NATIVE_APP_NOTE =
  "Native iOS/Android app deferred: PWA + Site Mode covers field use for now. Revisit if offline GPS/camera APIs or store distribution become required.";

export function extendBundle(projectId: string) {
  return {
    portals: listPortalUsers(),
    channels: listAlertChannels(),
    deliveries: listAlertDeliveries(),
    biViews: listBiViews(),
    summaries: listAiSummaries(projectId),
    nativeAppNote: NATIVE_APP_NOTE,
  };
}
