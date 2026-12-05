/**
 * Notes pane (1.14.0): where it is offered, how wide it is, and what the
 * browser remembers about it. Pure, so it is unit tested.
 */

/** Width of the pane's resize handle (the Gantt split handle, see gantt.module.css). */
export const NOTES_DOCK_HANDLE_PX = 10;
export const NOTES_DOCK_DEFAULT_PX = 420;
export const NOTES_DOCK_MIN_PX = 320;
export const NOTES_DOCK_MAX_PX = 760;
/** Below this the pane is a full-screen sheet. */
export const NOTES_PHONE_MAX_PX = 767;

const WIDTH_KEY = "pm-tu:notes-dock:width";
const OPEN_KEY = "pm-tu:notes-dock:open";

/** Schedule / Gantt, Tasks (any view) and Documents. */
export function notesDockAvailable(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return /^\/projects\/[^/]+\/(?:schedule|tasks|documents)(?:\/|$)/.test(pathname);
}

/** The pane never takes more than 60% of the window, nor squeezes below its minimum. */
export function clampDockWidth(px: number, viewportPx: number): number {
  const max = Math.max(
    NOTES_DOCK_MIN_PX,
    Math.min(NOTES_DOCK_MAX_PX, Math.round(viewportPx * 0.6))
  );
  if (!Number.isFinite(px)) return Math.min(NOTES_DOCK_DEFAULT_PX, max);
  return Math.round(Math.min(max, Math.max(NOTES_DOCK_MIN_PX, px)));
}

/** Width from the pointer on the handle at the pane's left edge. */
export function dockWidthFromPointer(
  clientX: number,
  containerRight: number,
  viewportPx: number
): number {
  return clampDockWidth(containerRight - clientX - NOTES_DOCK_HANDLE_PX / 2, viewportPx);
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readDockWidth(viewportPx: number): number {
  const raw = storage()?.getItem(WIDTH_KEY);
  return clampDockWidth(raw ? Number(raw) : NOTES_DOCK_DEFAULT_PX, viewportPx);
}

export function writeDockWidth(px: number) {
  try {
    storage()?.setItem(WIDTH_KEY, String(Math.round(px)));
  } catch {
    /* private mode / quota */
  }
}

export function readDockOpen(): boolean {
  return storage()?.getItem(OPEN_KEY) === "1";
}

export function writeDockOpen(open: boolean) {
  try {
    if (open) storage()?.setItem(OPEN_KEY, "1");
    else storage()?.removeItem(OPEN_KEY);
  } catch {
    /* private mode / quota */
  }
}

export function notesPopoutUrl(projectId: string, noteId?: string | null) {
  const q = noteId ? `?note=${encodeURIComponent(noteId)}` : "";
  return `/projects/${projectId}/notes${q}`;
}

export function notesChannelName(projectId: string) {
  return `pm-tu-notes:${projectId}`;
}

/**
 * Lines of `mine` that `theirs` does not have (each line counted as often
 * as it appears), in order. After a conflict, "Add my missing lines" puts
 * these under their version so nothing typed is lost.
 */
export function missingLines(mine: string, theirs: string): string[] {
  const have = new Map<string, number>();
  for (const line of theirs.split(/\r?\n/)) {
    const k = line.trimEnd();
    have.set(k, (have.get(k) ?? 0) + 1);
  }
  const out: string[] = [];
  for (const line of mine.split(/\r?\n/)) {
    const k = line.trimEnd();
    if (!k.trim()) continue;
    const n = have.get(k) ?? 0;
    if (n > 0) have.set(k, n - 1);
    else out.push(line);
  }
  return out;
}
