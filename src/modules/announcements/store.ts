import { DEMO_ORG_ID } from "@/lib/permissions";

function randomUUID() {
  return globalThis.crypto.randomUUID();
}
import { persistentArray, touch } from "@/lib/persistence/state";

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

const announcements: Announcement[] = persistentArray<Announcement>("announcements", () => [
  {
    id: randomUUID(),
    org_id: DEMO_ORG_ID,
    title: "FX rate reminder",
    body: "USD POs lock FX at 6.8 until the rate feed is live.",
    severity: "info",
    created_at: new Date().toISOString(),
    created_by: "system",
  },
]);

const alerts: InRecordAlert[] = persistentArray<InRecordAlert>("in_record_alerts", () => []);

export function listAnnouncements() {
  return [...announcements].reverse();
}

export function getAnnouncement(id: string) {
  return announcements.find((a) => a.id === id) ?? null;
}

export function createAnnouncement(input: Omit<Announcement, "id" | "created_at">) {
  const row: Announcement = {
    ...input,
    id: randomUUID(),
    created_at: new Date().toISOString(),
  };
  announcements.push(row);
  touch("announcements");
  return row;
}

export function addInRecordAlert(input: Omit<InRecordAlert, "id" | "created_at">) {
  const row: InRecordAlert = {
    ...input,
    id: randomUUID(),
    created_at: new Date().toISOString(),
  };
  alerts.push(row);
  touch("in_record_alerts");
  return row;
}

type AlertLiveCheck = (a: InRecordAlert) => boolean;
let alertLiveCheck: AlertLiveCheck | null = null;

export function registerAlertLiveCheck(fn: AlertLiveCheck) {
  alertLiveCheck = fn;
}

export function isRegisteredLiveAlert(a: InRecordAlert) {
  return alertLiveCheck ? alertLiveCheck(a) : true;
}

export function listAlertsFor(entityType: string, entityId: string) {
  return alerts.filter(
    (a) =>
      a.entity_type === entityType &&
      a.entity_id === entityId &&
      isRegisteredLiveAlert(a)
  );
}

export function removeAlertsMatching(
  pred: (a: InRecordAlert) => boolean
): InRecordAlert[] {
  const removed: InRecordAlert[] = [];
  for (let i = alerts.length - 1; i >= 0; i--) {
    const row = alerts[i]!;
    if (!pred(row)) continue;
    alerts.splice(i, 1);
    removed.push(row);
  }
  if (removed.length) touch("in_record_alerts");
  return removed;
}
