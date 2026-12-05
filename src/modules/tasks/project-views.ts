/**
 * Monday.com-style work views over the same project tasks.
 * Canonical paths — PHASE2–5 agents land pages under these routes.
 */

export const PROJECT_VIEW_IDS = [
  "table",
  "board",
  "gantt",
  "dependencies",
  "workload",
  "forecast",
  "roadmap",
] as const;

export type ProjectViewId = (typeof PROJECT_VIEW_IDS)[number];

export type ProjectViewDef = {
  id: ProjectViewId;
  label: string;
  /** Path suffixes under /projects/:id — first existing page.tsx wins. */
  suffixes: readonly string[];
};

/** Query keys preserved when switching views (shared filter stub). */
export const PROJECT_VIEW_PRESERVE_PARAMS = [
  "task",
  "due",
  "sort",
  "assignee",
] as const;

export const PROJECT_VIEWS: readonly ProjectViewDef[] = [
  { id: "table", label: "Table", suffixes: ["tasks"] },
  { id: "board", label: "Board", suffixes: ["tasks/board"] },
  { id: "gantt", label: "Gantt", suffixes: ["schedule"] },
  {
    id: "dependencies",
    label: "Dependencies",
    suffixes: ["tasks/dependencies", "schedule/dependencies"],
  },
  {
    id: "workload",
    label: "Workload",
    suffixes: ["tasks/workload", "schedule/workload"],
  },
  {
    id: "forecast",
    label: "Forecast",
    suffixes: ["insights", "tasks/forecast", "schedule/forecast"],
  },
  {
    id: "roadmap",
    label: "Roadmap",
    suffixes: ["roadmap", "tasks/roadmap"],
  },
] as const;

export type ProjectViewAvailability = Partial<
  Record<ProjectViewId, { suffix: string }>
>;

/** True when pathname is one of the multi-view work surfaces. */
export function isProjectWorkViewPath(pathname: string): boolean {
  return matchProjectView(pathname) != null;
}

/**
 * Longest matching view for a project pathname.
 * Exact table `/tasks` must not steal `/tasks/board` etc.
 */
export function matchProjectView(
  pathname: string
): { id: ProjectViewId; label: string } | null {
  const base = pathname.replace(/\/+$/, "") || pathname;
  const m = base.match(/^\/projects\/[^/]+(?:\/(.*))?$/);
  if (!m) return null;
  const rest = m[1] ?? "";
  if (!rest) return null;

  // Pop-out Gantt is chrome-less; not a switcher surface.
  if (/^schedule\/gantt$/.test(rest)) return null;

  let best: { id: ProjectViewId; label: string; len: number } | null = null;
  for (const view of PROJECT_VIEWS) {
    for (const suffix of view.suffixes) {
      if (rest === suffix || rest.startsWith(`${suffix}/`)) {
        if (!best || suffix.length > best.len) {
          best = { id: view.id, label: view.label, len: suffix.length };
        }
      }
    }
  }
  return best ? { id: best.id, label: best.label } : null;
}

/** Build href for a view, carrying shared filter query params. */
export function projectViewHref(
  projectId: string,
  suffix: string,
  searchParams?: URLSearchParams | ReadonlyURLSearchParams | null
): string {
  const path = `/projects/${projectId}/${suffix}`;
  if (!searchParams) return path;
  const next = new URLSearchParams();
  for (const key of PROJECT_VIEW_PRESERVE_PARAMS) {
    const v = searchParams.get(key);
    if (v) next.set(key, v);
  }
  const qs = next.toString();
  return qs ? `${path}?${qs}` : path;
}

/** Minimal ReadonlyURLSearchParams duck type (avoids next/navigation in tests). */
type ReadonlyURLSearchParams = {
  get(name: string): string | null;
};
