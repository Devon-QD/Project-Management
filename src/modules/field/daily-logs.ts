import { randomUUID } from "node:crypto";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { DEMO_PROJECT_ID } from "@/lib/demo/seed";

export type DailyLog = {
  id: string;
  org_id: string;
  project_id: string;
  log_date: string;
  weather: string;
  temperature_c: number | null;
  summary: string;
  workforce: number;
  created_by: string;
};

const logs: DailyLog[] = [
  {
    id: randomUUID(),
    org_id: DEMO_ORG_ID,
    project_id: DEMO_PROJECT_ID,
    log_date: "2026-01-09",
    weather: "Partly cloudy",
    temperature_c: 30,
    summary: "Strip-out continued on west berth.",
    workforce: 18,
    created_by: "site",
  },
];

export function listDailyLogs(projectId: string) {
  return logs
    .filter((l) => l.project_id === projectId)
    .sort((a, b) => b.log_date.localeCompare(a.log_date));
}

export function getYesterdayLog(projectId: string, today: string) {
  const d = new Date(today);
  d.setUTCDate(d.getUTCDate() - 1);
  const y = d.toISOString().slice(0, 10);
  return logs.find((l) => l.project_id === projectId && l.log_date === y) ?? null;
}

export function createDailyLog(input: Omit<DailyLog, "id">) {
  const row: DailyLog = { ...input, id: randomUUID() };
  logs.push(row);
  return row;
}

export function copyFromYesterday(input: {
  org_id: string;
  project_id: string;
  today: string;
  created_by: string;
  weather?: string;
}) {
  const prev = getYesterdayLog(input.project_id, input.today);
  return createDailyLog({
    org_id: input.org_id,
    project_id: input.project_id,
    log_date: input.today,
    weather: input.weather ?? prev?.weather ?? "Fair",
    temperature_c: prev?.temperature_c ?? 29,
    summary: prev ? `Continued: ${prev.summary}` : "Site activities.",
    workforce: prev?.workforce ?? 12,
    created_by: input.created_by,
  });
}
