import type { DependencyType } from "@/modules/tasks/store";
import type { CanonicalSchedule } from "@/modules/schedule/import/types";
import { decodeXml } from "@/modules/schedule/import/xml-util";

/**
 * MPXJ 16.11's GanttProject reader only keeps <depend> links on top-level
 * tasks; every link from a nested task is dropped (HouseBuildingSample.gan:
 * 17 links in, 3 out). Read the links straight from the .gan XML and add the
 * missing ones. MPXJ gives each GanttProject task UID = id + 1; we confirm by
 * name and fall back to a name match.
 *
 * GanttProject depend types: 1 SS · 2 FS · 3 FF · 4 SF; `difference` = lag days.
 */
const GP_TYPE: Record<string, DependencyType> = { "1": "SS", "2": "FS", "3": "FF", "4": "SF" };

type GanLink = { from: number; to: number; type: DependencyType; lag: number };

export function ganttProjectLinks(xml: string): {
  names: Map<number, string>;
  links: GanLink[];
} {
  const names = new Map<number, string>();
  const links: GanLink[] = [];
  const stack: number[] = [];
  const re = /<task\b([^>]*?)(\/?)>|<\/task>|<depend\b([^>]*?)\/?>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (m[0].startsWith("</task")) {
      stack.pop();
    } else if (m[0].startsWith("<task")) {
      const id = Number(m[1]!.match(/\bid="(\d+)"/)?.[1]);
      const name = decodeXml(m[1]!.match(/\bname="([^"]*)"/)?.[1] ?? "");
      if (Number.isFinite(id)) names.set(id, name.trim());
      if (m[2] !== "/") stack.push(id);
    } else {
      const attrs = m[3] ?? "";
      const to = Number(attrs.match(/\bid="(\d+)"/)?.[1]);
      const from = stack[stack.length - 1];
      if (from == null || !Number.isFinite(to)) continue;
      links.push({
        from,
        to,
        type: GP_TYPE[attrs.match(/\btype="(\d)"/)?.[1] ?? "2"] ?? "FS",
        lag: Math.round(Number(attrs.match(/\bdifference="(-?\d+)"/)?.[1] ?? 0)) || 0,
      });
    }
  }
  return { names, links };
}

/** Add links MPXJ dropped. Returns how many were restored. */
export function restoreGanttProjectLinks(
  parsed: CanonicalSchedule,
  ganXml: string
): number {
  const { names, links } = ganttProjectLinks(ganXml);
  const byUid = new Map(parsed.tasks.map((t) => [t.uid, t]));
  const byName = new Map<string, number[]>();
  for (const t of parsed.tasks) {
    const k = t.name.trim().toLowerCase();
    byName.set(k, [...(byName.get(k) ?? []), t.uid]);
  }
  const uidFor = (ganId: number): number | null => {
    const name = (names.get(ganId) ?? "").toLowerCase();
    const guess = byUid.get(ganId + 1);
    if (guess && guess.name.trim().toLowerCase() === name) return guess.uid;
    const hits = byName.get(name);
    return hits?.length === 1 ? hits[0]! : null;
  };
  let restored = 0;
  for (const l of links) {
    const fromUid = uidFor(l.from);
    const toUid = uidFor(l.to);
    if (fromUid == null || toUid == null || fromUid === toUid) continue;
    const succ = byUid.get(toUid)!;
    if (succ.predecessors.some((p) => p.uid === fromUid)) continue;
    succ.predecessors.push({ uid: fromUid, type: l.type, lagDays: l.lag });
    restored += 1;
  }
  return restored;
}
