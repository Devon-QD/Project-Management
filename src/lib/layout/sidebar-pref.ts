export const SIDEBAR_COLLAPSED_STORAGE_KEY = "pm-tu:sidebar-collapsed";

function storageAvailable(): boolean {
  return typeof localStorage !== "undefined";
}

export function readSidebarCollapsed(): boolean {
  if (!storageAvailable()) return false;
  try {
    const raw = localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY);
    return raw === "1" || raw === "true";
  } catch {
    return false;
  }
}

export function writeSidebarCollapsed(collapsed: boolean): void {
  if (!storageAvailable()) return;
  try {
    localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, collapsed ? "1" : "0");
  } catch {
    /* quota / private mode — ignore */
  }
}