import { addDaysIso, computeCpm, cpmDurationDays, cpmConstraintOffset, cpmDeadlineOffset, cpmLinks, type CpmResult } from "@/lib/schedule/cpm";
import { deadlineDate } from "@/lib/schedule/deadline";
import type { WorkCalendar } from "@/lib/working-days";
import {
  DEPENDENCY_TYPES,
  dependencyList,
  formatLink,
  linkLag,
  linkType,
  wouldCreateCycle,
} from "@/modules/tasks/dependencies";
import type { DependencyType, Task, TaskDependency } from "@/modules/tasks/store";

export type { DependencyType };

export type MasterInterfaceLink = {
  id: string;
  org_id?: string | null;
  master_id: string;
  pred_task_id: string;
  succ_task_id: string;
  type: DependencyType;
  lag_days: number;
};

export type InterfaceEnd = {
  id: string;
  title: string;
  wbs: string | null;
  project_id: string;
  project_code: string;
  project_name: string;
  start: string | null;
  end: string | null;
};

export type InterfaceLinkView = MasterInterfaceLink & {
  pred: InterfaceEnd;
  succ: InterfaceEnd;
  label: string;
};

export type CpmOverlay = {
  id: string;
  start: string;
  finish: string;
  storedStart: string | null;
  storedFinish: string | null;
  wouldMove: boolean;
};

const DAY_MS = 86_400_000;
const dayNum = (iso: string) =>
  Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY_MS);
const dayIso = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);

export function asInterfaceType(value: string | null | undefined): DependencyType {
  return value && DEPENDENCY_TYPES.includes(value as DependencyType)
    ? (value as DependencyType)
    : "FS";
}

export function interfaceLabel(link: Pick<MasterInterfaceLink, "type" | "lag_days">) {
  return formatLink({
    depends_on_task_id: "",
    type: asInterfaceType(link.type),
    lag_days: link.lag_days,
  });
}

export function extraDependencies(
  taskId: string,
  links: Pick<MasterInterfaceLink, "pred_task_id" | "succ_task_id" | "type" | "lag_days">[]
): TaskDependency[] {
  return links
    .filter((l) => l.succ_task_id === taskId)
    .map((l) => ({
      depends_on_task_id: l.pred_task_id,
      type: asInterfaceType(l.type),
      lag_days: l.lag_days,
    }));
}

/** In-project deps plus interface predecessors — used for cycle checks and overlay. */
export function withInterfaceDeps<T extends Pick<Task, "id" | "dependencies">>(
  tasks: T[],
  links: Pick<MasterInterfaceLink, "pred_task_id" | "succ_task_id" | "type" | "lag_days">[]
): T[] {
  return tasks.map((t) => ({
    ...t,
    dependencies: [...dependencyList(t), ...extraDependencies(t.id, links)],
  }));
}

export function interfaceWouldCycle(
  tasks: Pick<Task, "id" | "dependencies">[],
  links: Pick<MasterInterfaceLink, "pred_task_id" | "succ_task_id" | "type" | "lag_days">[],
  successorId: string,
  predecessorId: string
) {
  return wouldCreateCycle(withInterfaceDeps(tasks, links), successorId, predecessorId);
}

/**
 * Path of task ids that would close if `predecessorId` → `successorId` were
 * added: successor … predecessor successor. Null when the edge is safe.
 */
export function cyclePathIds(
  tasks: Pick<Task, "id" | "dependencies">[],
  successorId: string,
  predecessorId: string
): string[] | null {
  if (successorId === predecessorId) return [successorId, successorId];
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const parent = new Map<string, string>();
  const seen = new Set<string>();
  const stack = [predecessorId];
  let found = false;
  while (stack.length) {
    const id = stack.pop()!;
    if (id === successorId) {
      found = true;
      break;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    for (const d of dependencyList(byId.get(id))) {
      const pred = d.depends_on_task_id;
      if (!parent.has(pred)) parent.set(pred, id);
      stack.push(pred);
    }
  }
  if (!found) return null;
  const path = [successorId];
  let cur = successorId;
  const guard = tasks.length + 2;
  for (let i = 0; i < guard && cur !== predecessorId; i++) {
    const next = parent.get(cur);
    if (!next) return null;
    path.push(next);
    cur = next;
  }
  if (cur !== predecessorId) return null;
  path.push(successorId);
  return path;
}

export function cyclePathMessage(
  tasks: Pick<Task, "id" | "title" | "dependencies">[],
  links: Pick<MasterInterfaceLink, "pred_task_id" | "succ_task_id" | "type" | "lag_days">[],
  successorId: string,
  predecessorId: string,
  codeOf: (taskId: string) => string
): string | null {
  const graph = withInterfaceDeps(tasks, links);
  const ids = cyclePathIds(graph, successorId, predecessorId);
  if (!ids) return null;
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const hop = (id: string) => {
    const t = byId.get(id);
    const title = t?.title ?? id;
    const code = codeOf(id);
    return code ? `“${title}” (${code})` : `“${title}”`;
  };
  return `Circular interface: ${ids.map(hop).join(" → ")}.`;
}

type Dated = { s: number; e: number };

function storedDates(t: Pick<Task, "start_date" | "end_date">): Dated | null {
  if (!t.start_date && !t.end_date) return null;
  const s = dayNum(t.start_date ?? t.end_date!);
  const e = dayNum(t.end_date ?? t.start_date!);
  return { s, e: Math.max(s, e) };
}

/**
 * Push-only overlay: stored dates stay, interface (+ in-project) links may
 * force a successor later. Never writes dates. Locked tasks still overlay.
 */
export function computeInterfaceOverlay(
  tasks: Task[],
  links: Pick<MasterInterfaceLink, "pred_task_id" | "succ_task_id" | "type" | "lag_days">[]
): CpmOverlay[] {
  if (!links.length) return [];
  const grafted = withInterfaceDeps(tasks, links);
  const byId = new Map(grafted.map((t) => [t.id, t]));
  const successors = new Map<string, Task[]>();
  for (const t of grafted) {
    for (const d of dependencyList(t)) {
      const list = successors.get(d.depends_on_task_id) ?? [];
      list.push(t);
      successors.set(d.depends_on_task_id, list);
    }
  }
  const dates = new Map<string, Dated>();
  const datesOf = (t: Task) => {
    const cur = dates.get(t.id);
    if (cur) return cur;
    return storedDates(t);
  };

  const seeds = new Set(links.map((l) => l.pred_task_id));
  const queue = [...seeds];
  const seen = new Set<string>();
  let guard = 0;
  const cap = tasks.length * tasks.length + 10;
  while (queue.length && guard++ < cap) {
    const predId = queue.shift()!;
    if (seen.has(predId)) continue;
    seen.add(predId);
    const pred = byId.get(predId);
    const p = pred ? datesOf(pred) : null;
    if (!pred || !p) continue;
    for (const succ of successors.get(predId) ?? []) {
      const sd = datesOf(succ);
      if (!sd) continue;
      const dur = sd.e - sd.s;
      let minStart = -Infinity;
      for (const d of dependencyList(succ)) {
        if (d.depends_on_task_id !== predId) continue;
        const lag = linkLag(d);
        const type = linkType(d);
        const req =
          type === "FS"
            ? p.e + 1 + lag
            : type === "SS"
              ? p.s + lag
              : type === "FF"
                ? p.e + lag - dur
                : p.s + lag - dur;
        minStart = Math.max(minStart, req);
      }
      if (minStart <= sd.s) continue;
      dates.set(succ.id, { s: minStart, e: minStart + dur });
      queue.push(succ.id);
    }
  }

  const out: CpmOverlay[] = [];
  for (const t of tasks) {
    const over = dates.get(t.id);
    if (!over) continue;
    const stored = storedDates(t);
    if (!stored) continue;
    if (over.s === stored.s && over.e === stored.e) continue;
    out.push({
      id: t.id,
      start: dayIso(over.s),
      finish: dayIso(over.e),
      storedStart: t.start_date,
      storedFinish: t.end_date,
      wouldMove: true,
    });
  }
  return out;
}

export type MasterCpmTaskCal = (task: Task) => WorkCalendar | null | undefined;

/** Concatenate member networks + interface links. Overlay only — no date writes. */
export function computeMasterCpm(
  tasks: Task[],
  links: Pick<MasterInterfaceLink, "pred_task_id" | "succ_task_id" | "type" | "lag_days">[],
  calendarOf?: MasterCpmTaskCal,
  /** Task id → contract deadline date (`contractDeadlineDates`). */
  contractDeadlines?: Readonly<Record<string, string>> | null
): CpmResult[] {
  if (!tasks.length) return [];
  const origin = tasks
    .map((t) => t.start_date)
    .filter((d): d is string => Boolean(d))
    .sort()[0];
  const grafted = withInterfaceDeps(tasks, links);
  return computeCpm(
    grafted.map((t) => ({
      id: t.id,
      duration_days: cpmDurationDays(
        t.start_date,
        t.end_date,
        calendarOf?.(t) ?? null
      ),
      links: cpmLinks(t.dependencies),
      constraint: {
        type: t.constraint_type,
        offset: origin
          ? cpmConstraintOffset(
              origin,
              t.constraint_type,
              t.constraint_date,
              calendarOf?.(t) ?? null
            )
          : null,
      },
      deadline: origin
        ? cpmDeadlineOffset(
            origin,
            deadlineDate(t, contractDeadlines),
            calendarOf?.(t) ?? null
          )
        : null,
    }))
  );
}

/** File-style CPM dates from a shared origin (debug / compare). Not stored. */
export function masterCpmDates(
  tasks: Task[],
  cpm: CpmResult[]
): { id: string; start: string; finish: string }[] {
  const origin = tasks
    .map((t) => t.start_date)
    .filter((d): d is string => Boolean(d))
    .sort()[0];
  if (!origin) return [];
  return cpm.map((r) => ({
    id: r.id,
    start: addDaysIso(origin, r.es),
    finish: addDaysIso(origin, r.ef),
  }));
}
