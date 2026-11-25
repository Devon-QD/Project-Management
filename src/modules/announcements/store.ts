import { randomUUID } from "node:crypto";

import { DEMO_ORG_ID } from "@/lib/permissions";

export type Announcement = {
  id: string;
  org_id: string;
  title: string;
  body: string;
  severity: "info" | "warning" | "critical";
  created_at: string;
  created_by: string;
};

export type InRecordAlert = {
  id: string;
  org_id: string;
  entity_type: string;
  entity_id: string;
  message: string;
  severity: "info" | "warning" | "critical";
  created_at: string;
};

const announcements: Announcement[] = [
  {
    id: randomUUID(),
    org_id: DEMO_ORG_ID,
    title: "FX rate reminder",
    body: "USD POs lock FX at 6.8 until the rate feed is live.",
    severity: "info",
    created_at: new Date().toISOString(),
    created_by: "system",
  },
];

const alerts: InRecordAlert[] = [];

export function listAnnouncements() {
  return [...announcements].reverse();
}

export function createAnnouncement(input: Omit<Announcement, "id" | "created_at">) {
  const row: Announcement = {
    ...input,
    id: randomUUID(),
    created_at: new Date().toISOString(),
  };
  announcements.push(row);
  return row;
}

export function addInRecordAlert(input: Omit<InRecordAlert, "id" | "created_at">) {
  const row: InRecordAlert = {
    ...input,
    id: randomUUID(),
    created_at: new Date().toISOString(),
  };
  alerts.push(row);
  return row;
}

export function listAlertsFor(entityType: string, entityId: string) {
  return alerts.filter(
    (a) => a.entity_type === entityType && a.entity_id === entityId
  );
}
