import { describe, expect, it } from "vitest";

import {
  copyFromYesterday,
  deleteDailyLog,
  getDailyLog,
  getDailyLogByDate,
  upsertDailyLog,
} from "@/modules/field/daily-logs";
import { addPhoto, getPhoto, listPhotosForDiary } from "@/modules/field/photos";
import { photosForDiaryDay } from "@/modules/field/photo-day";
import { dismissLinkedNotices } from "@/modules/notifications/dismiss";
import { listAllNotificationsRaw, pushNotification } from "@/modules/notifications/store";
import "@/modules/notifications/targets";

const ORG = "00000000-0000-4000-8000-000000000001";

describe("site diary", () => {
  it("keeps one row per project per date", () => {
    const projectId = crypto.randomUUID();
    const a = upsertDailyLog({
      org_id: ORG,
      project_id: projectId,
      log_date: "2026-11-26",
      weather: "Fair",
      temperature_c: 30,
      summary: "Poured pile cap",
      workforce: 8,
      created_by: "Site",
    });
    const b = upsertDailyLog({
      org_id: ORG,
      project_id: projectId,
      log_date: "2026-11-26",
      weather: "Rain",
      temperature_c: 27,
      summary: "Stopped for rain",
      workforce: 4,
      created_by: "Site",
    });
    expect(b.id).toBe(a.id);
    expect(getDailyLogByDate(projectId, "2026-11-26")?.weather).toBe("Rain");
    expect(b.updated_at).toBeTruthy();
  });

  it("copy from yesterday does not invent a second list of tasks", () => {
    const projectId = crypto.randomUUID();
    upsertDailyLog({
      org_id: ORG,
      project_id: projectId,
      log_date: "2026-11-25",
      weather: "Clear",
      temperature_c: 31,
      summary: "Strip-out west",
      workforce: 12,
      created_by: "Site",
    });
    const copy = copyFromYesterday({
      org_id: ORG,
      project_id: projectId,
      today: "2026-11-26",
      created_by: "Site",
    });
    expect(copy.summary).toContain("Strip-out west");
    expect(copy.workforce).toBe(12);
  });

  it("groups photos by diary day and unlink on delete", () => {
    const projectId = crypto.randomUUID();
    const log = upsertDailyLog({
      org_id: ORG,
      project_id: projectId,
      log_date: "2026-11-26",
      weather: "Fair",
      temperature_c: 30,
      summary: "Works",
      workforce: 6,
      created_by: "Site",
    });
    const photo = addPhoto({
      org_id: ORG,
      project_id: projectId,
      caption: "Pour",
      taken_at: "2026-11-26T14:00:00Z",
      taken_by: "Site",
      url: "/x",
      lat: null,
      lng: null,
      file_id: null,
      daily_log_id: log.id,
    });
    expect(listPhotosForDiary(projectId, log.id, "2026-11-26").some((p) => p.id === photo.id)).toBe(
      true
    );
    expect(
      photosForDiaryDay([photo], log.id, "2026-11-26").map((p) => p.id)
    ).toEqual([photo.id]);
    deleteDailyLog(log.id);
    expect(getDailyLog(log.id)).toBeNull();
    expect(getPhoto(photo.id)?.daily_log_id).toBeNull();
  });

  it("clears diary notifications on delete", () => {
    const projectId = crypto.randomUUID();
    const userId = crypto.randomUUID();
    const log = upsertDailyLog({
      org_id: ORG,
      project_id: projectId,
      log_date: "2026-11-20",
      weather: "Fair",
      temperature_c: 29,
      summary: "Works",
      workforce: 5,
      created_by: "Site",
    });
    pushNotification({
      org_id: ORG,
      user_id: userId,
      title: "Site diary 2026-11-20",
      body: "filed",
      event_key: "daily_log.submitted",
      project_id: projectId,
      entity_type: "daily_log",
      entity_id: log.id,
      channels: ["in_app"],
    });
    expect(listAllNotificationsRaw().some((n) => n.entity_id === log.id && !n.read_at)).toBe(true);
    deleteDailyLog(log.id);
    dismissLinkedNotices({ entityType: "daily_log", entityId: log.id });
    expect(listAllNotificationsRaw().some((n) => n.entity_id === log.id && !n.read_at)).toBe(false);
  });
});
