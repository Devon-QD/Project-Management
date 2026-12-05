/**
 * Project presence (1.13.0): who else has this project open, and on which
 * tab. Shared by the server (presence.ts, the stream) and the browser.
 */

export type ProjectViewer = {
  userId: string;
  name: string;
  role: string | null;
  /** Tabs they have open on this project, e.g. ["Schedule · Gantt"]. */
  views: string[];
};

/** Sent over /api/live/stream as `event: presence` when the list changes. */
export type PresencePush = {
  orgId: string;
  projectId: string;
  viewers: ProjectViewer[];
};

/** Cross-worker presence fan-out rides its own NOTIFY channel. */
export const PRESENCE_CHANNEL = "pm_tu_presence";

/** entity_type of a project-wide presence row in user_presence. */
export const PROJECT_PRESENCE_TYPE = "project";

/** Browser ids and tab ids: what the presence route and stream accept. */
export const PRESENCE_ID_RE = /^[\w-]{6,64}$/;

export const VIEW_LABEL_MAX = 48;

/** A tab label from the browser, cleaned: plain text, one line, short. */
export function cleanViewLabel(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw
    .replace(/[^\p{L}\p{N} ·()&/'-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, VIEW_LABEL_MAX);
  return s || null;
}

/** "Schedule · Gantt": the tab, plus the work view when it adds something. */
export function presenceViewLabel(section: string, view: string | null) {
  if (!view || view.toLowerCase() === section.toLowerCase()) return section;
  return `${section} · ${view}`;
}

/** Everyone but me (the stream sends each person the list without them). */
export function othersOnly(viewers: ProjectViewer[], userId: string) {
  return viewers.filter((v) => v.userId !== userId);
}

/** "Kevin Ramdial is viewing Schedule · Gantt" / "… Tasks and Budget". */
export function describeViewer(v: Pick<ProjectViewer, "name" | "views">) {
  const views = v.views.filter(Boolean);
  if (!views.length) return `${v.name} is viewing this project`;
  if (views.length === 1) return `${v.name} is viewing ${views[0]}`;
  return `${v.name} is viewing ${views.slice(0, -1).join(", ")} and ${views[views.length - 1]}`;
}

export function parsePresencePush(raw: unknown): PresencePush | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.orgId !== "string" || typeof o.projectId !== "string")
    return null;
  if (!Array.isArray(o.viewers)) return null;
  const viewers: ProjectViewer[] = [];
  for (const v of o.viewers.slice(0, 50)) {
    if (!v || typeof v !== "object") continue;
    const r = v as Record<string, unknown>;
    if (typeof r.userId !== "string" || typeof r.name !== "string") continue;
    viewers.push({
      userId: r.userId,
      name: r.name,
      role: typeof r.role === "string" ? r.role : null,
      views: Array.isArray(r.views)
        ? r.views.filter((x): x is string => typeof x === "string").slice(0, 6)
        : [],
    });
  }
  return { orgId: o.orgId, projectId: o.projectId, viewers };
}
