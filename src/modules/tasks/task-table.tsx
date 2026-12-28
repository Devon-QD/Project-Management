"use client";

import { ChangedDot } from "@/modules/notifications/changed-dot";
import { ChevronDown, ChevronRight, ListFilter, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";

import { Can } from "@/components/can";
import { useVirtualRows } from "@/hooks/use-virtual-rows";
import { BallInCourtDot } from "@/modules/tasks/ball-in-court";
import { PlanBar } from "@/components/plan-bar";
import { ProjectToolbar } from "@/components/layout/project-toolbar";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { canEditTaskAs } from "@/lib/permissions/ui-scope";
import { useProjectAcl } from "@/modules/projects/project-acl-context";
import { scheduleLeaves } from "@/lib/schedule/progress";
import { cn } from "@/lib/utils";
import { isAtRisk } from "@/modules/tasks/at-risk";
import { AtRiskBadge } from "@/modules/tasks/at-risk-badge";
import { FinishText, VarianceText } from "@/modules/tasks/due-badge";
import { NewTaskForm } from "@/modules/tasks/new-task-form";
import {
  DUE_STATE_RANK,
  dueCounts,
  dueInfo,
  isBehindPlan,
  matchesDueFilter,
  parseDueFilter,
  varianceDays,
  type DueFilter,
} from "@/modules/tasks/overdue";
import { DependenciesEditor, WaitingOnLine } from "@/modules/tasks/dependency-ui";
import { formatLink, waitingOnLabel } from "@/modules/tasks/dependencies";
import { TaskDateEditor } from "@/modules/tasks/task-date-editor";
import { TaskDrawer } from "@/modules/tasks/task-drawer-lazy";
import {
  TaskUndoControls,
  TaskUndoProvider,
  applyTaskUndoResult,
} from "@/modules/tasks/task-undo";
import { orderTasksTree, type Task } from "@/modules/tasks/store";
import { taskHasWords, taskQueryWords } from "@/modules/tasks/task-picker";
import type { PackedTasks } from "@/modules/tasks/task-sync";
import { useLiveTaskList } from "@/modules/tasks/use-live-task-list";
import { FromNoteChip, type TaskNoteLink } from "@/modules/notes/from-note-chip";
import { RecurringMark } from "@/modules/schedule/recurring-mark";
import { formatIsoDate } from "@/lib/format";
import { useNarrowScreen } from "@/hooks/use-narrow-screen";
import { TaskListPhone } from "@/modules/tasks/task-list-phone";
import { plannedTaskPct } from "@/lib/schedule/plan-tone";
import { withSummaryDates } from "@/lib/schedule/summary-dates";
import { STATUS_LABEL } from "@/modules/schedule/gantt-model";

type Props = {
  projectId: string;
  /** Packed rows from the page (1.47.0), or plain tasks. */
  initialTasks: Task[] | PackedTasks;
  role: string;
  actorId: string;
  /** YYYY-MM-DD in America/Port_of_Spain. */
  today: string;
  /** Tasks made from meeting notes, by task id (1.14.0). */
  noteLinks?: Record<string, TaskNoteLink>;
};

type SortKey = "wbs" | "due_state" | "due_date" | "variance";

const FILTERS: { key: DueFilter | null; label: string }[] = [
  { key: null, label: "All" },
  { key: "attention", label: "Needs attention" },
  { key: "due_soon", label: "Due soon" },
  { key: "behind_plan", label: "Behind plan" },
  { key: "overdue", label: "Past finish date" },
  { key: "seriously_overdue", label: "Seriously overdue" },
];

const SORTS: { key: SortKey; label: string }[] = [
  { key: "wbs", label: "WBS order" },
  { key: "due_state", label: "Overdue first" },
  { key: "due_date", label: "Due date" },
  { key: "variance", label: "Variance" },
];

/** Shown on the toolbar; the rest are in the Filter menu. */
const ROW_FILTERS = new Set<DueFilter | null>([null, "attention"]);
const DETAILS_KEY = "pm-tu:task-table-details";

export function TaskTable({ projectId, initialTasks, role, actorId, today, noteLinks }: Props) {
  const [tasks, setTasks] = useLiveTaskList(projectId, initialTasks, { ownsRefresh: true });
  return (
    <TaskUndoProvider
      tasks={tasks}
      onApply={(result) => setTasks((list) => applyTaskUndoResult(list, result))}
    >
      <TaskTableInner
        projectId={projectId}
        tasks={tasks}
        setTasks={setTasks}
        role={role}
        actorId={actorId}
        today={today}
        noteLinks={noteLinks}
      />
    </TaskUndoProvider>
  );
}

function TaskTableInner({
  projectId,
  tasks,
  setTasks,
  role,
  actorId,
  today,
  noteLinks,
}: {
  projectId: string;
  tasks: Task[];
  setTasks: Dispatch<SetStateAction<Task[]>>;
  role: string;
  actorId: string;
  today: string;
  noteLinks?: Record<string, TaskNoteLink>;
}) {
  const router = useRouter();
  const narrow = useNarrowScreen();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [adding, setAdding] = useState(false);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [details, setDetails] = useState(false);
  useEffect(() => {
    try {
      setDetails(localStorage.getItem(DETAILS_KEY) === "1");
    } catch {
      /* storage blocked: the short table */
    }
  }, []);
  function toggleDetails(on: boolean) {
    setDetails(on);
    try {
      localStorage.setItem(DETAILS_KEY, on ? "1" : "0");
    } catch {
      /* storage blocked: lasts until reload */
    }
  }
  const [editingDates, setEditingDates] = useState<string | null>(null);
  const [editingDeps, setEditingDeps] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const findDeferred = useDeferredValue(find);
  const findKey = taskQueryWords(findDeferred).join(" ");
  const { canWrite } = useProjectAcl();
  /** One lookup for every row (1.47.0): a search per row took seconds on 5,000 tasks. */
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  const filter = parseDueFilter(searchParams.get("due"));
  const mine = searchParams.get("mine") === "1";
  const sort = (SORTS.find((s) => s.key === searchParams.get("sort"))?.key ??
    (filter ? "due_state" : "wbs")) as SortKey;

  /** As shown: summaries run from their first task to their last. */
  const shown = useMemo(() => withSummaryDates(tasks), [tasks]);
  const counts = useMemo(() => dueCounts(shown, today), [shown, today]);
  const rows = useMemo(() => {
    const leaves = new Set(scheduleLeaves(shown).map((t) => t.id));
    const parentIds = new Set(shown.map((t) => t.parent_id).filter(Boolean));
    const tree = orderTasksTree(shown).map((r, i) => ({
      ...r,
      wbsIndex: i,
      due: dueInfo(r.task, today),
      leaf: leaves.has(r.task.id),
      parent: parentIds.has(r.task.id),
      behindPlan: leaves.has(r.task.id) && isBehindPlan(r.task, today),
      variance: varianceDays(r.task),
    }));
    const words = findKey ? findKey.split(" ") : [];
    const filtered = tree.filter(
      (r) =>
        matchesDueFilter(r.due.state, filter, r.behindPlan) &&
        taskHasWords(r.task, words) &&
        (!mine || (r.task.ball_in_court_id ?? r.task.assignee_id) === actorId)
    );
    if (sort === "wbs") {
      if (!collapsed.size) return filtered;
      // Rows under a closed heading are left out.
      let hide = Infinity;
      return filtered.filter((r) => {
        if (r.depth > hide) return false;
        hide = collapsed.has(r.task.id) ? r.depth : Infinity;
        return true;
      });
    }
    const flat = filtered.map((r) => ({ ...r, depth: 0 }));
    return flat.sort((a, b) => {
      if (sort === "due_state") {
        return (
          DUE_STATE_RANK[a.due.state] - DUE_STATE_RANK[b.due.state] ||
          b.due.daysLate - a.due.daysLate ||
          (a.task.end_date ?? "9999").localeCompare(b.task.end_date ?? "9999")
        );
      }
      if (sort === "due_date") {
        return (a.task.end_date ?? "9999").localeCompare(b.task.end_date ?? "9999");
      }
      return (b.variance ?? -Infinity) - (a.variance ?? -Infinity);
    });
  }, [shown, today, filter, sort, findKey, mine, actorId, collapsed]);
  const rowKeys = useMemo(() => rows.map((r) => r.task.id), [rows]);
  // Long lists draw only the rows near the screen (1.47.0).
  const view = useVirtualRows<HTMLTableSectionElement>({ keys: rowKeys, estimate: 46 });

  const span = details ? 10 : 6;

  const selectedId = searchParams.get("task");
  const selected = selectedId && byId.has(selectedId) ? selectedId : null;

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

  function addTask(task: Task) {
    setTasks((list) => [...list, task]);
    setMessage(`Added ${task.title}`);
  }

  /** A recurring series changed: its tasks in, removed occurrences out. */
  function mergeSeries(changed: Task[], removedIds: string[]) {
    const gone = new Set(removedIds);
    const byId = new Map(changed.map((t) => [t.id, t]));
    setTasks((list) => {
      const known = new Set(list.map((t) => t.id));
      return [
        ...list.filter((t) => !gone.has(t.id)).map((t) => byId.get(t.id) ?? t),
        ...changed.filter((t) => !known.has(t.id)),
      ];
    });
  }

  /** Several at once: null clears one, undefined leaves it. */
  function setParams(values: Record<string, string | null | undefined>) {
    const next = new URLSearchParams(searchParams.toString());
    for (const [k, v] of Object.entries(values)) {
      if (v === undefined) continue;
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }
  const countOf = (key: DueFilter | null) =>
    key === null
      ? tasks.length
      : key === "attention"
        ? counts.late + counts.due_soon
        : key === "overdue"
          ? counts.late
          : counts[key];
  const mineCount = useMemo(
    () => tasks.filter((t) => (t.ball_in_court_id ?? t.assignee_id) === actorId).length,
    [tasks, actorId]
  );
  const chipClass = (on: boolean) =>
    cn(
      "h-8 rounded-lg border px-3 text-sm whitespace-nowrap transition-colors",
      on ? "border-primary bg-primary/10 font-semibold" : "bg-card hover:bg-muted"
    );
  function toggleGroup(id: string) {
    setCollapsed((cur) => {
      const next = new Set(cur);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  const taskHref = (id: string) => {
    const next = new URLSearchParams(searchParams.toString());
    next.set("task", id);
    return `/projects/${projectId}/tasks?${next.toString()}`;
  };

  return (
    <div className={cn("flex flex-col", selected && "xl:pr-[28rem]")}>
      <ProjectToolbar>
        <div className="contents">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Due filter">
            {FILTERS.filter((f) => ROW_FILTERS.has(f.key) || filter === f.key).map((f) => {
              const n = countOf(f.key);
              const active = filter === f.key && !(f.key === null && mine);
              if (!n && f.key && !active) return null;
              return (
                <button
                  key={f.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setParams({ due: f.key, mine: f.key === null ? null : undefined })}
                  className={chipClass(active)}
                >
                  {f.label} <span className="tabular-nums">{n}</span>
                </button>
              );
            })}
            {mineCount || mine ? (
              <button
                type="button"
                aria-pressed={mine}
                onClick={() => setParams({ mine: mine ? null : "1" })}
                className={chipClass(mine)}
              >
                Mine <span className="tabular-nums">{mineCount}</span>
              </button>
            ) : null}
          </div>
          <div className="ml-auto flex items-center gap-2 max-md:w-full">
            <TaskUndoControls />
            <input
              type="search"
              aria-label="Find a task"
              placeholder="Find a task"
              value={find}
              onChange={(e) => setFind(e.target.value)}
              className="border-input bg-card h-8 w-40 min-w-0 rounded-lg border px-3 text-sm max-md:flex-1"
            />
            <Popover>
              <PopoverTrigger
                render={<Button type="button" size="sm" variant="outline" data-testid="tasks-filter-menu" />}
              >
                <ListFilter className="size-3.5" aria-hidden />
                Filter
              </PopoverTrigger>
              <PopoverContent className="grid w-72 gap-4 p-4">
                <fieldset className="grid gap-1.5">
                  <legend className="text-muted-foreground mb-1.5 text-xs">Show</legend>
                  <div className="flex flex-wrap gap-1.5">
                    {FILTERS.map((f) => (
                      <button
                        key={f.label}
                        type="button"
                        aria-pressed={filter === f.key}
                        onClick={() => setParams({ due: f.key })}
                        className={chipClass(filter === f.key)}
                      >
                        {f.label} <span className="tabular-nums">{countOf(f.key)}</span>
                      </button>
                    ))}
                  </div>
                </fieldset>
                <label className="grid gap-1.5 text-sm">
                  <span className="text-muted-foreground text-xs">Sort</span>
                  <select
                    aria-label="Sort tasks"
                    value={sort}
                    onChange={(e) => setParam("sort", e.target.value)}
                    className="border-input bg-card h-8 rounded-lg border px-2 text-sm"
                  >
                    {SORTS.map((s) => (
                      <option key={s.key} value={s.key}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
                {narrow ? null : (
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={details}
                      onChange={(e) => toggleDetails(e.target.checked)}
                      data-testid="tasks-details-toggle"
                    />
                    <span>
                      More columns
                      <span className="text-muted-foreground block text-xs">
                        Dates, predecessors and baseline, edited in the row
                      </span>
                    </span>
                  </label>
                )}
              </PopoverContent>
            </Popover>
            <Can permission="tasks.create" role={role}>
              <Button type="button" size="sm" disabled={adding} onClick={() => setAdding(true)}>
                <Plus className="size-3.5" aria-hidden />
                Add task
              </Button>
            </Can>
          </div>
        </div>
      </ProjectToolbar>

      {adding ? (
        <div className="border-b p-4 sm:px-6">
        <NewTaskForm
          projectId={projectId}
          tasks={tasks}
          onCreated={(task) => {
            setAdding(false);
            addTask(task);
          }}
          onCancel={() => setAdding(false)}
        />
        </div>
      ) : null}
      {message ? <p role="status" className="border-b px-4 py-2 text-sm sm:px-6">{message}</p> : null}
      {narrow ? (
        <div className="p-4">
        <TaskListPhone
          rows={rows}
          hrefFor={taskHref}
          today={today}
          empty={
            tasks.length === 0
              ? "No tasks yet. Use “Add task” to add the first one."
              : "No tasks match this filter."
          }
        />
        </div>
      ) : (
      <div className="bg-card overflow-x-auto">
        {/* The name keeps 16rem; a narrow window (or the notes pane) scrolls. */}
        <table
          className={cn("w-full table-fixed text-left text-sm", details ? "min-w-[92rem]" : "min-w-[58rem]")}
          data-details={details ? "true" : undefined}
        >
          <colgroup>
            <col className="w-20" />
            <col />
            <col className="w-40" />
            <col className="w-12" />
            <col className="w-56" />
            <col className="w-36" />
            {details ? (
              <>
                <col className="w-52" />
                <col className="w-48" />
                <col className="w-28" />
                <col className="w-20" />
              </>
            ) : null}
          </colgroup>
          <thead>
            <tr className="text-muted-foreground border-b">
              <th className="py-2.5 pl-6 font-normal">
                <span className="sr-only">WBS</span>
              </th>
              <th className="py-2.5 pr-3 font-normal">Task</th>
              <th className="py-2.5 pr-3 font-normal">Status</th>
              <th className="py-2.5 font-normal">
                <span className="sr-only">With</span>
              </th>
              <th className="py-2.5 pr-3 font-normal">Progress</th>
              <th className="py-2.5 pr-11 text-right font-normal">Finish</th>
              {details ? (
                <>
                  <th className="py-2.5 pr-3 font-normal">Dates</th>
                  <th className="py-2.5 pr-3 font-normal">Predecessors</th>
                  <th className="py-2.5 pr-3 font-normal">Baseline due</th>
                  <th className="py-2.5 pr-3 font-normal">Variance</th>
                </>
              ) : null}
            </tr>
          </thead>
          <tbody ref={view.listRef}>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={span} className="text-muted-foreground px-6 py-6">
                  {tasks.length === 0
                    ? "No tasks yet. Use “Add task” to add the first one."
                    : "No tasks match this filter."}
                </td>
              </tr>
            ) : null}
            {view.padTop > 0 ? (
              <tr aria-hidden="true" data-virtual-pad="top">
                <td colSpan={span} style={{ height: view.padTop, padding: 0, border: 0 }} />
              </tr>
            ) : null}
            {rows.slice(view.start, view.end).map(({ task: t, depth, due, variance, parent, leaf }) => {
              const heading = parent && sort === "wbs";
              const waiting = waitingOnLabel(t, byId, today);
              return (
              <tr
                key={t.id}
                ref={view.measure(t.id)}
                data-due-state={due.state}
                data-at-risk={isAtRisk(t) ? "1" : undefined}
                aria-selected={selected === t.id || undefined}
                className={cn(
                  "border-b align-middle transition-colors",
                  selected === t.id ? "bg-primary/10" : "hover:bg-muted/60",
                  heading && "font-semibold"
                )}
              >
                <td
                  className="text-muted-foreground py-2.5 pl-6 font-normal tabular-nums"
                  data-wbs={t.wbs_code ?? ""}
                >
                  {t.wbs_code || "—"}
                </td>
                <td className="py-2.5 pr-3" style={depth ? { paddingLeft: depth * 16 } : undefined}>
                  <span className="flex items-center gap-1">
                    {heading ? (
                      <button
                        type="button"
                        aria-expanded={!collapsed.has(t.id)}
                        aria-label={`${collapsed.has(t.id) ? "Open" : "Close"} ${t.title}`}
                        onClick={() => toggleGroup(t.id)}
                        className="text-muted-foreground hover:text-foreground -ml-5 shrink-0 rounded"
                      >
                        {collapsed.has(t.id) ? (
                          <ChevronRight className="size-4" aria-hidden />
                        ) : (
                          <ChevronDown className="size-4" aria-hidden />
                        )}
                      </button>
                    ) : null}
                  <Link
                    href={taskHref(t.id)}
                    scroll={false}
                    className="line-clamp-2 break-words hover:underline"
                    title={t.title}
                  >
                    <ChangedDot taskId={t.id} className="mr-1.5 align-middle" />
                    {t.title}
                    {t.recurrence_id ? (
                      <RecurringMark occurrence={t.occurrence_index != null} className="ml-1 align-middle" />
                    ) : null}
                  </Link>
                  </span>
                  {noteLinks?.[t.id] ? (
                    <FromNoteChip projectId={projectId} link={noteLinks[t.id]!} />
                  ) : null}
                </td>
                <td className="py-2.5 pr-3 font-normal">
                  {heading ? null : (
                    <span
                      className={cn(
                        t.status === "done"
                          ? "text-health-on-track"
                          : t.status === "blocked"
                            ? "text-health-delayed"
                            : t.status === "in_progress"
                              ? "text-foreground"
                              : "text-muted-foreground"
                      )}
                    >
                      {waiting && t.status === "todo" ? "Waiting" : STATUS_LABEL[t.status]}
                    </span>
                  )}
                  {isAtRisk(t) ? <AtRiskBadge compact /> : null}
                  {details ? <WaitingOnLine text={waiting} className="block max-w-48" /> : null}
                </td>
                <td className="py-2.5">
                  <BallInCourtDot task={t} />
                </td>
                <td className="py-2.5 pr-3 font-normal">
                  <PlanBar
                    value={t.progress}
                    planned={leaf && t.status !== "cancelled" && t.status !== "na" ? plannedTaskPct(t, today) : null}
                    label={
                      t.qty_planned && t.qty_planned > 0
                        ? `${t.qty_measured ?? 0}/${t.qty_planned} ${t.qty_unit ?? ""}`.trim()
                        : `Progress of ${t.title}`
                    }
                  />
                </td>
                <td className="py-2.5 pr-11 text-right font-normal whitespace-nowrap tabular-nums">
                  <FinishText due={due} end={t.end_date} />
                </td>
                {details ? (
                <>
                <td className="py-2.5 font-normal pr-3 text-xs">
                  {editingDates === t.id ? (
                    <TaskDateEditor
                      task={t}
                      source="table"
                      compact
                      onSaved={(next) => {
                        replaceTask(next);
                        setMessage(`Updated dates for ${next.title}`);
                      }}
                      onSuccessorsMoved={(moved) => {
                        moved.forEach(replaceTask);
                        setMessage(`Shifted ${moved.length} successor(s)`);
                      }}
                      onDone={() => setEditingDates(null)}
                      onCancel={() => setEditingDates(null)}
                    />
                  ) : (
                    <span className="inline-flex flex-wrap items-center gap-2">
                      <span className="whitespace-nowrap">
                        {formatIsoDate(t.start_date)} → {formatIsoDate(t.end_date)}
                      </span>
                      {canWrite && canEditTaskAs(role, actorId, t) && !t.date_locked ? (
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-foreground underline"
                          onClick={() => setEditingDates(t.id)}
                        >
                          Edit
                        </button>
                      ) : null}
                    </span>
                  )}
                </td>
                <td className="py-2.5 font-normal pr-3 text-xs">
                  {editingDeps === t.id ? (
                    <div className="grid gap-1">
                      <DependenciesEditor
                        key={`${t.id}-${t.version}`}
                        task={t}
                        tasks={tasks}
                        canEdit={canWrite && canEditTaskAs(role, actorId, t)}
                        compact
                        onSaved={(next) => {
                          replaceTask(next);
                          setEditingDeps(null);
                          setMessage(`Updated predecessors for ${next.title}`);
                        }}
                      />
                      <button
                        type="button"
                        className="text-muted-foreground w-fit underline"
                        onClick={() => setEditingDeps(null)}
                      >
                        Close
                      </button>
                    </div>
                  ) : (
                    <span className="flex max-w-full flex-col gap-0.5">
                      {(t.dependencies ?? []).length
                        ? t.dependencies.map((d) => {
                            const title = byId.get(d.depends_on_task_id)?.title ?? "?";
                            return (
                              <span
                                key={d.depends_on_task_id}
                                className="truncate"
                                title={`${title} ${formatLink(d)}`}
                              >
                                {title}{" "}
                                <span className="text-muted-foreground">{formatLink(d)}</span>
                              </span>
                            );
                          })
                        : <span className="text-muted-foreground">—</span>}
                      {canWrite && canEditTaskAs(role, actorId, t) ? (
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-foreground w-fit underline"
                          onClick={() => setEditingDeps(t.id)}
                        >
                          Edit
                        </button>
                      ) : null}
                    </span>
                  )}
                </td>
                <td className="py-2.5 font-normal pr-3 text-xs whitespace-nowrap">
                  {formatIsoDate(t.baseline_due)}
                </td>
                <td className="py-2.5 font-normal pr-3 text-xs">
                  <VarianceText days={variance} />
                </td>
                </>
                ) : null}
              </tr>
              );
            })}
            {view.padBottom > 0 ? (
              <tr aria-hidden="true" data-virtual-pad="bottom">
                <td colSpan={span} style={{ height: view.padBottom, padding: 0, border: 0 }} />
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      )}
      {selected ? (
        <TaskDrawer
          key={selected}
          taskId={selected}
          role={role}
          actorId={actorId}
          today={today}
          projectTasks={tasks}
          onClose={() => setParam("task", null)}
          onUpdated={replaceTask}
          onCreated={addTask}
          onDeleted={(task) => {
            setTasks((list) => list.filter((t) => t.id !== task.id));
            setParam("task", null);
            setMessage(`Deleted ${task.title}`);
          }}
          onSeriesChanged={mergeSeries}
          onOpenTask={(id) => setParam("task", id)}
        />
      ) : null}
    </div>
  );
}
