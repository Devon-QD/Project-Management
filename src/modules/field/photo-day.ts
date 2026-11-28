/** Client-safe diary/photo date grouping (America/Port_of_Spain calendar day). */

export type PhotoDayRow = {
  taken_at: string;
  daily_log_id?: string | null;
};

export function photoTakenDate(takenAt: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Port_of_Spain",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(takenAt));
}

export function photosForDiaryDay<T extends PhotoDayRow>(
  photos: T[],
  logId: string | null,
  logDate: string
): T[] {
  return photos.filter((p) => {
    if (logId && p.daily_log_id === logId) return true;
    if (p.daily_log_id && p.daily_log_id !== logId) return false;
    return photoTakenDate(p.taken_at) === logDate;
  });
}
