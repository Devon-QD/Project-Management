"use client";

import { Download, RotateCcw } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { usePendingAction } from "@/hooks/use-pending-action";
import { formatDayMonth, formatMoney } from "@/lib/format";
import { CONTOURS, CONTOUR_HINT, CONTOUR_LABEL, type Contour } from "@/lib/schedule/contours";
import { addDaysIso, roundHours, spreadPeriodEdit } from "@/lib/schedule/timephased";
import { cn } from "@/lib/utils";
import { GANTT_ROW_H, virtualWindow } from "@/modules/schedule/gantt-virtual";
import type { GanttZoom } from "@/modules/schedule/gantt-model";
import {
  getUsageAction,
  setAssignmentDaysAction,
  setAssignmentOvertimeAction,
  type SetAssignmentDaysInput,
  type SetAssignmentDaysResult,
  type UsageData,
  type UsageDateChange,
} from "@/modules/schedule/usage-actions";
import { usageCsv, usageTable, usageXlsx } from "@/modules/schedule/usage-export";
import {
  computeUsage,
  usageColumns,
  usageGrain,
  usageRange,
  usageRows,
  UsageCells,
  type UsageColumn,
  type UsageCalc,
  type UsageMode,
  type UsageRow,
  type UsageTask,
} from "@/modules/schedule/usage-model";
import { SuccessorShiftPrompt } from "@/modules/tasks/dependency-ui";

const NAME_W = 280;
const WORK_W = 72;
const COST_W = 96;
const SHAPE_W = 132;
const COL_W = { day: 48, week: 60, month: 72 } as const;
/** Columns past the last planned day, so hours can be typed after the finish. */
const TAIL = { day: 14, week: 28, month: 62 } as const;

const fmtH = (n: number) => {
  const r = roundHours(n);
  return Number.isInteger(r) ? String(r) : r.toFixed(r * 10 === Math.round(r * 10) ? 1 : 2);
};

function download(name: string, type: string, body: BlobPart) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * The last usage payload, with the server's revision for it, and the hours
 * worked out from it. Kept for one project while the page is open, so going
 * back to Task usage or Resource usage after the Gantt shows at once: the
 * server only confirms the revision is current, and the calculation (about
 * half a second at 10,000 assignments) is reused while the schedule's tasks
 * are the same objects.
 */
type UsageCacheEntry = { projectId: string; revision: string; data: UsageData };
let usageCache: UsageCacheEntry | null = null;
let baseCalcCache: { data: UsageData; tasks: readonly UsageTask[]; calc: UsageCalc } | null = null;

/** Hours with nothing typed, reused while the data and tasks are the same. */
function usageBaseCalc(tasks: readonly UsageTask[], data: UsageData): UsageCalc {
  if (baseCalcCache && baseCalcCache.data === data && baseCalcCache.tasks === tasks) return baseCalcCache.calc;
  const calc = computeUsage({ tasks, data });
  baseCalcCache = { data, tasks, calc };
  return calc;
}

/**
 * Fetch the grid's data, sending the revision of the cached copy: an
 * unchanged answer reuses that copy (the same object, so memos keep).
 */
async function fetchUsage(projectId: string): Promise<{ ok: true; data: UsageData } | { ok: false; error: string }> {
  const cached = usageCache?.projectId === projectId ? usageCache : null;
  let res = await getUsageAction(projectId, cached?.revision ?? null);
  if (res.ok && "unchanged" in res) {
    if (usageCache?.projectId === projectId && usageCache.revision === res.revision) {
      return { ok: true, data: usageCache.data };
    }
    res = await getUsageAction(projectId, null);
  }
  if (!res.ok) return res;
  if ("unchanged" in res) return { ok: false, error: "Could not load hours by day." };
  if (res.revision) {
    usageCache = { projectId, revision: res.revision, data: res.data };
  } else if (usageCache?.projectId === projectId) {
    usageCache = null;
  }
  if (baseCalcCache && baseCalcCache.data !== res.data) baseCalcCache = null;
  return { ok: true, data: res.data };
}

/**
 * Task usage / Resource usage: hours per day, week or month (following the
 * Gantt zoom) for every assignment, with cost, over-allocation in red and
 * approved timesheet hours before the status date. People with schedule
 * edit rights type hours into assignment cells; a batch saves as one
 * audited change.
 */
export function UsageGrid({
  projectId,
  projectCode,
  tasks,
  zoom,
  mode,
  canEdit,
  onChanged,
}: {
  projectId: string;
  projectCode?: string | null;
  tasks: readonly UsageTask[];
  zoom: GanttZoom;
  mode: UsageMode;
  canEdit: boolean;
  /** The schedule changed on the server (dates, work): reload the Gantt. */
  onChanged: () => void;
}) {
  // Shown at once from the cache; editing waits until the server confirms it.
  const [data, setData] = useState<UsageData | null>(() =>
    usageCache?.projectId === projectId ? usageCache.data : null
  );
  const [fresh, setFresh] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pending, setPending] = useState<Map<string, Map<string, number>>>(() => new Map());
  const [editing, setEditing] = useState<{ rowId: string; colKey: string } | null>(null);
  const [draft, setDraft] = useState("");
  const [onlyWithResources, setOnlyWithResources] = useState(true);
  const [showCost, setShowCost] = useState(true);
  /** Overtime rows: null = shown when some assignment plans overtime. */
  const [overtimeChoice, setOvertimeChoice] = useState<boolean | null>(null);
  const [otEdit, setOtEdit] = useState<{ assignmentId: string; text: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [moves, setMoves] = useState<UsageDateChange[]>([]);
  const [saving, startSaving] = usePendingAction();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, left: 0, height: 560, width: 1200 });

  const load = useCallback(async () => {
    const res = await fetchUsage(projectId);
    if (res.ok) {
      setData(res.data);
      setFresh(true);
      setLoadError(null);
    } else {
      setLoadError(res.error);
    }
  }, [projectId]);

  useEffect(() => {
    let live = true;
    void fetchUsage(projectId).then((res) => {
      if (!live) return;
      if (res.ok) {
        setData(res.data);
        setFresh(true);
      } else setLoadError(res.error);
    });
    return () => {
      live = false;
    };
  }, [projectId]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () =>
      setView((v) => ({ ...v, height: el.clientHeight || v.height, width: el.clientWidth || v.width }));
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [data]);

  const editable = canEdit && Boolean(data?.canEdit) && fresh;
  const grain = usageGrain(zoom);
  const colW = COL_W[grain];
  const leftW = NAME_W + WORK_W + (showCost ? COST_W : 0) + SHAPE_W;

  // Nothing typed: the cached calculation. Typing: only the typed tasks'
  // assignments and their resources' over-allocation are worked out again.
  const baseCalc = useMemo(() => (data ? usageBaseCalc(tasks, data) : null), [data, tasks]);
  const calc = useMemo(
    () =>
      data && baseCalc
        ? pending.size
          ? computeUsage({ tasks, data, pending, base: baseCalc })
          : baseCalc
        : null,
    [data, tasks, pending, baseCalc]
  );
  const showOvertime = overtimeChoice ?? Boolean(calc?.anyOvertime);
  const rows = useMemo(
    () => (data ? usageRows({ mode, tasks, data, onlyWithResources, overtime: showOvertime }) : []),
    [data, tasks, mode, onlyWithResources, showOvertime]
  );
  const columns = useMemo(() => {
    if (!calc || !data) return [] as UsageColumn[];
    const range = usageRange(calc) ?? { from: data.statusDate, to: data.statusDate };
    return usageColumns(range.from, addDaysIso(range.to, TAIL[grain]), zoom);
  }, [calc, data, grain, zoom]);
  const cells = useMemo(() => (calc ? new UsageCells(calc, grain) : null), [calc, grain]);
  const taskById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const resourceName = useMemo(
    () => new Map((data?.resources ?? []).map((r) => [r.id, r.name])),
    [data]
  );

  // Assignments the grid leaves out: materials and cost resources (no hours).
  const otherCount = useMemo(() => {
    if (!data) return 0;
    const type = new Map(data.resources.map((r) => [r.id, r.type]));
    return data.assignments.filter((a) => {
      const t = type.get(a.resource_id);
      return taskById.has(a.task_id) && (t === "material" || t === "cost");
    }).length;
  }, [data, taskById]);

  const pendingCount = useMemo(() => {
    let n = 0;
    for (const m of pending.values()) n += m.size;
    return n;
  }, [pending]);

  const rowWin = virtualWindow({
    scrollTop: view.top,
    viewportHeight: Math.max(1, view.height - GANTT_ROW_H),
    rowCount: rows.length,
  });
  const colWin = virtualWindow({
    scrollTop: Math.max(0, view.left - 0),
    viewportHeight: Math.max(1, view.width - leftW),
    rowCount: columns.length,
    rowHeight: colW,
    overscan: 4,
  });
  const visibleCols = columns.slice(colWin.start, colWin.end);
  const totalW = leftW + columns.length * colW;

  // Start near the status date.
  const scrolledFor = useRef<string | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !data || !columns.length) return;
    const key = `${grain}|${columns[0]!.key}`;
    if (scrolledFor.current === key) return;
    scrolledFor.current = key;
    const idx = columns.findIndex((c) => c.days.includes(data.statusDate));
    if (idx > 2) el.scrollLeft = (idx - 2) * colW;
  }, [columns, data, grain, colW]);

  // ------------------------------------------------------------- editing

  const startEdit = (row: UsageRow, col: UsageColumn) => {
    if (!editable || row.kind !== "assignment" || !cells || saving) return;
    setEditing({ rowId: row.id, colKey: col.key });
    const h = cells.cell(row, col.key).hours;
    setDraft(h > 1e-9 ? fmtH(h) : "");
    setError(null);
  };

  const commitEdit = (row: UsageRow, col: UsageColumn, raw: string) => {
    setEditing(null);
    if (!calc || !row.assignmentId) return;
    const text = raw.trim().replace(/h$/i, "").trim();
    const value = text === "" ? 0 : Number(text);
    if (!Number.isFinite(value) || value < 0) {
      setError("Type hours as a number, like 6 or 7.5.");
      return;
    }
    const c = calc.byAssignment.get(row.assignmentId);
    if (!c?.start) {
      setError("This task has no dates yet. Give it dates first.");
      return;
    }
    const current = cells?.cell(row, col.key).hours ?? 0;
    if (Math.abs(current - value) < 0.005) return;
    // The row shows each day's total, overtime included.
    const byDate = new Map(c.spread.days.map((d) => [d.date, d.hours + d.overtime]));
    const days = col.days.filter((d) => d >= c.start!);
    if (!days.length) {
      setError(`That is before the task starts (${formatDayMonth(c.start)}). Move its start first.`);
      return;
    }
    const edits =
      grain === "day"
        ? new Map([[days[0]!, roundHours(value)]])
        : spreadPeriodEdit(
            days.map((d) => ({ date: d, hours: byDate.get(d) ?? 0, working: c.works(d) })),
            value
          );
    if ([...edits.values()].some((h) => h > 24)) {
      setError("That puts more than 24 hours on a day. Spread it over more days.");
      return;
    }
    setPending((prev) => {
      const next = new Map(prev);
      const mine = new Map(next.get(c.id) ?? []);
      for (const [d, h] of edits) {
        // Typing a day back to what it was before is no change.
        const before = c.base.days.find((x) => x.date === d);
        if (before && Math.abs(before.hours + before.overtime - h) < 0.005 && !before.edited) mine.delete(d);
        else if (!before && h === 0) mine.delete(d);
        else mine.set(d, h);
      }
      if (mine.size) next.set(c.id, mine);
      else next.delete(c.id);
      return next;
    });
    const moved = edits.size && [...edits].some(([d, h]) => h > 0 && c.savedFinish && d > c.savedFinish);
    setNotice(
      moved
        ? "Hours past the finish move it when you save. Everyone else on the task keeps their days."
        : null
    );
  };

  const onCellKey = (e: KeyboardEvent<HTMLInputElement>, row: UsageRow, col: UsageColumn) => {
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      commitEdit(row, col, draft);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setEditing(null);
    }
  };

  const send = (changes: SetAssignmentDaysInput["changes"], done?: () => void) => {
    if (!calc) return;
    setError(null);
    const touched = new Set<string>();
    for (const ch of changes) {
      const c = calc.byAssignment.get(ch.assignmentId);
      if (c) touched.add(c.taskId);
    }
    const taskVersions: Record<string, number> = {};
    for (const id of touched) {
      const v = taskById.get(id)?.version;
      if (typeof v === "number") taskVersions[id] = v;
    }
    startSaving(async () => {
      afterSave(await setAssignmentDaysAction({ projectId, changes, taskVersions }), done);
    });
  };

  const afterSave = (res: SetAssignmentDaysResult, done?: () => void) => {
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setData((d) =>
      d
        ? {
            ...d,
            assignments: d.assignments.map((a) => res.assignments.find((x) => x.id === a.id) ?? a),
          }
        : d
    );
    done?.();
    const shifting = res.dateChanges.filter((m) => m.successorShifts.some((s) => !s.locked));
    setMoves(shifting);
    setNotice(
      res.dateChanges.length
        ? res.dateChanges.map((m) => `“${m.title}” now finishes ${formatDayMonth(m.to)}.`).join(" ")
        : "Saved."
    );
    onChanged();
    void load();
  };

  /** The Overtime row's total: the assignment's planned overtime (it can shorten the task). */
  const commitOvertime = (assignmentId: string, raw: string) => {
    setOtEdit(null);
    const c = calc?.byAssignment.get(assignmentId);
    if (!c) return;
    const text = raw.trim().replace(/h$/i, "").trim();
    const value = text === "" ? 0 : Number(text);
    if (!Number.isFinite(value) || value < 0) {
      setError("Type overtime as a number of hours, like 8 or 12.5.");
      return;
    }
    if (Math.abs(value - c.overtime) < 0.005) return;
    if (pending.has(assignmentId)) {
      setError("Save or discard the hours you typed for this row first.");
      return;
    }
    setError(null);
    const version = taskById.get(c.taskId)?.version;
    startSaving(async () => {
      afterSave(
        await setAssignmentOvertimeAction({
          projectId,
          assignmentId,
          overtimeHours: roundHours(value),
          ...(typeof version === "number" ? { taskVersion: version } : {}),
        })
      );
    });
  };

  const save = () => {
    if (!calc) return;
    const changes = [...calc.byAssignment.values()]
      .filter((c) => c.typing.size)
      .map((c) => ({
        assignmentId: c.id,
        days: [...(pending.get(c.id) ?? [])].map(([date, hours]) => ({ date, hours })),
      }));
    if (!changes.length) return;
    send(changes, () => setPending(new Map()));
  };

  const setContour = (assignmentId: string, contour: Contour) => {
    if (pending.has(assignmentId)) {
      setError("Save or discard the hours you typed for this row first.");
      return;
    }
    send([{ assignmentId, contour }]);
  };

  const resetRow = (assignmentId: string) => send([{ assignmentId, reset: true }]);

  // ------------------------------------------------------------- export

  const exportAs = (kind: "csv" | "xlsx") => {
    if (!cells || !calc) return;
    const table = usageTable({
      rows,
      columns,
      cells,
      parentLabel: (row) =>
        row.kind !== "assignment"
          ? null
          : mode === "task"
            ? (taskById.get(row.taskId ?? "")?.title ?? null)
            : (resourceName.get(row.resourceId ?? "") ?? null),
    });
    const stem = `${(projectCode || "schedule").replace(/[^A-Za-z0-9_-]/g, "")}-${mode}-usage-${grain}`;
    if (kind === "csv") download(`${stem}.csv`, "text/csv;charset=utf-8", usageCsv(table));
    else
      download(
        `${stem}.xlsx`,
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        usageXlsx(table, mode === "task" ? "Task usage" : "Resource usage") as BlobPart
      );
  };

  // ------------------------------------------------------------- render

  if (loadError) {
    return (
      <p className="text-destructive border p-3 text-sm" data-testid="usage-grid-error">
        {loadError}
      </p>
    );
  }
  if (!data || !calc || !cells) {
    return (
      <p className="text-muted-foreground border p-3 text-sm" data-testid="usage-grid-loading">
        Loading hours by day…
      </p>
    );
  }

  const statusDate = data.statusDate;
  const assignmentCount = calc.byAssignment.size;

  return (
    <section className="space-y-2" data-testid="usage-grid" data-usage-mode={mode} data-usage-grain={grain}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className="text-sm font-semibold">{mode === "task" ? "Task usage" : "Resource usage"}</span>
        <span className="text-muted-foreground">
          Hours per {grain} · {assignmentCount.toLocaleString("en-US")} work assignment
          {assignmentCount === 1 ? "" : "s"}
          {otherCount > 0 ? (
            // Materials and cost resources have no hours: the budget costs them.
            <span data-testid="usage-other-assignments">
              {" "}
              ({otherCount.toLocaleString("en-US")} material or cost assignment{otherCount === 1 ? "" : "s"} not
              shown: they have no hours; the budget includes their cost)
            </span>
          ) : null}{" "}
          · actual hours up to {statusDate}
        </span>
        {mode === "task" ? (
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={onlyWithResources}
              onChange={(e) => setOnlyWithResources(e.target.checked)}
              data-testid="usage-only-resourced"
            />
            Only tasks with resources
          </label>
        ) : null}
        <label
          className="flex items-center gap-1"
          title="An Overtime row under each assignment: planned overtime hours and what they cost"
        >
          <input
            type="checkbox"
            checked={showOvertime}
            onChange={(e) => setOvertimeChoice(e.target.checked)}
            data-testid="usage-show-overtime"
          />
          Overtime
        </label>
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={showCost}
            onChange={(e) => setShowCost(e.target.checked)}
            data-testid="usage-show-cost"
          />
          Cost
        </label>
        <span className="ml-auto flex items-center gap-2">
          <span className="text-muted-foreground hidden items-center gap-2 text-[10px] md:flex">
            <span className="text-destructive font-semibold">Red</span> over-allocated
            <span className="italic">Italic</span> typed by hand
            <span className="text-primary">a</span> actual
          </span>
          <Button type="button" size="sm" variant="outline" className="rounded-sm" onClick={() => exportAs("csv")} data-testid="usage-export-csv">
            <Download className="size-3.5" aria-hidden /> CSV
          </Button>
          <Button type="button" size="sm" variant="outline" className="rounded-sm" onClick={() => exportAs("xlsx")} data-testid="usage-export-xlsx">
            <Download className="size-3.5" aria-hidden /> Excel
          </Button>
        </span>
      </div>

      {pendingCount ? (
        <div
          className="bg-primary/5 border-primary/40 flex flex-wrap items-center gap-2 border px-2 py-1.5 text-xs"
          data-testid="usage-pending"
          role="status"
        >
          <span>
            {pendingCount} day{pendingCount === 1 ? "" : "s"} changed, not saved yet.
          </span>
          {calc.finishMoves.size ? (
            <span className="text-health-at-risk">
              {[...calc.finishMoves].map(([id, to]) => `“${taskById.get(id)?.title ?? "Task"}” finish → ${to}`).join("; ")}
            </span>
          ) : null}
          <span className="ml-auto flex gap-2">
            <Button type="button" size="sm" className="rounded-sm" onClick={save} disabled={saving} data-testid="usage-save">
              {saving ? "Saving…" : "Save"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="rounded-sm"
              onClick={() => {
                setPending(new Map());
                setNotice(null);
              }}
              disabled={saving}
            >
              Discard
            </Button>
          </span>
        </div>
      ) : null}
      {error ? (
        <p className="text-destructive text-xs" role="alert" data-testid="usage-error">
          {error}
        </p>
      ) : notice ? (
        <p className="text-muted-foreground text-xs" role="status" data-testid="usage-notice">
          {notice}
        </p>
      ) : null}

      <div
        ref={scrollRef}
        className="bg-background relative max-h-[max(24rem,calc(100dvh-17rem))] overflow-auto border"
        data-testid="usage-scroll"
        data-usage-rows={rows.length}
        data-usage-rendered={rowWin.rendered}
        onScroll={(e) => {
          const el = e.currentTarget;
          setView((v) =>
            v.top === el.scrollTop && v.left === el.scrollLeft ? v : { ...v, top: el.scrollTop, left: el.scrollLeft }
          );
        }}
        role="grid"
        aria-label={mode === "task" ? "Task usage" : "Resource usage"}
        aria-rowcount={rows.length + 1}
      >
        <div style={{ width: totalW }} className="relative">
          <div
            className="bg-muted sticky top-0 z-20 flex border-b text-[11px] font-medium"
            style={{ height: GANTT_ROW_H, width: totalW }}
            role="row"
          >
            <div className="bg-muted sticky left-0 z-30 flex shrink-0 border-r" style={{ width: leftW }}>
              <div className="flex items-center px-2" style={{ width: NAME_W }} role="columnheader">
                {mode === "task" ? "Task / resource" : "Resource / task"}
              </div>
              <div className="flex items-center justify-end px-2" style={{ width: WORK_W }} role="columnheader">
                Work
              </div>
              {showCost ? (
                <div className="flex items-center justify-end px-2" style={{ width: COST_W }} role="columnheader">
                  Cost
                </div>
              ) : null}
              <div className="flex items-center px-2" style={{ width: SHAPE_W }} role="columnheader">
                Contour
              </div>
            </div>
            <div style={{ width: colWin.start * colW }} className="shrink-0" />
            {visibleCols.map((col) => (
              <div
                key={col.key}
                className={cn(
                  "flex shrink-0 items-center justify-center border-r",
                  col.days.includes(statusDate) && "bg-primary/10"
                )}
                style={{ width: colW }}
                title={col.title}
                role="columnheader"
                data-usage-col={col.key}
              >
                {col.label}
              </div>
            ))}
          </div>

          {rowWin.padTop ? <div style={{ height: rowWin.padTop }} aria-hidden /> : null}
          {rows.slice(rowWin.start, rowWin.end).map((row) => {
            const totals = cells.totals(row);
            const a = row.assignmentId ? calc.byAssignment.get(row.assignmentId) : null;
            const stored = row.assignmentId ? data.assignments.find((x) => x.id === row.assignmentId) : null;
            const bold = row.kind === "task" || row.kind === "resource";
            const overtimeRow = row.kind === "overtime";
            return (
              <div
                key={row.id}
                className={cn("flex border-b text-xs", bold && "bg-muted/40 font-semibold")}
                style={{ height: GANTT_ROW_H, width: totalW }}
                role="row"
                data-testid={`usage-row-${row.id}`}
              >
                <div
                  className={cn("bg-background sticky left-0 z-10 flex shrink-0 border-r", bold && "bg-muted")}
                  style={{ width: leftW }}
                >
                  <div
                    className="flex min-w-0 items-center gap-1 px-2"
                    style={{ width: NAME_W, paddingLeft: 8 + row.depth * 14 }}
                    title={row.label}
                  >
                    <span className={cn("truncate", overtimeRow && "text-muted-foreground")}>{row.label}</span>
                    {a?.typedDays ? (
                      <span className="text-muted-foreground shrink-0 text-[10px] font-normal italic">contoured</span>
                    ) : null}
                  </div>
                  {overtimeRow && row.assignmentId ? (
                    <div
                      className="flex items-center justify-end px-1 tabular-nums"
                      style={{ width: WORK_W }}
                      data-testid={`usage-overtime-${row.assignmentId}`}
                      data-hours={roundHours(totals.hours)}
                    >
                      {editable ? (
                        <input
                          inputMode="decimal"
                          className="bg-background h-6 w-full border px-1 text-right text-xs"
                          value={otEdit?.assignmentId === row.assignmentId ? otEdit.text : fmtH(totals.hours)}
                          disabled={saving}
                          onFocus={(e) => {
                            setOtEdit({ assignmentId: row.assignmentId!, text: fmtH(totals.hours) });
                            e.currentTarget.select();
                          }}
                          onChange={(e) => setOtEdit({ assignmentId: row.assignmentId!, text: e.target.value })}
                          onBlur={(e) => {
                            if (otEdit?.assignmentId === row.assignmentId) commitOvertime(row.assignmentId!, e.currentTarget.value);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              commitOvertime(row.assignmentId!, e.currentTarget.value);
                            } else if (e.key === "Escape") {
                              e.preventDefault();
                              setOtEdit(null);
                              e.currentTarget.blur();
                            }
                          }}
                          aria-label={`Overtime hours for ${resourceName.get(row.resourceId ?? "") ?? "resource"} on ${taskById.get(row.taskId ?? "")?.title ?? "task"}`}
                          title="Planned overtime hours. Only regular hours need days, so overtime shortens the task."
                          data-testid={`usage-overtime-input-${row.assignmentId}`}
                        />
                      ) : (
                        <>{fmtH(totals.hours)} h</>
                      )}
                    </div>
                  ) : (
                    <div
                      className="flex items-center justify-end px-2 tabular-nums"
                      style={{ width: WORK_W }}
                      data-testid={row.assignmentId ? `usage-work-${row.assignmentId}` : `usage-work-${row.id}`}
                      data-hours={roundHours(totals.hours)}
                    >
                      {fmtH(totals.hours)} h
                    </div>
                  )}
                  {showCost ? (
                    <div
                      className="flex items-center justify-end px-2 tabular-nums"
                      style={{ width: COST_W }}
                      data-testid={
                        overtimeRow
                          ? `usage-overtime-cost-${row.assignmentId}`
                          : row.assignmentId
                            ? `usage-cost-${row.assignmentId}`
                            : `usage-cost-${row.id}`
                      }
                      data-cost={Math.round(totals.cost * 100) / 100}
                    >
                      {totals.cost > 0 ? formatMoney(totals.cost, undefined, { compact: totals.cost >= 100_000 }) : "—"}
                    </div>
                  ) : null}
                  <div className="flex items-center gap-1 px-1" style={{ width: SHAPE_W }}>
                    {row.kind === "assignment" && stored ? (
                      <>
                        <select
                          className="bg-background h-6 min-w-0 flex-1 border px-1 text-[11px] font-normal"
                          value={stored.contour}
                          disabled={!editable || saving}
                          onChange={(e) => setContour(stored.id, e.target.value as Contour)}
                          aria-label={`Contour for ${resourceName.get(stored.resource_id) ?? "resource"} on ${taskById.get(stored.task_id)?.title ?? "task"}`}
                          title={CONTOUR_HINT[stored.contour]}
                          data-testid={`usage-contour-${stored.id}`}
                        >
                          {CONTOURS.map((c) => (
                            <option key={c} value={c} title={CONTOUR_HINT[c]}>
                              {CONTOUR_LABEL[c]}
                            </option>
                          ))}
                        </select>
                        {stored.days?.length && editable ? (
                          <button
                            type="button"
                            className="text-muted-foreground hover:text-foreground shrink-0 p-0.5"
                            title="Reset to contour: clear the hours typed by hand"
                            aria-label="Reset to contour"
                            onClick={() => resetRow(stored.id)}
                            disabled={saving}
                            data-testid={`usage-reset-${stored.id}`}
                          >
                            <RotateCcw className="size-3.5" aria-hidden />
                          </button>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                </div>
                <div style={{ width: colWin.start * colW }} className="shrink-0" />
                {visibleCols.map((col) => {
                  const cell = cells.cell(row, col.key);
                  const isEditing = editing?.rowId === row.id && editing.colKey === col.key;
                  const canType = editable && row.kind === "assignment";
                  const past = col.days[col.days.length - 1]! < statusDate;
                  const second =
                    cell.actual != null
                      ? { text: `a ${fmtH(cell.actual)}`, cls: "text-primary" }
                      : showCost && cell.cost > 0
                        ? { text: formatMoney(cell.cost, undefined, { compact: true }), cls: "text-muted-foreground" }
                        : null;
                  return (
                    <div
                      key={col.key}
                      role="gridcell"
                      className={cn(
                        "flex shrink-0 flex-col items-end justify-center border-r px-1 leading-tight tabular-nums",
                        past && "bg-muted/30",
                        cell.over && "bg-destructive/10 text-destructive font-semibold",
                        cell.typed && "italic",
                        cell.pending && "bg-primary/15",
                        canType && !isEditing && "hover:bg-muted cursor-text"
                      )}
                      style={{ width: colW }}
                      data-testid={`usage-cell-${row.id}-${col.key}`}
                      data-hours={roundHours(cell.hours)}
                      data-over={cell.over ? "1" : undefined}
                      data-over-reason={cell.overReason}
                      title={`${col.title}: ${fmtH(cell.hours)} h ${overtimeRow ? "overtime" : "planned"}${cell.cost > 0 ? ` · ${formatMoney(cell.cost)}` : ""}${cell.actual != null ? ` · ${fmtH(cell.actual)} h actual` : ""}${cell.over ? ` · ${cell.overReason ?? "over-allocated"}` : ""}`}
                      onClick={() => startEdit(row, col)}
                    >
                      {isEditing ? (
                        <input
                          autoFocus
                          inputMode="decimal"
                          className="bg-background w-full border px-0.5 text-right text-xs"
                          value={draft}
                          onChange={(e) => setDraft(e.target.value)}
                          onBlur={() => commitEdit(row, col, draft)}
                          onKeyDown={(e) => onCellKey(e, row, col)}
                          onFocus={(e) => e.currentTarget.select()}
                          aria-label={`Hours for ${row.label}, ${col.title}`}
                          data-testid="usage-cell-input"
                        />
                      ) : (
                        <>
                          <span className="text-[11px]">{cell.hours > 1e-9 ? fmtH(cell.hours) : ""}</span>
                          {second ? <span className={cn("text-[10px] font-normal", second.cls)}>{second.text}</span> : null}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
          {rowWin.padBottom ? <div style={{ height: rowWin.padBottom }} aria-hidden /> : null}
          {!rows.length ? (
            <p className="text-muted-foreground p-3 text-sm" data-testid="usage-empty">
              {mode === "task"
                ? "No task has resources yet. Add people or crews to tasks to see their hours here."
                : "No work resources yet."}
            </p>
          ) : null}
        </div>
      </div>

      <Dialog
        open={moves.length > 0}
        onOpenChange={(open) => {
          if (!open) setMoves([]);
        }}
      >
        <DialogContent className="rounded-sm sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Shift successors?</DialogTitle>
            <DialogDescription>
              {moves[0] ? `“${moves[0].title}” now finishes ${moves[0].to}. ${moves[0].reason}.` : null}
            </DialogDescription>
          </DialogHeader>
          {moves[0] ? (
            <SuccessorShiftPrompt
              key={moves[0].taskId}
              taskId={moves[0].taskId}
              shifts={moves[0].successorShifts}
              defaultReason={moves[0].reason}
              onDone={() => {
                setMoves((list) => list.slice(1));
                onChanged();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}
