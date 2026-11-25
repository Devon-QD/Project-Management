"use server";

import { z } from "zod";

import { DEMO_PROJECT_ID, ensureDemoSeed } from "@/lib/demo/seed";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import {
  copyFromYesterday,
  createDailyLog,
  listDailyLogs,
} from "@/modules/field/daily-logs";
import { addPhoto, listPhotos } from "@/modules/field/photos";

export async function listDailyLogsAction(projectId?: string) {
  const session = await requireSession();
  await requirePermission(session, "field.view");
  ensureDemoSeed();
  return listDailyLogs(projectId ?? DEMO_PROJECT_ID);
}

export async function createDailyLogAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "field.create");
  ensureDemoSeed();
  const projectId = String(formData.get("project_id") ?? "").trim() || DEMO_PROJECT_ID;
  const copy = formData.get("copy_yesterday") === "on";
  const today = String(formData.get("log_date") ?? new Date().toISOString().slice(0, 10));
  if (copy) {
    return {
      ok: true as const,
      log: copyFromYesterday({
        org_id: session.org_id,
        project_id: projectId,
        today,
        created_by: session.full_name,
        weather: String(formData.get("weather") ?? "") || undefined,
      }),
    };
  }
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
  const log = createDailyLog({
    org_id: session.org_id,
    project_id: projectId,
    temperature_c: 30,
    created_by: session.full_name,
    ...parsed.data,
  });
  return { ok: true as const, log };
}

export async function listPhotosAction(projectId?: string) {
  const session = await requireSession();
  await requirePermission(session, "field.view");
  ensureDemoSeed();
  return listPhotos(projectId ?? DEMO_PROJECT_ID);
}

export async function addPhotoAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "field.create");
  ensureDemoSeed();
  const projectId = String(formData.get("project_id") ?? "").trim() || DEMO_PROJECT_ID;
  const caption = String(formData.get("caption") ?? "Site photo");
  const photo = addPhoto({
    org_id: session.org_id,
    project_id: projectId,
    caption,
    taken_at: new Date().toISOString(),
    taken_by: session.full_name,
    url: "/placeholder-photo.svg",
    lat: 10.683,
    lng: -61.633,
  });
  return { ok: true as const, photo };
}
