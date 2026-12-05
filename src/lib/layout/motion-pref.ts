/**
 * In-app Animations setting (profile menu → Animations).
 *
 * "system" follows the device's reduced-motion setting; "on" and "off"
 * override it. The resolved value lives on <html data-motion="full|reduce">,
 * set before first paint by MOTION_BOOT_SCRIPT, so CSS should key reduced
 * motion off `html[data-motion="reduce"]` instead of the media query.
 */
export type MotionPreference = "system" | "on" | "off";
export type ResolvedMotion = "full" | "reduce";

export const MOTION_STORAGE_KEY = "pm-tu:motion";
const REDUCE_QUERY = "(prefers-reduced-motion: reduce)";

export function parseMotionPreference(raw: string | null | undefined): MotionPreference {
  return raw === "on" || raw === "off" ? raw : "system";
}

export function resolveMotion(
  pref: MotionPreference,
  deviceReduces: boolean
): ResolvedMotion {
  if (pref === "on") return "full";
  if (pref === "off") return "reduce";
  return deviceReduces ? "reduce" : "full";
}

export function deviceReducesMotion(): boolean {
  try {
    return window.matchMedia(REDUCE_QUERY).matches;
  } catch {
    return false;
  }
}

export function readMotionPreference(): MotionPreference {
  try {
    return parseMotionPreference(localStorage.getItem(MOTION_STORAGE_KEY));
  } catch {
    return "system";
  }
}

export function writeMotionPreference(pref: MotionPreference): void {
  try {
    if (pref === "system") localStorage.removeItem(MOTION_STORAGE_KEY);
    else localStorage.setItem(MOTION_STORAGE_KEY, pref);
  } catch {
    /* quota / private mode: the setting lasts for this page only */
  }
}

export function applyMotion(pref: MotionPreference = readMotionPreference()): void {
  document.documentElement.dataset.motion = resolveMotion(
    pref,
    deviceReducesMotion()
  );
}

/** True when animations should play right now (resolved setting). */
export function motionAllowed(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.dataset.motion !== "reduce";
}

/**
 * Inline <head> script: same resolution as applyMotion, before first paint,
 * and kept current when the device setting or another tab changes it.
 */
export const MOTION_BOOT_SCRIPT = `(function(){try{var d=document.documentElement,q=window.matchMedia(${JSON.stringify(
  REDUCE_QUERY
)}),k=${JSON.stringify(
  MOTION_STORAGE_KEY
)};function a(){var p=null;try{p=localStorage.getItem(k)}catch(e){}d.setAttribute("data-motion",p==="on"?"full":p==="off"?"reduce":q.matches?"reduce":"full")}a();q.addEventListener("change",a);window.addEventListener("storage",function(e){if(e.key===k)a()})}catch(e){}})();`;
