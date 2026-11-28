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

/** Longest matching tab label for the current project path. */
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
  return matches[0]?.label ?? "Overview";
}

/** True when a nested PageHeader title restates the active tab. */
export function sectionTitleMatches(title: string, section: string) {
  const a = title.trim().toLowerCase();
  const b = section.trim().toLowerCase();
  if (!a || !b) return false;
  return a === b || a.startsWith(`${b} `) || b.startsWith(`${a} `);
}
