import { randomUUID } from "node:crypto";
import { unlinkPhotosForLog } from "@/modules/field/photos";
import { dismissLinkedNotices } from "@/modules/notifications/dismiss";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { DEMO_PROJECT_ID } from "@/lib/demo/seed";
import { persistGlobal, persistentArray } from "@/lib/persistence/state";

export type DailyLog = {
  id: string;
  org_id: string;
  project_id: string;
  log_date: string;
  weather: string;
  temperature_c: number | null;
  wind_kmh?: number | null;
  weather_source?: string | null;
  summary: string;
  workforce: number;
  created_by: string;
  deleted_at?: string | null;
  updated_at?: string | null;
};

const logs: DailyLog[] = persistentArray<DailyLog>("daily_logs", () => [
  {
    id: randomUUID(),
    org_id: DEMO_ORG_ID,
    project_id: DEMO_PROJECT_ID,
    log_date: "2026-01-09",
    weather: "Partly cloudy",
    temperature_c: 30,
    wind_kmh: null,
    weather_source: "manual",
    summary: "Strip-out continued on west berth.",
    workforce: 18,
    created_by: "site",
    deleted_at: null,
  },
]);

function live(row: DailyLog) {
  return !row.deleted_at;
}

export function listDailyLogs(projectId: string) {
  return logs
    .filter((l) => l.project_id === projectId && live(l))
    .sort((a, b) => b.log_date.localeCompare(a.log_date));
}

export function listAllDailyLogs() {
  return logs.filter(live);
}

export function getDailyLog(id: string) {
  const row = logs.find((l) => l.id === id);
  return row && live(row) ? row : null;
}

export function getDailyLogByDate(projectId: string, logDate: string) {
  return (
    logs.find(
      (l) => l.project_id === projectId && l.log_date === logDate && live(l)
    ) ?? null
  );
}

export function getYesterdayLog(projectId: string, today: string) {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  const y = d.toISOString().slice(0, 10);
  return getDailyLogByDate(projectId, y);
}

export type DailyLogWrite = {
  org_id: string;
  project_id: string;
  log_date: string;
  weather: string;
  temperature_c: number | null;
  wind_kmh?: number | null;
  weather_source?: string | null;
  summary: string;
  workforce: number;
  created_by: string;
};

/** One diary row per project per date — update in place rather than a second list. */
export function upsertDailyLog(input: DailyLogWrite) {
  const existing = getDailyLogByDate(input.project_id, input.log_date);
  if (existing) {
    existing.weather = input.weather;
    existing.temperature_c = input.temperature_c;
    existing.wind_kmh = input.wind_kmh ?? existing.wind_kmh ?? null;
    existing.weather_source =
      input.weather_source ?? existing.weather_source ?? "manual";
    existing.summary = input.summary;
    existing.workforce = input.workforce;
    existing.updated_at = new Date().toISOString();
    persistGlobal().kick?.();
    return existing;
  }
  const row: DailyLog = {
    id: randomUUID(),
    wind_kmh: input.wind_kmh ?? null,
    weather_source: input.weather_source ?? "manual",
    deleted_at: null,
    updated_at: new Date().toISOString(),
    ...input,
  };
  logs.push(row);
  persistGlobal().kick?.();
  return row;
}

export function createDailyLog(input: Omit<DailyLog, "id">) {
  return upsertDailyLog({
    org_id: input.org_id,
    project_id: input.project_id,
    log_date: input.log_date,
    weather: input.weather,
    temperature_c: input.temperature_c,
    wind_kmh: input.wind_kmh ?? null,
    weather_source: input.weather_source ?? "manual",
    summary: input.summary,
    workforce: input.workforce,
    created_by: input.created_by,
  });
}

export function copyFromYesterday(input: {
  org_id: string;
  project_id: string;
  today: string;
  created_by: string;
  weather?: string;
  temperature_c?: number | null;
  wind_kmh?: number | null;
  weather_source?: string | null;
}) {
  const prev = getYesterdayLog(input.project_id, input.today);
  return upsertDailyLog({
    org_id: input.org_id,
    project_id: input.project_id,
    log_date: input.today,
    weather: input.weather ?? prev?.weather ?? "Fair",
    temperature_c:
      input.temperature_c !== undefined
        ? input.temperature_c
        : (prev?.temperature_c ?? 29),
    wind_kmh: input.wind_kmh ?? prev?.wind_kmh ?? null,
    weather_source: input.weather_source ?? prev?.weather_source ?? "copied",
    summary: prev ? `Continued: ${prev.summary}` : "Site activities.",
    workforce: prev?.workforce ?? 12,
    created_by: input.created_by,
  });
}

export function deleteDailyLog(id: string) {
  const row = logs.find((l) => l.id === id && live(l));
  if (!row) return null;
  row.deleted_at = new Date().toISOString();
  unlinkPhotosForLog(id);
  persistGlobal().kick?.();
  dismissLinkedNotices({ entityType: "daily_log", entityId: id });
  return row;
}
