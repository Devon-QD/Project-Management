import { matchProjectView } from "@/modules/tasks/project-views";

export type ProjectSectionItem = {
  href: string;
  label: string;
};

export function isTabActive(
  pathname: string,
  href: string,
  overviewHref: string
) {
  if (href === overviewHref) {
    return pathname === overviewHref;
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Second-monitor Gantt chart at /projects/{id}/schedule/gantt. */
export function isGanttPopoutPath(pathname: string): boolean {
  return /\/projects\/[^/]+\/schedule\/gantt\/?$/.test(pathname);
}

/**
 * Longest matching tab label for the current project path.
 * Work views without their own project tab (Roadmap / Forecast) use the
 * view switcher label so the header does not fall back to Overview.
 */
export function activeProjectSection(
  pathname: string,
  items: readonly ProjectSectionItem[],
  overviewHref: string
): string {
  if (isGanttPopoutPath(pathname)) return "Gantt";
  const matches = items.filter((t) =>
    isTabActive(pathname, t.href, overviewHref)
  );
  matches.sort((a, b) => b.href.length - a.href.length);
  if (matches[0]) return matches[0].label;
  const view = matchProjectView(pathname);
  if (view) return view.label;
  return "Overview";
}

/** True when a nested PageHeader title restates the active tab. */
export function sectionTitleMatches(title: string, section: string) {
  const a = title.trim().toLowerCase();
  const b = section.trim().toLowerCase();
  if (!a || !b) return false;
  return a === b || a.startsWith(`${b} `) || b.startsWith(`${a} `);
}
