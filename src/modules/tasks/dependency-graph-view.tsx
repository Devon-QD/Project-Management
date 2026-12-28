"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";

import { EmptyState } from "@/components/empty-state";
import { Button, buttonVariants } from "@/components/ui/button";
import { formatDayMonth } from "@/lib/format";
import { computeCpm, type CpmResult } from "@/lib/schedule/cpm";
import { cpmLookupsFrom, finishedForCpm, scheduleCpmInput, type CpmCalendarContext } from "@/lib/schedule/cpm-inputs";
import { formatDuration } from "@/lib/schedule/part-day";
import { canEditTaskAs } from "@/lib/permissions/ui-scope";
import { withSummaryDates } from "@/lib/schedule/summary-dates";
import { useProjectAcl } from "@/modules/projects/project-acl-context";
import { setTaskDependenciesAction } from "@/modules/tasks/actions";
import {
  DEPENDENCY_TYPES,
  dependencyList,
  findDependencyCycles,
  formatLink,
  wouldCreateCycle,
} from "@/modules/tasks/dependencies";
import {
  boxInView,
  DEP_GRAPH_COMFORT_NODES,
  DEP_GRAPH_MAX_NODES,
  DEP_GRAPH_NODE_H,
  DEP_GRAPH_NODE_W,
  type DepGraphLayoutNode,
  edgePath,
  layoutDependencyGraph,
  linkInView,
} from "@/modules/tasks/dependency-graph-layout";
import { collapseNetwork, defaultCollapseLevel, linksBetweenBoxes } from "@/modules/tasks/network-collapse";
import { initials, STATUS_LABEL } from "@/modules/schedule/gantt-model";
import { TaskDrawer } from "@/modules/tasks/task-drawer-lazy";
import type { PackedTasks } from "@/modules/tasks/task-sync";
import { useLiveTaskList, useRefreshForUnknown } from "@/modules/tasks/use-live-task-list";
import type { DependencyType, Task } from "@/modules/tasks/store";

const STATUS_FILL: Record<Task["status"], string> = {
  todo: "var(--primary)",
  in_progress: "var(--primary)",
  blocked: "var(--health-delayed)",
  done: "var(--health-on-track)",
  cancelled: "var(--muted-foreground)",
  na: "var(--muted-foreground)",
};

type Props = {
  projectId: string;
  /** Packed rows from the page (1.47.0), or plain tasks. */
  initialTasks: Task[] | PackedTasks;
  role: string;
  actorId: string;
  today: string;
  /** The project's calendars and hours: the same critical path as the Gantt (1.32.0). */
  cpmContext: CpmCalendarContext;
};

type ViewBox = { x: number; y: number; w: number; h: number };

type EdgeSel = {
  successorId: string;
  predecessorId: string;
};

type TaskLink = {
  from: string;
  to: string;
  type: DependencyType;
  lag: number;
  /** The lag's own unit and hours (hours, or elapsed days / hours). */
  lagUnit?: "h" | "ed" | "eh" | null;
  lagHours?: number | null;
  critical: boolean;
};

/** What a closed summary's box shows: its tasks' span, work time and least float (1.44). */
type GroupFacts = {
  count: number;
  start: string | null;
  finish: string | null;
  duration: number | null;
  slack: number | null;
  critical: boolean;
};

/** Below this zoom boxes are drawn plain (no text), so a whole programme stays smooth. */
const DETAIL_SCALE = 0.45;
/** Draw this far past the edge of the view, so panning does not show gaps. */
const VIEW_MARGIN = 240;

/** "6 Jan 27". */
function shortDate(iso: string | null | undefined) {
  if (!iso) return "—";
  return `${formatDayMonth(iso, false)} ${iso.slice(2, 4)}`;
}

/** Plain dependency pairs from tasks, before CPM (for the opening level). */
function plainLinks(tasks: readonly Task[]) {
  const ids = new Set(tasks.map((t) => t.id));
  const out: { from: string; to: string }[] = [];
  for (const t of tasks) {
    for (const d of dependencyList(t)) if (ids.has(d.depends_on_task_id)) out.push({ from: d.depends_on_task_id, to: t.id });
  }
  return out;
}

const isLive = (t: Task) => t.status !== "cancelled" && t.status !== "na";

export function DependencyGraphView({
  projectId,
  initialTasks,
  role,
  actorId,
  today,
  cpmContext,
}: Props) {
  // Keeps its rows up to date itself: a save to a task skips the page refresh (1.48.0).
  const [tasks, setTasks] = useLiveTaskList(projectId, initialTasks, { ownsRefresh: true });
  const calendarIds = useMemo(() => tasks.map((t) => t.calendar_id), [tasks]);
  const knownCalendars = useMemo(() => new Set(Object.keys(cpmContext.calendars)), [cpmContext]);
  useRefreshForUnknown(calendarIds, knownCalendars);
  const { canWrite } = useProjectAcl();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const selectedId = searchParams.get("task");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [linkFrom, setLinkFrom] = useState<string | null>(null);
  const [edgeSel, setEdgeSel] = useState<EdgeSel | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [showCritical, setShowCritical] = useState(true);
  // Grouped by summary task (1.44): big programmes open at the deepest outline
  // level that keeps the diagram readable.
  const [level, setLevel] = useState(() => {
    const live = tasks.filter(isLive);
    return defaultCollapseLevel(live, plainLinks(live), DEP_GRAPH_COMFORT_NODES);
  });
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());

  const liveTasks = useMemo(() => withSummaryDates(tasks.filter(isLive)), [tasks]);

  function setParam(key: string, value: string | null) {
    const next = new URLSearchParams(searchParams.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  function replaceTask(task: Task) {
    setTasks((list) => list.map((t) => (t.id === task.id ? task : t)));
  }

  const cycles = useMemo(() => findDependencyCycles(liveTasks), [liveTasks]);
  const cycleIds = useMemo(() => {
    const s = new Set<string>();
    for (const c of cycles) for (const id of c) s.add(id);
    return s;
  }, [cycles]);

  // The Gantt's critical path: each task on its own calendar (lib/schedule/cpm-inputs.ts).
  const cpmLookups = useMemo(() => cpmLookupsFrom(cpmContext), [cpmContext]);
  const { cpmMap, durationById } = useMemo(() => {
    const input = scheduleCpmInput(liveTasks, cpmLookups);
    const results = computeCpm(input.tasks, input);
    return {
      cpmMap: new Map<string, CpmResult>(results.map((r) => [r.id, r])),
      // A milestone takes no time, as on the Gantt (1.57).
      durationById: new Map(input.tasks.map((t) => [t.id, { days: t.milestone ? 0 : t.duration_days, hpd: t.hoursPerDay ?? null }])),
    };
  }, [liveTasks, cpmLookups]);

  const taskLinks = useMemo(() => {
    const out: TaskLink[] = [];
    const byId = new Set(liveTasks.map((t) => t.id));
    for (const t of liveTasks) {
      for (const d of dependencyList(t)) {
        if (!byId.has(d.depends_on_task_id)) continue;
        const pred = cpmMap.get(d.depends_on_task_id);
        const succ = cpmMap.get(t.id);
        out.push({
          from: d.depends_on_task_id,
          to: t.id,
          type: (d.type ?? "FS") as DependencyType,
          lag: d.lag_days ?? 0,
          lagUnit: d.lag_unit && d.lag_unit !== "d" ? d.lag_unit : null,
          lagHours: d.lag_unit && d.lag_unit !== "d" ? (d.lag_hours ?? null) : null,
          critical: Boolean(pred?.critical && succ?.critical),
        });
      }
    }
    return out;
  }, [liveTasks, cpmMap]);

  const network = useMemo(
    () => collapseNetwork(liveTasks, taskLinks, { level, expanded }),
    [liveTasks, taskLinks, level, expanded]
  );
  // One line per pair of boxes; critical when any link it stands for is.
  const edges = useMemo(
    () =>
      linksBetweenBoxes(taskLinks, network.boxOf).map((b) => ({
        from: b.from,
        to: b.to,
        links: b.links,
        critical: b.links.some((l) => l.critical),
      })),
    [taskLinks, network.boxOf]
  );
  const tooMany = network.visible.length > DEP_GRAPH_MAX_NODES;

  const layout = useMemo(
    () =>
      tooMany
        ? { nodes: [], width: 0, height: 0 }
        : layoutDependencyGraph(
            network.visible,
            edges.map((e) => ({ from: e.from, to: e.to }))
          ),
    [network.visible, edges, tooMany]
  );

  const nodeById = useMemo(
    () => new Map(layout.nodes.map((n) => [n.id, n])),
    [layout.nodes]
  );
  const taskById = useMemo(
    () => new Map(liveTasks.map((t) => [t.id, t])),
    [liveTasks]
  );

  const groupFacts = useMemo(() => {
    const out = new Map<string, GroupFacts>();
    for (const [id, members] of network.groups) {
      let count = 0;
      // The summary's own dates already follow its tasks, unless it is manual.
      let start: string | null = taskById.get(id)?.start_date ?? null;
      let finish: string | null = taskById.get(id)?.end_date ?? null;
      let es = Infinity;
      let ef = -Infinity;
      let slack: number | null = null;
      let critical = false;
      for (const m of members) {
        const t = taskById.get(m);
        if (!t || network.summaries.has(m)) continue;
        count++;
        if (t.start_date && (!start || t.start_date < start)) start = t.start_date;
        if (t.end_date && (!finish || t.end_date > finish)) finish = t.end_date;
        const c = cpmMap.get(m);
        if (!c) continue;
        es = Math.min(es, c.es);
        ef = Math.max(ef, c.ef);
        // Finished work has no float left to give (0), so it does not count here.
        if (!finishedForCpm(t)) slack = slack == null ? c.slack : Math.min(slack, c.slack);
        critical ||= c.critical;
      }
      out.set(id, { count, start, finish, duration: Number.isFinite(es) ? ef - es : null, slack, critical });
    }
    return out;
  }, [network, taskById, cpmMap]);

  const viewportRef = useRef<HTMLDivElement>(null);
  const [vb, setVb] = useState<ViewBox>({ x: 0, y: 0, w: 800, h: 480 });
  const panRef = useRef<{
    px: number;
    py: number;
    ox: number;
    oy: number;
  } | null>(null);
  const [vpWidth, setVpWidth] = useState(800);
  const hasTasks = liveTasks.length > 0;

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setVpWidth(el.clientWidth || 800));
    ro.observe(el);
    setVpWidth(el.clientWidth || 800);
    return () => ro.disconnect();
  }, [tooMany, hasTasks]);

  const fit = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    const cw = el.clientWidth || 800;
    const ch = el.clientHeight || 480;
    const pad = 32;
    const w = Math.max(layout.width + pad * 2, 1);
    const h = Math.max(layout.height + pad * 2, 1);
    const scale = Math.min(cw / w, ch / h, 1.4);
    const vw = cw / scale;
    const vh = ch / scale;
    setVb({
      x: (layout.width - vw) / 2,
      y: (layout.height - vh) / 2,
      w: vw,
      h: vh,
    });
  }, [layout.height, layout.width]);

  /**
   * Open where it can be read: the whole diagram when it fits at a readable
   * size, else the start of the programme (top left) at nearly full size.
   */
  const home = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    const cw = el.clientWidth || 800;
    const ch = el.clientHeight || 480;
    const pad = 32;
    const scale = Math.min(cw / Math.max(layout.width + pad * 2, 1), ch / Math.max(layout.height + pad * 2, 1));
    if (scale >= 0.6) {
      fit();
      return;
    }
    const z = 0.9;
    setVb({ x: -8, y: -8, w: cw / z, h: ch / z });
  }, [fit, layout.height, layout.width]);

  // Open at home once per project and outline level; opening a summary
  // keeps the view, centred on what it opened.
  const homedRef = useRef<string | null>(null);
  const focusRef = useRef<string | null>(null);
  useEffect(() => {
    if (!layout.nodes.length) return;
    const key = `${projectId}|${level}`;
    if (homedRef.current !== key) {
      homedRef.current = key;
      focusRef.current = null;
      home();
      return;
    }
    const focus = focusRef.current;
    if (!focus) return;
    focusRef.current = null;
    const inside = (id: string) => {
      let p = taskById.get(id)?.parent_id ?? null;
      for (let guard = 0; p && guard < 64; guard++) {
        if (p === focus) return true;
        p = taskById.get(p)?.parent_id ?? null;
      }
      return false;
    };
    // Its first box (leftmost, then topmost): bring it into view if it is not.
    let first: DepGraphLayoutNode | null = null;
    for (const n of layout.nodes) {
      if (!inside(n.id)) continue;
      if (!first || n.x < first.x || (n.x === first.x && n.y < first.y)) first = n;
    }
    if (!first) return;
    const target = first;
    setVb((cur) => (boxInView(target, cur) ? cur : { ...cur, x: target.x - 40, y: target.y - 40 }));
  }, [home, layout.nodes, projectId, level, taskById]);

  function onWheel(e: ReactWheelEvent) {
    e.preventDefault();
    const el = viewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const mx = ((e.clientX - rect.left) / rect.width) * vb.w + vb.x;
    const my = ((e.clientY - rect.top) / rect.height) * vb.h + vb.y;
    const factor = e.deltaY > 0 ? 1.12 : 1 / 1.12;
    const nw = Math.min(Math.max(vb.w * factor, 120), Math.max(layout.width, layout.height, 800) * 2);
    const nh = (nw / vb.w) * vb.h;
    setVb({
      x: mx - ((mx - vb.x) / vb.w) * nw,
      y: my - ((my - vb.y) / vb.h) * nh,
      w: nw,
      h: nh,
    });
  }

  function onPanStart(e: ReactPointerEvent) {
    if (e.button !== 0) return;
    const target = e.target as Element;
    if (target.closest("[data-node]") || target.closest("[data-edge]")) return;
    panRef.current = { px: e.clientX, py: e.clientY, ox: vb.x, oy: vb.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function onPanMove(e: ReactPointerEvent) {
    const p = panRef.current;
    const el = viewportRef.current;
    if (!p || !el) return;
    const rect = el.getBoundingClientRect();
    const dx = ((e.clientX - p.px) / rect.width) * vb.w;
    const dy = ((e.clientY - p.py) / rect.height) * vb.h;
    setVb((cur) => ({ ...cur, x: p.ox - dx, y: p.oy - dy }));
  }

  function onPanEnd() {
    panRef.current = null;
  }

  function canEdit(task: Task) {
    return canWrite && canEditTaskAs(role, actorId, task);
  }

  function addDependency(predecessorId: string, successorId: string) {
    const succ = taskById.get(successorId);
    if (!succ || !canEdit(succ)) {
      setError("You cannot edit dependencies on that task.");
      setLinkFrom(null);
      return;
    }
    if (wouldCreateCycle(liveTasks, successorId, predecessorId)) {
      const title = taskById.get(predecessorId)?.title ?? "that task";
      setError(
        predecessorId === successorId
          ? "A task cannot depend on itself."
          : `Circular link: “${title}” already depends on this task.`
      );
      setLinkFrom(null);
      return;
    }
    if (
      dependencyList(succ).some((d) => d.depends_on_task_id === predecessorId)
    ) {
      setNotice("That link already exists.");
      setLinkFrom(null);
      return;
    }
    const next = [
      ...dependencyList(succ).map((d) => ({
        depends_on_task_id: d.depends_on_task_id,
        type: (d.type ?? "FS") as string,
        lag_days: d.lag_days ?? 0,
        // Hour lags (1.25) keep their hours.
        ...(d.lag_unit === "h" || d.lag_unit === "ed" || d.lag_unit === "eh"
          ? { lag_unit: d.lag_unit, lag_hours: d.lag_hours ?? null }
          : {}),
      })),
      { depends_on_task_id: predecessorId, type: "FS", lag_days: 0 },
    ];
    start(async () => {
      const res = await setTaskDependenciesAction({
        taskId: succ.id,
        version: succ.version,
        dependencies: next,
      });
      if (!res.ok) {
        setError(res.message);
        setLinkFrom(null);
        return;
      }
      setError(null);
      setNotice("Dependency added.");
      replaceTask(res.task);
      setLinkFrom(null);
    });
  }

  function removeDependency(sel: EdgeSel) {
    const succ = taskById.get(sel.successorId);
    if (!succ || !canEdit(succ)) {
      setError("You cannot edit dependencies on that task.");
      return;
    }
    const next = dependencyList(succ)
      .filter((d) => d.depends_on_task_id !== sel.predecessorId)
      .map((d) => ({
        depends_on_task_id: d.depends_on_task_id,
        type: (d.type ?? "FS") as string,
        lag_days: d.lag_days ?? 0,
        // Hour lags (1.25) keep their hours.
        ...(d.lag_unit === "h" || d.lag_unit === "ed" || d.lag_unit === "eh"
          ? { lag_unit: d.lag_unit, lag_hours: d.lag_hours ?? null }
          : {}),
      }));
    start(async () => {
      const res = await setTaskDependenciesAction({
        taskId: succ.id,
        version: succ.version,
        dependencies: next,
      });
      if (!res.ok) {
        setError(res.message);
        return;
      }
      setError(null);
      setNotice("Dependency removed.");
      replaceTask(res.task);
      setEdgeSel(null);
    });
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setLinkFrom(null);
        setEdgeSel(null);
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && edgeSel) {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        e.preventDefault();
        removeDependency(edgeSel);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edgeSel, liveTasks]);

  function onNodeClick(task: Task) {
    if (linkFrom) {
      if (linkFrom === task.id) {
        setLinkFrom(null);
        return;
      }
      addDependency(linkFrom, task.id);
      return;
    }
    setEdgeSel(null);
    setParam("task", task.id);
  }

  const hoverCpm: CpmResult | null = hoverId
    ? (cpmMap.get(hoverId) ?? null)
    : null;
  const hoverGroup = hoverId ? (groupFacts.get(hoverId) ?? null) : null;
  const selected = selectedId ? tasks.find((t) => t.id === selectedId) : null;

  // Only what is in sight (plus a margin) is drawn (1.44).
  const scale = vpWidth / Math.max(vb.w, 1);
  const detail = scale >= DETAIL_SCALE;
  const drawnNodes = layout.nodes.filter((n) => boxInView(n, vb, VIEW_MARGIN));
  const drawnEdges = edges.filter((e) => {
    const a = nodeById.get(e.from);
    const b = nodeById.get(e.to);
    return Boolean(a && b && linkInView(a, b, vb, VIEW_MARGIN));
  });

  function openGroup(id: string) {
    focusRef.current = id;
    setExpanded((cur) => new Set(cur).add(id));
  }
  function closeGroup(id: string) {
    setExpanded((cur) => {
      const next = new Set(cur);
      next.delete(id);
      // Anything opened inside it closes with it.
      for (const x of cur) {
        let p = taskById.get(x)?.parent_id ?? null;
        for (let guard = 0; p && guard < 64; guard++) {
          if (p === id) {
            next.delete(x);
            break;
          }
          p = taskById.get(p)?.parent_id ?? null;
        }
      }
      return next;
    });
  }

  if (!tasks.length || !liveTasks.length) {
    return (
      <EmptyState
        title={tasks.length ? "No active tasks" : "No tasks yet"}
        description={
          tasks.length
            ? "Cancelled and N/A tasks are hidden from the dependency graph."
            : "Add tasks on the table or board, then come back to wire dependencies on the graph."
        }
        action={
          <Link
            href={`/projects/${projectId}/tasks`}
            className={buttonVariants({ size: "sm", className: "rounded-md" })}
          >
            Open table
          </Link>
        }
      />
    );
  }

  // Tasks only, as the Gantt counts them: a summary repeats what is under it.
  const parentIds = new Set(liveTasks.map((t) => t.parent_id));
  const criticalCount = [...cpmMap.values()].filter((r) => r.critical && !parentIds.has(r.id)).length;
  const openedHere = level > 0 ? [...expanded].filter((id) => taskById.has(id)) : [];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Network diagram</h2>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {network.maxSummaryLevel > 0 ? (
            <label className="flex items-center gap-1.5">
              Show
              <select
                className="border-input bg-background h-8 rounded-md border px-2 text-xs"
                value={level}
                data-testid="dep-graph-level"
                onChange={(e) => {
                  setLevel(Number(e.target.value));
                  setExpanded(new Set());
                  setEdgeSel(null);
                }}
              >
                <option value={0}>All tasks</option>
                {Array.from({ length: network.maxSummaryLevel }, (_, i) => i + 1).map((l) => (
                  <option key={l} value={l}>
                    {l === 1 ? "Top-level summaries" : `Outline level ${l}`}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={showCritical}
              onChange={(e) => setShowCritical(e.target.checked)}
              className="accent-primary"
              data-testid="dep-graph-critical-toggle"
            />
            Critical path
            <span className="text-muted-foreground tabular-nums">
              · {criticalCount}
            </span>
          </label>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="rounded-md"
            onClick={fit}
          >
            Fit
          </Button>
          {canWrite ? (
            <Button
              type="button"
              size="sm"
              variant={linkFrom ? "default" : "outline"}
              className="rounded-md"
              data-testid="dep-graph-link-mode"
              onClick={() => {
                setEdgeSel(null);
                setLinkFrom((cur) => (cur ? null : "__pick__"));
                setNotice(
                  linkFrom
                    ? null
                    : "Click the predecessor, then the successor."
                );
              }}
            >
              {linkFrom && linkFrom !== "__pick__"
                ? "Click successor…"
                : linkFrom
                  ? "Cancel link"
                  : "Add dependency"}
            </Button>
          ) : null}
          {edgeSel ? (
            <Button
              type="button"
              size="sm"
              variant="destructive"
              className="rounded-md"
              disabled={pending}
              onClick={() => removeDependency(edgeSel)}
            >
              Delete link
            </Button>
          ) : null}
        </div>
      </div>

      <p className="text-muted-foreground text-sm">
        Each box shows the task&apos;s start, finish, duration and total float; the
        same predecessors as the Gantt. Critical path ★ from CPM (zero float).
        {network.maxSummaryLevel > 0
          ? " A summary box stands for every task under it: + opens it."
          : ""}{" "}
        Pan · scroll-zoom · Fit. Open a box for the task drawer.
      </p>

      {openedHere.length ? (
        <div className="flex flex-wrap items-center gap-1.5 text-xs" data-testid="dep-graph-opened">
          <span className="text-muted-foreground">Opened:</span>
          {openedHere.map((id) => (
            <button
              key={id}
              type="button"
              className="border-border hover:bg-muted rounded-md border px-2 py-0.5"
              onClick={() => closeGroup(id)}
              aria-label={`Close ${taskById.get(id)?.title ?? "summary"}`}
            >
              {truncate(taskById.get(id)?.title ?? "Summary", 32)} ×
            </button>
          ))}
          {openedHere.length > 1 ? (
            <button type="button" className="text-primary px-1 underline-offset-2 hover:underline" onClick={() => setExpanded(new Set())}>
              Close all
            </button>
          ) : null}
        </div>
      ) : null}

      {cycles.length ? (
        <div
          role="alert"
          className="border-health-at-risk bg-health-at-risk/5 text-health-at-risk border px-3 py-2 text-xs"
          data-testid="dep-graph-cycle-warning"
        >
          Circular dependencies detected ({cycles.length}
          {cycles.length >= 20 ? "+" : ""}). CPM ignores cycle members; fix or
          delete those links. Example:{" "}
          {cycles[0]!.map((id) => taskById.get(id)?.title ?? id).join(" → ")} →
          …
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
      {notice ? <p className="text-muted-foreground text-xs">{notice}</p> : null}

      {tooMany ? (
        <EmptyState
          title="Too many boxes to draw"
          description={`${network.visible.length.toLocaleString()} boxes at this level; the network diagram draws up to ${DEP_GRAPH_MAX_NODES.toLocaleString()}.${
            network.maxSummaryLevel > 0 ? " Show fewer outline levels above, or use" : " Use"
          } Table or Gantt for the full set.`}
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Link
                href={`/projects/${projectId}/tasks`}
                className={buttonVariants({ size: "sm", variant: "outline", className: "rounded-md" })}
              >
                Table
              </Link>
              <Link
                href={`/projects/${projectId}/schedule`}
                className={buttonVariants({ size: "sm", variant: "outline", className: "rounded-md" })}
              >
                Gantt
              </Link>
            </div>
          }
        />
      ) : (
      <div
        ref={viewportRef}
        className="border-border bg-background relative h-[min(70vh,720px)] min-h-[360px] w-full touch-none overflow-hidden border"
        data-testid="dep-graph-viewport"
        onWheel={onWheel}
        onPointerDown={onPanStart}
        onPointerMove={onPanMove}
        onPointerUp={onPanEnd}
        onPointerCancel={onPanEnd}
      >
        <svg
          className="size-full"
          viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
          role="img"
          aria-label="Network diagram"
          data-testid="dep-graph-svg"
          data-boxes={layout.nodes.length}
          data-drawn={drawnNodes.length}
        >
          <defs>
            <marker
              id="dep-arrow"
              viewBox="0 0 8 8"
              refX="7"
              refY="4"
              markerWidth="5"
              markerHeight="5"
              orient="auto"
            >
              <path d="M0,0 L8,4 L0,8 z" fill="var(--muted-foreground)" />
            </marker>
            <marker
              id="dep-arrow-crit"
              viewBox="0 0 8 8"
              refX="7"
              refY="4"
              markerWidth="5"
              markerHeight="5"
              orient="auto"
            >
              <path d="M0,0 L8,4 L0,8 z" fill="var(--health-delayed)" />
            </marker>
          </defs>

          {drawnEdges.map((e) => {
            const a = nodeById.get(e.from)!;
            const b = nodeById.get(e.to)!;
            const crit = showCritical && e.critical;
            const single = e.links.length === 1 ? e.links[0]! : null;
            const edgeActive =
              edgeSel?.predecessorId === e.from &&
              edgeSel?.successorId === e.to;
            const d = edgePath(a, b);
            const midX = (a.x + DEP_GRAPH_NODE_W + b.x) / 2;
            const midY = (a.y + b.y) / 2 + DEP_GRAPH_NODE_H / 2;
            const label = single
              ? DEPENDENCY_TYPES.includes(single.type)
                ? formatLink({
                    depends_on_task_id: single.from,
                    type: single.type,
                    lag_days: single.lag,
                    ...(single.lagUnit && single.lagHours != null ? { lag_unit: single.lagUnit, lag_hours: single.lagHours } : {}),
                  })
                : "FS"
              : `${e.links.length} links`;
            return (
              <g
                key={`${e.from}->${e.to}`}
                data-edge
                className="cursor-pointer"
                onClick={(ev) => {
                  ev.stopPropagation();
                  setLinkFrom(null);
                  if (!single || single.from !== e.from || single.to !== e.to) {
                    setEdgeSel(null);
                    setNotice(
                      `${e.links.length === 1 ? "This link joins" : `${e.links.length} links join`} tasks inside a summary box: open it (+) to change ${e.links.length === 1 ? "it" : "them"}.`
                    );
                    return;
                  }
                  setEdgeSel({
                    predecessorId: e.from,
                    successorId: e.to,
                  });
                }}
              >
                <path
                  d={d}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={10}
                />
                <path
                  d={d}
                  fill="none"
                  stroke={
                    edgeActive
                      ? "var(--primary)"
                      : crit
                        ? "var(--health-delayed)"
                        : "var(--muted-foreground)"
                  }
                  strokeOpacity={crit || edgeActive ? 0.9 : 0.45}
                  strokeWidth={crit || edgeActive ? 2 : 1.25}
                  markerEnd={`url(#${crit ? "dep-arrow-crit" : "dep-arrow"})`}
                />
                {detail ? (
                  <text
                    x={midX}
                    y={midY - 4}
                    textAnchor="middle"
                    fontSize={9}
                    fontWeight={600}
                    fill={
                      crit ? "var(--health-delayed)" : "var(--muted-foreground)"
                    }
                    className="pointer-events-none"
                  >
                    {label}
                  </text>
                ) : null}
              </g>
            );
          })}

          {drawnNodes.map((n) => {
            const task = taskById.get(n.id);
            if (!task) return null;
            const group = groupFacts.get(n.id) ?? null;
            const cpm = cpmMap.get(n.id);
            const critical = group ? group.critical : Boolean(cpm?.critical);
            const crit = showCritical && critical;
            const inCycle = cycleIds.has(n.id);
            const open = selectedId === n.id;
            const linking = linkFrom === n.id;
            const stroke =
              open || linking
                ? "var(--primary)"
                : crit
                  ? "var(--health-delayed)"
                  : inCycle
                    ? "var(--health-at-risk)"
                    : "var(--border)";
            const dur = durationById.get(n.id);
            const start = group ? group.start : task.start_date;
            const finish = group ? group.finish : task.end_date;
            const duration = group ? group.duration : (dur?.days ?? null);
            const slack = group ? group.slack : (cpm?.slack ?? null);
            const hpd = dur?.hpd ?? null;
            return (
              <g
                key={n.id}
                data-node
                data-task-id={n.id}
                data-group={group ? group.count : undefined}
                data-testid="dep-graph-node"
                transform={`translate(${n.x},${n.y})`}
                className="cursor-pointer"
                onMouseEnter={() => setHoverId(n.id)}
                onMouseLeave={() =>
                  setHoverId((cur) => (cur === n.id ? null : cur))
                }
                onClick={(ev) => {
                  ev.stopPropagation();
                  if (linkFrom === "__pick__") {
                    setLinkFrom(n.id);
                    setNotice("Now click the successor.");
                    return;
                  }
                  onNodeClick(task);
                }}
              >
                {group ? (
                  // A stack: the box stands for several tasks.
                  <>
                    <rect x={6} y={6} width={DEP_GRAPH_NODE_W} height={DEP_GRAPH_NODE_H} className="fill-card" stroke="var(--border)" />
                    <rect x={3} y={3} width={DEP_GRAPH_NODE_W} height={DEP_GRAPH_NODE_H} className="fill-card" stroke="var(--border)" />
                  </>
                ) : null}
                <rect
                  width={DEP_GRAPH_NODE_W}
                  height={DEP_GRAPH_NODE_H}
                  className="fill-card"
                  stroke={stroke}
                  strokeWidth={open || linking || crit ? 1.75 : 1}
                />
                <rect
                  width={4}
                  height={DEP_GRAPH_NODE_H}
                  fill={group ? "var(--foreground)" : STATUS_FILL[task.status]}
                />
                {detail ? (
                  <>
                    <text x={10} y={16} fontSize={11} fontWeight={600} fill="var(--foreground)" className="pointer-events-none">
                      {!group && task.milestone ? "◆ " : ""}
                      {truncate(task.title, group ? 22 : 27)}
                      {crit ? " ★" : ""}
                    </text>
                    <text x={10} y={30} fontSize={9} fill="var(--muted-foreground)" className="pointer-events-none">
                      {[
                        task.wbs_code || null,
                        group ? `${group.count} task${group.count === 1 ? "" : "s"}` : STATUS_LABEL[task.status],
                        group ? null : task.assignee_name ? initials(task.assignee_name) || task.assignee_name.slice(0, 8) : "—",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </text>
                    <line x1={4} x2={DEP_GRAPH_NODE_W} y1={37} y2={37} stroke="var(--border)" />
                    <text x={10} y={52} fontSize={9.5} fill="var(--foreground)" className="pointer-events-none" data-field="start">
                      <tspan fill="var(--muted-foreground)">Start </tspan>
                      {shortDate(start)}
                    </text>
                    <text x={DEP_GRAPH_NODE_W / 2 + 4} y={52} fontSize={9.5} fill="var(--foreground)" className="pointer-events-none" data-field="finish">
                      <tspan fill="var(--muted-foreground)">Finish </tspan>
                      {shortDate(finish)}
                    </text>
                    <text x={10} y={68} fontSize={9.5} fill="var(--foreground)" className="pointer-events-none" data-field="duration">
                      <tspan fill="var(--muted-foreground)">Dur </tspan>
                      {duration == null ? "—" : formatDuration(duration, hpd)}
                    </text>
                    <text
                      x={DEP_GRAPH_NODE_W / 2 + 4}
                      y={68}
                      fontSize={9.5}
                      fontWeight={slack != null && slack <= 0 ? 600 : 400}
                      fill={slack != null && slack < 0 ? "var(--health-delayed)" : "var(--foreground)"}
                      className="pointer-events-none"
                      data-field="float"
                    >
                      <tspan fill="var(--muted-foreground)" fontWeight={400}>Float </tspan>
                      {slack == null ? "—" : formatDuration(slack, hpd)}
                    </text>
                    {group ? (
                      <g
                        data-testid="dep-graph-open-group"
                        role="button"
                        aria-label={`Open ${task.title}`}
                        transform={`translate(${DEP_GRAPH_NODE_W - 26},4)`}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          openGroup(n.id);
                        }}
                      >
                        <rect width={22} height={18} rx={3} className="fill-muted" stroke="var(--border)" />
                        <text x={11} y={13} fontSize={13} fontWeight={700} textAnchor="middle" fill="var(--foreground)">
                          +
                        </text>
                      </g>
                    ) : null}
                  </>
                ) : null}
              </g>
            );
          })}
        </svg>

        {hoverId && (hoverCpm || hoverGroup) ? (
          <div
            className="bg-popover text-popover-foreground pointer-events-none absolute top-2 right-2 max-w-xs border px-2 py-1.5 text-[11px] shadow-sm"
            data-testid="dep-graph-slack-tooltip"
          >
            <div className="font-semibold">
              {taskById.get(hoverId)?.title ?? "Task"}
            </div>
            <div className="text-muted-foreground">
              {hoverGroup
                ? `${hoverGroup.count} task${hoverGroup.count === 1 ? "" : "s"} · least float ${hoverGroup.slack == null ? "—" : `${round2(hoverGroup.slack)}d`}${hoverGroup.critical ? " · critical path" : ""}`
                : `Slack ${round2(hoverCpm!.slack)}d · free float ${round2(hoverCpm!.freeFloat)}d${hoverCpm!.critical ? " · critical path" : ""}`}
            </div>
          </div>
        ) : null}
      </div>
      )}

      {selected ? (
        <TaskDrawer
          key={selected.id}
          taskId={selected.id}
          role={role}
          actorId={actorId}
          today={today}
          projectTasks={tasks}
          onClose={() => setParam("task", null)}
          onUpdated={replaceTask}
          onCreated={(task) => setTasks((list) => [...list, task])}
          onDeleted={(task) => {
            setTasks((list) => list.filter((t) => t.id !== task.id));
            setParam("task", null);
          }}
        />
      ) : null}
    </div>
  );
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

function truncate(s: string, n: number) {
  return s.length <= n ? s : `${s.slice(0, n - 1)}…`;
}
