import { randomUUID } from "node:crypto";
import { dismissLinkedNotices } from "@/modules/notifications/dismiss";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { DEMO_PROJECT_ID } from "@/lib/demo/seed";
import { persistGlobal, persistentArray } from "@/lib/persistence/state";
import { photoTakenDate, photosForDiaryDay } from "@/modules/field/photo-day";

export type SitePhoto = {
  id: string;
  org_id: string;
  project_id: string;
  caption: string;
  taken_at: string;
  taken_by: string;
  /** `/api/files/<file_id>` for uploads; legacy seed rows keep a placeholder. */
  url: string;
  lat: number | null;
  lng: number | null;
  file_id: string | null;
  daily_log_id?: string | null;
  deleted_at?: string | null;
};

const photos: SitePhoto[] = persistentArray<SitePhoto>("site_photos", () => [
  {
    id: randomUUID(),
    org_id: DEMO_ORG_ID,
    project_id: DEMO_PROJECT_ID,
    caption: "West berth strip-out",
    taken_at: "2026-01-09T14:00:00Z",
    taken_by: "Sara Site",
    url: "/placeholder-photo.svg",
    lat: 10.683,
    lng: -61.633,
    file_id: null,
    daily_log_id: null,
    deleted_at: null,
  },
]);

function live(row: SitePhoto) {
  return !row.deleted_at;
}

export function listPhotos(projectId: string) {
  return photos.filter((p) => p.project_id === projectId && live(p));
}

export function getPhoto(id: string) {
  const row = photos.find((p) => p.id === id);
  return row && live(row) ? row : null;
}

export function photoLogDate(photo: Pick<SitePhoto, "taken_at">) {
  return photoTakenDate(photo.taken_at);
}

/** Photos on a diary day: explicit FK, else same calendar date as the log. */
export function listPhotosForDiary(
  projectId: string,
  logId: string | null,
  logDate: string
) {
  return photosForDiaryDay(listPhotos(projectId), logId, logDate);
}

export function addPhoto(input: Omit<SitePhoto, "id">) {
  const row: SitePhoto = {
    daily_log_id: input.daily_log_id ?? null,
    deleted_at: null,
    ...input,
    id: randomUUID(),
  };
  photos.push(row);
  persistGlobal().kick?.();
  return row;
}

export function attachPhotoToLog(photoId: string, dailyLogId: string | null) {
  const row = getPhoto(photoId);
  if (!row) return null;
  row.daily_log_id = dailyLogId;
  persistGlobal().kick?.();
  return row;
}

export function unlinkPhotosForLog(dailyLogId: string) {
  let n = 0;
  for (const p of photos) {
    if (p.daily_log_id === dailyLogId) {
      p.daily_log_id = null;
      n += 1;
    }
  }
  if (n) persistGlobal().kick?.();
  return n;
}

export function deletePhoto(id: string) {
  const row = getPhoto(id);
  if (!row) return null;
  row.deleted_at = new Date().toISOString();
  persistGlobal().kick?.();
  dismissLinkedNotices({ entityType: "site_photo", entityId: id });
  return row;
}
