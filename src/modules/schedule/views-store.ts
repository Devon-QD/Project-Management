/**
 * Saved Gantt views (schedule_views). A view is a name plus the Gantt's
 * settings (filter, columns, zoom, date window, overlays). Private views
 * belong to their owner; shared views are seen by everyone on the project
 * and changed only by people who can edit the schedule.
 */
import { persistGlobal, persistentArray, touch } from "@/lib/persistence/state";
import {
  parseViewSettings,
  type GanttViewSettings,
} from "@/modules/schedule/view-settings";

export const VIEW_NAME_MAX = 80;
/** Per person per project, and shared per project: plenty, and bounds the menu. */
export const MAX_VIEWS = 50;

export type ScheduleView = {
  id: string;
  org_id: string;
  project_id: string;
  name: string;
  /** User id of whoever saved it. */
  owner: string | null;
  shared: boolean;
  settings: GanttViewSettings;
  created_at: string;
  updated_at: string;
};

/** What the client gets: the row plus what this person may do with it. */
export type ScheduleViewListItem = ScheduleView & {
  mine: boolean;
  canChange: boolean;
};

const views: ScheduleView[] = persistentArray<ScheduleView>(
  "schedule_views",
  () => []
);

function kick() {
  touch("schedule_views");
  persistGlobal().kick?.();
}

function nowIso() {
  return new Date().toISOString();
}

export function cleanViewName(name: string) {
  return name.replace(/\s+/g, " ").trim().slice(0, VIEW_NAME_MAX);
}

function readRow(v: ScheduleView): ScheduleView {
  return { ...v, shared: Boolean(v.shared), settings: parseViewSettings(v.settings) };
}

/**
 * Who may see or change a view. Shared: everyone on the project sees it,
 * schedule editors change it. Private: the owner only.
 */
export function viewAccess(
  view: Pick<ScheduleView, "owner" | "shared">,
  who: { userId: string; canEditShared: boolean }
) {
  const mine = view.owner === who.userId;
  const see = view.shared || mine;
  const change = view.shared ? who.canEditShared : mine;
  return { see, change, mine };
}

export function getScheduleView(id: string): ScheduleView | null {
  const v = views.find((x) => x.id === id);
  return v ? readRow(v) : null;
}

/** Every view on the project (both kinds, everyone's). */
export function listProjectViews(projectId: string): ScheduleView[] {
  return views.filter((v) => v.project_id === projectId).map(readRow);
}

/** Shared views first, then this person's own; each by name. */
export function listViewsFor(
  projectId: string,
  who: { userId: string; canEditShared: boolean }
): ScheduleViewListItem[] {
  return listProjectViews(projectId)
    .map((v) => ({ v, a: viewAccess(v, who) }))
    .filter(({ a }) => a.see)
    .sort(
      (x, y) =>
        Number(y.v.shared) - Number(x.v.shared) ||
        x.v.name.localeCompare(y.v.name, undefined, { sensitivity: "base" })
    )
    .map(({ v, a }) => ({ ...v, mine: a.mine, canChange: a.change }));
}

/**
 * True when the name is already used in the same list: among the shared
 * views, or among this owner's private ones. Case and spacing don't count.
 */
export function viewNameTaken(input: {
  projectId: string;
  name: string;
  shared: boolean;
  owner: string;
  exceptId?: string;
}) {
  const key = cleanViewName(input.name).toLowerCase();
  return views.some(
    (v) =>
      v.project_id === input.projectId &&
      v.id !== input.exceptId &&
      Boolean(v.shared) === input.shared &&
      (input.shared || v.owner === input.owner) &&
      cleanViewName(v.name).toLowerCase() === key
  );
}

export function countViews(input: { projectId: string; shared: boolean; owner: string }) {
  return views.filter(
    (v) =>
      v.project_id === input.projectId &&
      Boolean(v.shared) === input.shared &&
      (input.shared || v.owner === input.owner)
  ).length;
}

export function createScheduleView(input: {
  org_id: string;
  project_id: string;
  name: string;
  owner: string | null;
  shared: boolean;
  settings: unknown;
  id?: string;
}): ScheduleView {
  const ts = nowIso();
  const row: ScheduleView = {
    id: input.id ?? crypto.randomUUID(),
    org_id: input.org_id,
    project_id: input.project_id,
    name: cleanViewName(input.name),
    owner: input.owner,
    shared: input.shared,
    settings: parseViewSettings(input.settings),
    created_at: ts,
    updated_at: ts,
  };
  views.push(row);
  kick();
  return readRow(row);
}

export function updateScheduleView(
  id: string,
  patch: { name?: string; settings?: unknown }
): ScheduleView | null {
  const row = views.find((v) => v.id === id);
  if (!row) return null;
  if (patch.name !== undefined) row.name = cleanViewName(patch.name);
  if (patch.settings !== undefined) row.settings = parseViewSettings(patch.settings);
  row.updated_at = nowIso();
  kick();
  return readRow(row);
}

export function deleteScheduleView(id: string): ScheduleView | null {
  const i = views.findIndex((v) => v.id === id);
  if (i < 0) return null;
  const [gone] = views.splice(i, 1);
  kick();
  return gone ? readRow(gone) : null;
}
