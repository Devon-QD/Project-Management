/**
 * Pinned and recently opened projects for the sidebar (1.56.0). Kept in this
 * browser, per person; the server still decides which ones may be shown.
 */
export const MAX_SHORTCUTS = 6;
export const SHORTCUTS_EVENT = "pm-tu:project-shortcuts";

export type ProjectShortcuts = { pinned: string[]; recent: string[] };

const EMPTY: ProjectShortcuts = { pinned: [], recent: [] };
const key = (userId: string) => `pm-tu:project-shortcuts:${userId}`;

function ids(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === "string").slice(0, MAX_SHORTCUTS)
    : [];
}

export function readShortcuts(userId: string | null | undefined): ProjectShortcuts {
  if (!userId || typeof localStorage === "undefined") return EMPTY;
  try {
    const raw = JSON.parse(localStorage.getItem(key(userId)) ?? "{}") as Record<string, unknown> | null;
    return { pinned: ids(raw?.pinned), recent: ids(raw?.recent) };
  } catch {
    return EMPTY;
  }
}

function write(userId: string, next: ProjectShortcuts) {
  try {
    localStorage.setItem(key(userId), JSON.stringify(next));
  } catch {
    /* quota or private mode: shortcuts just are not kept */
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(SHORTCUTS_EVENT));
}

export function noteProjectVisit(userId: string | null | undefined, projectId: string) {
  if (!userId) return;
  const cur = readShortcuts(userId);
  if (cur.recent[0] === projectId) return;
  write(userId, {
    ...cur,
    recent: [projectId, ...cur.recent.filter((id) => id !== projectId)].slice(0, MAX_SHORTCUTS),
  });
}

/** Pins or unpins; the oldest pin gives way when the list is full. */
export function toggleProjectPin(userId: string | null | undefined, projectId: string) {
  if (!userId) return;
  const cur = readShortcuts(userId);
  const pinned = cur.pinned.includes(projectId)
    ? cur.pinned.filter((id) => id !== projectId)
    : [...cur.pinned, projectId].slice(-MAX_SHORTCUTS);
  write(userId, { ...cur, pinned });
}
