"use server";

import { z } from "zod";

import { formatIsoDate } from "@/lib/format";
import { ensureDemoSeed } from "@/lib/demo/seed";
import {
  conflictResult,
  expectedStampFromForm,
  isStaleStamp,
} from "@/lib/live/conflict";
import { reloadSqlCollections } from "@/lib/persistence/sync";
import { requirePermission } from "@/lib/permissions/check";
import { fileUrl, isImageMime, isUpload, saveUpload } from "@/lib/files/store";
import { requireSession } from "@/modules/auth/actions";
import { projectForSession } from "@/modules/projects/resolve";
import { emitEvent } from "@/lib/events/emit";
import {
  copyFromYesterday,
  deleteDailyLog,
  getDailyLog,
  getDailyLogByDate,
  listDailyLogs,
  upsertDailyLog,
} from "@/modules/field/daily-logs";
import { tzDateIso } from "@/lib/schedule/progress";
import {
  addPhoto,
  listPhotos,
  unlinkPhotosForLog,
} from "@/modules/field/photos";
import { fetchSiteWeather } from "@/modules/field/weather";
import { processMentions } from "@/modules/mentions/service";
import { notifyFieldRecipients } from "@/modules/notifications/engine";
import { getProject } from "@/modules/projects/store";
import { resolveSitePin } from "@/modules/projects/site-pin";
import { commitBeforeReply } from "@/lib/persistence/request";

export async function listDailyLogsAction(projectId?: string) {
  const session = await requireSession();
  await requirePermission(session, "field.view", { projectId: projectId });
  ensureDemoSeed();
  if (!projectId) return [];
  return listDailyLogs(projectId);
}

export async function createDailyLogAction(formData: FormData) {
  const session = await requireSession();
  ensureDemoSeed();
  const projectId = projectForSession(session, formData.get("project_id"))?.id;
  if (!projectId) return { ok: false as const, error: "Choose a valid project." };
  await requirePermission(session, "field.create", { projectId: projectId });
  const copy = formData.get("copy_yesterday") === "on";
  const today = String(formData.get("log_date") ?? new Date().toISOString().slice(0, 10));
  await reloadSqlCollections(new Set(["daily_logs"]), { force: true });
  const existingLog = getDailyLogByDate(projectId, today);
  if (isStaleStamp(existingLog?.updated_at, expectedStampFromForm(formData))) {
    return conflictResult({ log: existingLog });
  }
  const tempRaw = String(formData.get("temperature_c") ?? "").trim();
  const windRaw = String(formData.get("wind_kmh") ?? "").trim();
  const temperature_c = tempRaw === "" ? null : Number(tempRaw);
  const wind_kmh = windRaw === "" ? null : Number(windRaw);
  const weather_source = String(formData.get("weather_source") ?? "").trim() || "manual";
  let log;
  if (copy) {
    log = copyFromYesterday({
      org_id: session.org_id,
      project_id: projectId,
      today,
      created_by: session.full_name,
      weather: String(formData.get("weather") ?? "") || undefined,
      temperature_c: Number.isFinite(temperature_c) ? temperature_c : undefined,
      wind_kmh: Number.isFinite(wind_kmh) ? wind_kmh : undefined,
      weather_source,
    });
  } else {
    const parsed = z
      .object({
        log_date: z.string().min(1),
        weather: z.string().min(1),
        summary: z.string().min(1),
        workforce: z.coerce.number().int().nonnegative(),
      })
      .safeParse({
        log_date: today,
        weather: String(formData.get("weather") ?? ""),
        summary: String(formData.get("summary") ?? ""),
        workforce: formData.get("workforce") ?? 0,
      });
    if (!parsed.success) return { ok: false as const, error: "Invalid" };
    log = upsertDailyLog({
      org_id: session.org_id,
      project_id: projectId,
      temperature_c: Number.isFinite(temperature_c) ? temperature_c : null,
      wind_kmh: Number.isFinite(wind_kmh) ? wind_kmh : null,
      weather_source,
      created_by: session.full_name,
      ...parsed.data,
    });
  }
  const href = `/projects/${log.project_id}/field/daily-logs?date=${log.log_date}`;
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "daily_log.submitted",
    entity_type: "daily_log",
    entity_id: log.id,
    project_id: log.project_id,
  });
  await notifyFieldRecipients({
    org_id: session.org_id,
    project_id: log.project_id,
    event_key: "daily_log.submitted",
    entity_type: "daily_log",
    entity_id: log.id,
    title: `Site diary ${formatIsoDate(log.log_date)}`,
    body: `${session.full_name} filed the diary · ${log.weather}${
      log.temperature_c != null ? ` ${log.temperature_c}°C` : ""
    }.`,
    href,
    actor: session,
  });
  await processMentions({
    session,
    source_type: "daily_log",
    source_id: log.id,
    source_label: log.log_date,
    text: log.summary,
    project_id: log.project_id,
  });
  await commitBeforeReply(session);
  return { ok: true as const, log };
}

export async function fetchDiaryWeatherAction(projectId: string, logDate: string) {
  const session = await requireSession();
  await requirePermission(session, "field.view", { projectId: projectId });
  ensureDemoSeed();
  const project = getProject(projectId);
  if (!project) return { ok: false as const, error: "Project not found." };
  const pin = resolveSitePin(project);
  if (!pin) return { ok: false as const, error: "Set a site pin on Settings first." };
  const snap = await fetchSiteWeather({
    lat: pin.lat,
    lng: pin.lng,
    date: logDate,
  });
  if (!snap) return { ok: false as const, error: "Weather is unavailable for that date." };
  return { ok: true as const, snap, pin };
}

export async function deleteDailyLogAction(formData: FormData) {
  const session = await requireSession();
  ensureDemoSeed();
  const id = String(formData.get("id") ?? "").trim();
  await requirePermission(session, "field.edit", { projectId: getDailyLog(id)?.project_id });
  const row = deleteDailyLog(id);
  if (!row) return { ok: false as const, error: "Diary entry not found." };
  unlinkPhotosForLog(row.id);
  await commitBeforeReply(session);
  return { ok: true as const, id: row.id };
}

export async function listPhotosAction(projectId?: string) {
  const session = await requireSession();
  await requirePermission(session, "field.view", { projectId: projectId });
  ensureDemoSeed();
  if (!projectId) return [];
  return listPhotos(projectId);
}

export async function addPhotoAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "field.create");
  ensureDemoSeed();
  const project = projectForSession(session, formData.get("project_id"));
  if (!project) return { ok: false as const, error: "Choose a valid project." };
  const caption = String(formData.get("caption") ?? "").trim() || "Site photo";
  const upload = formData.get("file");
  if (!isUpload(upload)) return { ok: false as const, error: "Choose or take a photo." };
  if (!isImageMime(upload.type) || upload.type.includes("svg"))
    return { ok: false as const, error: "Photos must be PNG, JPEG, WebP, GIF or HEIC images." };
  const coord = (key: string, limit: number) => {
    const raw = String(formData.get(key) ?? "").trim();
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && Math.abs(n) <= limit ? n : null;
  };
  const takenRaw = String(formData.get("taken_at") ?? "").trim();
  const takenMs = takenRaw ? Date.parse(takenRaw) : NaN;
  let file;
  try {
    file = await saveUpload(upload, {
      org_id: session.org_id,
      project_id: project.id,
      purpose: "site_photo",
      uploaded_by: session.sub,
    });
  } catch (err) {
    return { ok: false as const, error: (err as Error).message };
  }
  const lat = coord("lat", 90);
  const lng = coord("lng", 180);
  const takenAt = Number.isFinite(takenMs)
    ? new Date(takenMs).toISOString()
    : new Date().toISOString();
  const askedLog = String(formData.get("daily_log_id") ?? "").trim();
  const explicitLog = getDailyLog(askedLog)?.project_id === project.id ? askedLog : "";
  const diary = explicitLog
    ? null
    : getDailyLogByDate(project.id, tzDateIso(takenAt));
  const photo = addPhoto({
    org_id: session.org_id,
    project_id: project.id,
    caption,
    taken_at: takenAt,
    taken_by: session.full_name,
    url: fileUrl(file.id),
    lat: lat != null && lng != null ? lat : null,
    lng: lat != null && lng != null ? lng : null,
    file_id: file.id,
    daily_log_id: explicitLog || diary?.id || null,
  });
  await commitBeforeReply(session);
  return { ok: true as const, photo };
}
