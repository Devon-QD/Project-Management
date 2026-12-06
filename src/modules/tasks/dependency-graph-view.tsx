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
import { computeCpm, type CpmResult } from "@/lib/schedule/cpm";
import { cpmLookupsFrom, scheduleCpmInput, type CpmCalendarContext } from "@/lib/schedule/cpm-inputs";
import { canEditTaskAs } from "@/lib/permissions/ui-scope";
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
  DEP_GRAPH_MAX_NODES,
  DEP_GRAPH_NODE_H,
  DEP_GRAPH_NODE_W,
  edgePath,
  layoutDependencyGraph,
} from "@/modules/tasks/dependency-graph-layout";
import { initials, STATUS_LABEL } from "@/modules/schedule/gantt-model";
import { TaskDrawer } from "@/modules/tasks/task-drawer-lazy";
import { useLiveTaskList } from "@/modules/tasks/use-live-task-list";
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
  initialTasks: Task[];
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

export function DependencyGraphView({
  projectId,
  initialTasks,
  role,
  actorId,
  today,
  cpmContext,
}: Props) {
  const [tasks, setTasks] = useLiveTaskList(projectId, initialTasks);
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

  const liveTasks = useMemo(
    () => tasks.filter((t) => t.status !== "cancelled" && t.status !== "na"),
    [tasks]
  );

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
  const cpmMap = useMemo(() => {
    const input = scheduleCpmInput(liveTasks, cpmLookups);
    const results = computeCpm(input.tasks, input);
    return new Map<string, CpmResult>(results.map((r) => [r.id, r]));
  }, [liveTasks, cpmLookups]);

  const edges = useMemo(() => {
    const out: {
      from: string;
      to: string;
      type: DependencyType;
      lag: number;
      lagHours?: number | null;
      critical: boolean;
    }[] = [];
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
          lagHours: d.lag_unit === "h" ? (d.lag_hours ?? null) : null,
          critical: Boolean(pred?.critical && succ?.critical),
        });
      }
    }
    return out;
  }, [liveTasks, cpmMap]);

  const layout = useMemo(
    () =>
      layoutDependencyGraph(
        liveTasks.map((t) => t.id),
        edges.map((e) => ({ from: e.from, to: e.to }))
      ),
    [liveTasks, edges]
  );

  const nodeById = useMemo(
    () => new Map(layout.nodes.map((n) => [n.id, n])),
    [layout.nodes]
  );
  const taskById = useMemo(
    () => new Map(liveTasks.map((t) => [t.id, t])),
    [liveTasks]
  );

  const viewportRef = useRef<HTMLDivElement>(null);
  const [vb, setVb] = useState<ViewBox>({ x: 0, y: 0, w: 800, h: 480 });
  const panRef = useRef<{
    px: number;
    py: number;
    ox: number;
    oy: number;
  } | null>(null);
  const fittedRef = useRef(false);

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

  useEffect(() => {
    if (fittedRef.current) return;
    if (!liveTasks.length) return;
    fittedRef.current = true;
    fit();
  }, [fit, liveTasks.length]);

  useEffect(() => {
    fittedRef.current = false;
  }, [projectId]);

  function onWheel(e: ReactWheelEvent) {
    e.preventDefault();
    const el = viewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const mx = ((e.clientX - rect.left) / rect.width) * vb.w + vb.x;
    const my = ((e.clientY - rect.top) / rect.height) * vb.h + vb.y;
    const factor = e.deltaY > 0 ? 1.12 : 1 / 1.12;
    const nw = Math.min(Math.max(vb.w * factor, 120), layout.width * 8);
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
  const selected = selectedId ? tasks.find((t) => t.id === selectedId) : null;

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

  if (liveTasks.length > DEP_GRAPH_MAX_NODES) {
    return (
      <EmptyState
        title="Too many tasks for the graph"
        description={`This project has ${liveTasks.length} active tasks. The dependency graph renders up to ${DEP_GRAPH_MAX_NODES} nodes so the canvas stays usable. Use Table, Board, or Gantt for the full set.`}
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Link
              href={`/projects/${projectId}/tasks`}
              className={buttonVariants({
                size: "sm",
                variant: "outline",
                className: "rounded-md",
              })}
            >
              Table
            </Link>
            <Link
              href={`/projects/${projectId}/schedule`}
              className={buttonVariants({
                size: "sm",
                variant: "outline",
                className: "rounded-md",
              })}
            >
              Gantt
            </Link>
          </div>
        }
      />
    );
  }

  const criticalCount = [...cpmMap.values()].filter((r) => r.critical).length;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Dependencies</h2>
        <div className="flex flex-wrap items-center gap-2 text-xs">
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
        Same predecessors as the Gantt and task drawer. Critical path ★ from CPM
        (zero slack). Pan · scroll-zoom · Fit. Open a node for the task drawer.
      </p>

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
          aria-label="Task dependency graph"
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

          {edges.map((e) => {
            const a = nodeById.get(e.from);
            const b = nodeById.get(e.to);
            if (!a || !b) return null;
            const crit = showCritical && e.critical;
            const edgeActive =
              edgeSel?.predecessorId === e.from &&
              edgeSel?.successorId === e.to;
            const d = edgePath(a, b);
            const midX = (a.x + DEP_GRAPH_NODE_W + b.x) / 2;
            const midY = (a.y + b.y) / 2 + DEP_GRAPH_NODE_H / 2;
            const label = formatLink({
              depends_on_task_id: e.from,
              type: e.type,
              lag_days: e.lag,
              ...(e.lagHours != null ? { lag_unit: "h" as const, lag_hours: e.lagHours } : {}),
            });
            return (
              <g
                key={`${e.from}->${e.to}`}
                data-edge
                className="cursor-pointer"
                onClick={(ev) => {
                  ev.stopPropagation();
                  setLinkFrom(null);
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
                  {DEPENDENCY_TYPES.includes(e.type) ? label : "FS"}
                </text>
              </g>
            );
          })}

          {layout.nodes.map((n) => {
            const task = taskById.get(n.id);
            if (!task) return null;
            const cpm = cpmMap.get(n.id);
            const crit = showCritical && Boolean(cpm?.critical);
            const inCycle = cycleIds.has(n.id);
            const open = selectedId === n.id;
            const linking = linkFrom === n.id;
            return (
              <g
                key={n.id}
                data-node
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
                <rect
                  width={DEP_GRAPH_NODE_W}
                  height={DEP_GRAPH_NODE_H}
                  className="fill-card"
                  stroke={
                    open || linking
                      ? "var(--primary)"
                      : crit
                        ? "var(--health-delayed)"
                        : inCycle
                          ? "var(--health-at-risk)"
                          : "var(--border)"
                  }
                  strokeWidth={open || linking || crit ? 1.75 : 1}
                />
                <rect
                  width={4}
                  height={DEP_GRAPH_NODE_H}
                  fill={STATUS_FILL[task.status]}
                />
                <text
                  x={10}
                  y={18}
                  fontSize={11}
                  fontWeight={600}
                  fill="var(--foreground)"
                  className="pointer-events-none"
                >
                  {truncate(task.title, 22)}
                  {crit ? " ★" : ""}
                </text>
                <text
                  x={10}
                  y={34}
                  fontSize={9}
                  fill="var(--muted-foreground)"
                  className="pointer-events-none"
                >
                  {STATUS_LABEL[task.status]}
                  {task.assignee_name
                    ? ` · ${initials(task.assignee_name) || task.assignee_name.slice(0, 8)}`
                    : " · —"}
                </text>
              </g>
            );
          })}
        </svg>

        {hoverCpm && hoverId ? (
          <div
            className="bg-popover text-popover-foreground pointer-events-none absolute top-2 right-2 max-w-xs border px-2 py-1.5 text-[11px] shadow-sm"
            data-testid="dep-graph-slack-tooltip"
          >
            <div className="font-semibold">
              {taskById.get(hoverId)?.title ?? "Task"}
            </div>
            <div className="text-muted-foreground">
              Slack {hoverCpm.slack}d · free float {hoverCpm.freeFloat}d
              {hoverCpm.critical ? " · critical path" : ""}
            </div>
          </div>
        ) : null}
      </div>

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

function truncate(s: string, n: number) {
  return s.length <= n ? s : `${s.slice(0, n - 1)}…`;
}
