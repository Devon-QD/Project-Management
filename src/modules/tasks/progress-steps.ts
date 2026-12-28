/** Four one-tap answers: where it is now (or the ten below), then onward. */
export function progressSteps(progress: number): number[] {
  const from = Math.max(0, Math.min(70, Math.floor(progress / 10) * 10));
  return from === 70 ? [70, 80, 90, 100] : [from, from + 10, from + 20, 100];
}

export const HOLD_UPS = ["Nothing", "Weather", "Materials", "People", "Access"] as const;
export type HoldUp = (typeof HOLD_UPS)[number];

/** What a site update says in the task's conversation; empty = nothing to say. */
export function siteUpdateComment(hold: HoldUp, note: string, photos: number): string {
  const parts = [
    hold === "Nothing" ? "" : `Held up by ${hold.toLowerCase()}.`,
    note.trim(),
    photos ? `Added ${photos} photo${photos === 1 ? "" : "s"}.` : "",
  ];
  return parts.filter(Boolean).join(" ");
}
