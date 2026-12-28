"use client";

import { ChevronLeft, ChevronRight, Copy, Download, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, useTransition } from "react";
import { toast } from "sonner";

import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PresenceAvatars, usePresence } from "@/components/live/presence";
import { useLiveRefresh } from "@/components/live/use-live-refresh";
import { TaskPicker } from "@/modules/tasks/task-picker";
import {
  addTimesheetEntriesAction,
  deleteTimesheetEntryAction,
  setTimesheetStatusAction,
  updateTimesheetEntryAction,
  type TimesheetInput,
  type TimesheetRow,
} from "@/modules/field/timesheet-actions";
import {
  EQUIPMENT_TYPES,
  LABOUR_TRADES,
  entryCost,
  timesheetTotals,
  type TimesheetKind,
} from "@/modules/field/timesheet-math";
import { StatusChip } from "@/components/status-chip";

type TaskOpt = { id: string; title: string; wbs: string | null };

const money = (n: number) =>
  `TTD ${n.toLocaleString("en-TT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dayLabel = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", timeZone: "UTC" });
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const STATUS_CLASS: Record<string, string> = {
  draft: "text-muted-foreground",
  submitted: "text-sky-700 dark:text-sky-400",
  approved: "text-emerald-700 dark:text-emerald-400",
  rejected: "text-destructive",
};

const field = "border-input bg-background h-8 rounded-md border px-2 text-sm";

function blank(date: string, kind: TimesheetKind = "labour"): TimesheetInput {
  return { work_date: date, kind, name: "", trade: "", task_id: null, hours: 8, overtime_hours: 0, rate: null, notes: "" };
}

export function TimesheetsClient(props: {
  projectId: string;
  from: string;
  to: string;
  today: string;
  rows: TimesheetRow[];
  tasks: TaskOpt[];
  canCreate: boolean;
  canApprove: boolean;
  costCodes: { id: string; label: string }[];
  lastCostCode: string;
}) {
  const { projectId, from, to, tasks, canCreate, canApprove } = props;
  const router = useRouter();
  const [rows, setRows] = useState(props.rows);
  const [draft, setDraft] = useState<TimesheetInput>(() =>
    blank(props.today >= from && props.today <= to ? props.today : from)
  );
  const [editing, setEditing] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<TimesheetInput | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [costCode, setCostCode] = useState(props.lastCostCode);
  const [pending, start] = useTransition();
  const nameRef = useRef<HTMLInputElement>(null);

  // New props after router.refresh() (live update from another user). Merge,
  // don't replace: a refresh rendered just before our own save would
  // otherwise wipe the row we just added or roll back an edit.
  const localRef = useRef(new Map<string, TimesheetRow>());
  const [seen, setSeen] = useState(props.rows);
  if (seen !== props.rows) {
    setSeen(props.rows);
    const local = localRef.current;
    const merged = props.rows.map((r) => {
      const mine = local.get(r.id);
      if (!mine) return r;
      if (mine.updated_at <= r.updated_at) {
        local.delete(r.id); // server caught up
        return r;
      }
      return mine;
    });
    const serverIds = new Set(props.rows.map((r) => r.id));
    for (const [id, mine] of local) {
      if (!serverIds.has(id) && Date.now() - Date.parse(mine.updated_at) < 60_000) merged.push(mine);
    }
    setRows(merged);
  }
  const remember = (list: TimesheetRow[]) => {
    for (const r of list) localRef.current.set(r.id, r);
  };
  // Hold live refresh while a row is being edited so typing is never lost.
  useLiveRefresh({ projectId, topics: ["field"], skipRefresh: () => editing !== null });
  const viewers = usePresence("timesheet_week", `${projectId}:${from}`, editing !== null);

  const taskName = useMemo(() => new Map(tasks.map((t) => [t.id, `${t.wbs ? `${t.wbs} ` : ""}${t.title}`])), [tasks]);
  /** For the type-to-search task picker (1.47.0): no drop-down of every task. */
  const pickerTasks = useMemo(() => tasks.map((t) => ({ id: t.id, title: t.title, wbs_code: t.wbs })), [tasks]);
  const totals = useMemo(() => timesheetTotals(rows), [rows]);
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(from, i)), [from]);
  const byDay = useMemo(() => {
    const m = new Map<string, TimesheetRow[]>();
    for (const r of rows) m.set(r.work_date, [...(m.get(r.work_date) ?? []), r]);
    return m;
  }, [rows]);
  const names = useMemo(() => [...new Set(rows.map((r) => r.name))].sort(), [rows]);

  function go(week: string) {
    router.push(`/projects/${projectId}/field/timesheets?week=${week}`);
  }

  function add(inputs: TimesheetInput[]) {
    start(async () => {
      const res = await addTimesheetEntriesAction(projectId, inputs);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      remember(res.rows);
      setRows((cur) => [...cur, ...res.rows]);
      toast.success(inputs.length === 1 ? "Entry added" : `${inputs.length} entries added`);
      setDraft((d) => ({ ...blank(d.work_date, d.kind), trade: d.trade, rate: d.rate, task_id: d.task_id }));
      nameRef.current?.focus();
    });
  }

  function copyPreviousDay(day: string) {
    const prev = addDays(day, -1);
    const source = byDay.get(prev) ?? [];
    if (!source.length) {
      toast.message(`Nothing logged on ${dayLabel(prev)} to copy.`);
      return;
    }
    add(
      source.map((r) => ({
        work_date: day,
        kind: r.kind,
        name: r.name,
        trade: r.trade,
        task_id: r.task_id,
        hours: r.hours,
        overtime_hours: 0,
        rate: r.rate,
        notes: "",
      }))
    );
  }

  function status(ids: string[], action: "submit" | "approve" | "reject" | "reopen") {
    if (!ids.length) return;
    start(async () => {
      const res = await setTimesheetStatusAction(projectId, ids, action, costCode || null);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      remember(res.rows);
      const byId = new Map(res.rows.map((r) => [r.id, r]));
      setRows((cur) => cur.map((r) => byId.get(r.id) ?? r));
      setSelected(new Set());
      toast.success(`${res.rows.length} entr${res.rows.length === 1 ? "y" : "ies"} ${action === "reopen" ? "reopened" : `${action}${action.endsWith("e") ? "d" : "ted"}`}`);
    });
  }

  function saveEdit(id: string) {
    if (!editDraft) return;
    const row = rows.find((r) => r.id === id);
    start(async () => {
      const res = await updateTimesheetEntryAction(id, editDraft, row?.updated_at);
      if (!res.ok) {
        toast.error("message" in res && res.message ? res.message : res.error);
        return;
      }
      remember([res.row]);
      setRows((cur) => cur.map((r) => (r.id === id ? res.row : r)));
      setEditing(null);
      setEditDraft(null);
    });
  }

  function remove(id: string) {
    localRef.current.delete(id);
    const before = rows;
    setRows((cur) => cur.filter((r) => r.id !== id));
    start(async () => {
      const res = await deleteTimesheetEntryAction(id);
      if (!res.ok) {
        setRows(before);
        toast.error(res.error);
      }
    });
  }

  const submittable = rows.filter((r) => r.canEdit && (r.status === "draft" || r.status === "rejected")).map((r) => r.id);
  const approvable = rows.filter((r) => r.status === "submitted").map((r) => r.id);
  const lists = (
    <>
      <datalist id="ts-trades">
        {(draft.kind === "equipment" ? EQUIPMENT_TYPES : LABOUR_TRADES).map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
      <datalist id="ts-names">
        {names.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
    </>
  );

  return (
    <div className="space-y-4" data-testid="timesheets">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => go(addDays(from, -7))} aria-label="Previous week">
          <ChevronLeft />
        </Button>
        <span className="text-sm font-medium" data-testid="timesheet-week">
          {dayLabel(from)} – {dayLabel(to)}
        </span>
        <Button variant="outline" size="sm" onClick={() => go(addDays(from, 7))} aria-label="Next week">
          <ChevronRight />
        </Button>
        <Button variant="ghost" size="sm" onClick={() => go(props.today)}>
          This week
        </Button>
        <PresenceAvatars viewers={viewers} />
        <div className="ml-auto flex flex-wrap gap-2">
          {submittable.length ? (
            <Button size="sm" variant="outline" disabled={pending} onClick={() => status(submittable, "submit")}>
              Submit week ({submittable.length})
            </Button>
          ) : null}
          {canApprove && approvable.length ? (
            <Button size="sm" disabled={pending} onClick={() => status(approvable, "approve")}>
              Approve submitted ({approvable.length})
            </Button>
          ) : null}
          <a
            className={buttonVariants({ size: "sm", variant: "outline" })}
            href={`/api/projects/${projectId}/timesheets/csv?week=${from}`}
            download
          >
            <Download /> CSV
          </a>
        </div>
      </div>

      {canApprove && props.costCodes.length ? (
        <label className="flex flex-wrap items-center gap-2 text-sm">
          When I approve, add the cost to
          <select className={field} value={costCode} onChange={(e) => setCostCode(e.target.value)}>
            <option value="">nothing (keep it out of the budget)</option>
            {props.costCodes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4" data-testid="timesheet-totals">
        <div className="rounded-lg border p-2">
          <dt className="text-muted-foreground text-xs">Labour hours</dt>
          <dd className="font-semibold tabular-nums">{totals.labourHours}{totals.overtimeHours ? <span className="text-muted-foreground text-xs font-normal"> + {totals.overtimeHours} OT</span> : null}</dd>
        </div>
        <div className="rounded-lg border p-2">
          <dt className="text-muted-foreground text-xs">Plant hours</dt>
          <dd className="font-semibold tabular-nums">{totals.equipmentHours}</dd>
        </div>
        <div className="rounded-lg border p-2">
          <dt className="text-muted-foreground text-xs">Cost</dt>
          <dd className="font-semibold tabular-nums">{money(totals.cost)}</dd>
          {totals.unpriced ? <dd className="text-muted-foreground text-xs">{totals.unpriced} without a rate</dd> : null}
        </div>
        <div className="rounded-lg border p-2">
          <dt className="text-muted-foreground text-xs">Most people on site</dt>
          <dd className="font-semibold tabular-nums">{Math.max(0, ...Object.values(totals.headcountByDay))}</dd>
        </div>
      </dl>

      {canCreate ? (
        <form
          className="bg-muted/40 grid grid-cols-2 gap-2 rounded-lg border p-2 sm:grid-cols-3 lg:grid-cols-5 2xl:grid-cols-[8rem_7rem_minmax(8rem,1fr)_9rem_minmax(10rem,1fr)_5rem_5rem_6rem_auto]"
          data-testid="timesheet-add"
          onSubmit={(e) => {
            e.preventDefault();
            add([draft]);
          }}
        >
          {lists}
          <select aria-label="Day" className={field} value={draft.work_date} onChange={(e) => setDraft({ ...draft, work_date: e.target.value })}>
            {days.map((d) => (
              <option key={d} value={d}>{dayLabel(d)}</option>
            ))}
          </select>
          <select aria-label="Type" className={field} value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as TimesheetKind, trade: "" })}>
            <option value="labour">Labour</option>
            <option value="equipment">Plant</option>
          </select>
          <Input ref={nameRef} aria-label="Name" list="ts-names" required placeholder={draft.kind === "labour" ? "Worker or crew" : "Plant item / reg."} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className="h-8" />
          <Input aria-label={draft.kind === "labour" ? "Trade" : "Plant type"} list="ts-trades" placeholder={draft.kind === "labour" ? "Trade" : "Plant type"} value={draft.trade ?? ""} onChange={(e) => setDraft({ ...draft, trade: e.target.value })} className="h-8" />
          <TaskPicker label="Task" tasks={pickerTasks} value={draft.task_id ?? ""} onChange={(id) => setDraft({ ...draft, task_id: id || null })} noneLabel="No task" className="w-full min-w-0" />
          <Input aria-label="Hours" type="number" min={0} max={24} step={0.25} value={draft.hours} onChange={(e) => setDraft({ ...draft, hours: Number(e.target.value) })} className="h-8" />
          <Input aria-label="Overtime hours" type="number" min={0} max={24} step={0.25} placeholder="OT" value={draft.overtime_hours || ""} onChange={(e) => setDraft({ ...draft, overtime_hours: Number(e.target.value) || 0 })} className="h-8" />
          <Input aria-label="Rate TTD per hour" type="number" min={0} step={0.01} placeholder="Rate/h" value={draft.rate ?? ""} onChange={(e) => setDraft({ ...draft, rate: e.target.value === "" ? null : Number(e.target.value) })} className="h-8" />
          <Button type="submit" size="sm" disabled={pending}>
            <Plus /> Add
          </Button>
        </form>
      ) : null}

      <div className="space-y-3">
        {days.map((day) => {
          const list = byDay.get(day) ?? [];
          return (
            <section key={day} className="rounded-lg border" data-timesheet-day={day}>
              <header className="flex items-center gap-2 border-b px-3 py-1.5 text-sm">
                <span className="font-medium">{dayLabel(day)}</span>
                <span className="text-muted-foreground text-xs">
                  {list.length ? `${totals.headcountByDay[day] ?? 0} on site · ${list.reduce((n, r) => n + r.hours + r.overtime_hours, 0)} h` : "nothing logged"}
                </span>
                {canCreate ? (
                  <Button size="sm" variant="ghost" className="ml-auto h-7" disabled={pending} onClick={() => copyPreviousDay(day)}>
                    <Copy /> Copy previous day
                  </Button>
                ) : null}
              </header>
              {list.length ? (
                <table className="w-full text-sm">
                  <tbody>
                    {list.map((r) =>
                      editing === r.id && editDraft ? (
                        <tr key={r.id} className="border-t">
                          <td colSpan={8} className="p-2">
                            <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); saveEdit(r.id); }}>
                              {lists}
                              <Input aria-label="Name" list="ts-names" value={editDraft.name} onChange={(e) => setEditDraft({ ...editDraft, name: e.target.value })} className="h-8 w-44" />
                              <Input aria-label="Trade" list="ts-trades" value={editDraft.trade ?? ""} onChange={(e) => setEditDraft({ ...editDraft, trade: e.target.value })} className="h-8 w-36" />
                              <TaskPicker label="Task" tasks={pickerTasks} value={editDraft.task_id ?? ""} onChange={(id) => setEditDraft({ ...editDraft, task_id: id || null })} noneLabel="No task" className="w-56" />
                              <Input aria-label="Hours" type="number" step={0.25} value={editDraft.hours} onChange={(e) => setEditDraft({ ...editDraft, hours: Number(e.target.value) })} className="h-8 w-20" />
                              <Input aria-label="Overtime hours" type="number" step={0.25} value={editDraft.overtime_hours} onChange={(e) => setEditDraft({ ...editDraft, overtime_hours: Number(e.target.value) || 0 })} className="h-8 w-20" />
                              <Input aria-label="Rate" type="number" step={0.01} value={editDraft.rate ?? ""} onChange={(e) => setEditDraft({ ...editDraft, rate: e.target.value === "" ? null : Number(e.target.value) })} className="h-8 w-24" />
                              <Button size="sm" type="submit" disabled={pending}>Save</Button>
                              <Button size="sm" type="button" variant="ghost" onClick={() => { setEditing(null); setEditDraft(null); }}>Cancel</Button>
                            </form>
                          </td>
                        </tr>
                      ) : (
                        <tr key={r.id} className="hover:bg-muted/40 border-t">
                          <td className="w-8 px-2">
                            {(canApprove && r.status === "submitted") || (r.canEdit && r.status !== "submitted") ? (
                              <input type="checkbox" aria-label={`Select ${r.name}`} checked={selected.has(r.id)} onChange={(e) => {
                                const next = new Set(selected);
                                if (e.target.checked) next.add(r.id); else next.delete(r.id);
                                setSelected(next);
                              }} />
                            ) : null}
                          </td>
                          <td className="py-1.5 pr-2">
                            <button type="button" className="text-left disabled:cursor-default" disabled={!r.canEdit} onClick={() => { setEditing(r.id); setEditDraft({ ...r }); }}>
                              <span className="font-medium">{r.name}</span>
                              <span className="text-muted-foreground text-xs"> · {r.kind === "equipment" ? "Plant" : "Labour"}{r.trade ? ` · ${r.trade}` : ""}</span>
                            </button>
                          </td>
                          <td className="text-muted-foreground hidden max-w-56 truncate pr-2 text-xs sm:table-cell">{r.task_id ? taskName.get(r.task_id) ?? "—" : "—"}</td>
                          <td className="pr-2 text-right tabular-nums">{r.hours}{r.overtime_hours ? <span className="text-muted-foreground text-xs"> +{r.overtime_hours}</span> : null} h</td>
                          <td className="hidden pr-2 text-right tabular-nums sm:table-cell">{(() => { const c = entryCost(r); return c == null ? <span className="text-muted-foreground text-xs">no rate</span> : money(c); })()}</td>
                          <td className={`pr-2 text-xs capitalize ${STATUS_CLASS[r.status]}`}><StatusChip status={r.status} /></td>
                          <td className="w-8 pr-2">
                            {r.canEdit ? (
                              <Button size="sm" variant="ghost" className="h-7 w-7 p-0" aria-label={`Delete ${r.name}`} disabled={pending} onClick={() => remove(r.id)}>
                                <Trash2 className="size-3.5" />
                              </Button>
                            ) : null}
                          </td>
                        </tr>
                      )
                    )}
                  </tbody>
                </table>
              ) : null}
            </section>
          );
        })}
      </div>

      {selected.size ? (
        <div className="bg-background/95 sticky bottom-2 flex flex-wrap items-center gap-2 rounded-lg border p-2 shadow-sm backdrop-blur" data-testid="timesheet-bulk">
          <span className="text-sm">{selected.size} selected</span>
          <Button size="sm" variant="outline" disabled={pending} onClick={() => status([...selected], "submit")}>Submit</Button>
          {canApprove ? (
            <>
              <Button size="sm" disabled={pending} onClick={() => status([...selected], "approve")}>Approve</Button>
              <Button size="sm" variant="outline" disabled={pending} onClick={() => status([...selected], "reject")}>Reject</Button>
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => status([...selected], "reopen")}>Reopen</Button>
            </>
          ) : null}
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
        </div>
      ) : null}

      {totals.byTrade.length ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <section className="rounded-lg border p-3 text-sm">
            <h3 className="mb-2 font-medium">By trade / plant</h3>
            <ul className="space-y-1">
              {totals.byTrade.map((t) => (
                <li key={t.trade} className="flex justify-between gap-2"><span>{t.trade}</span><span className="tabular-nums">{t.hours} h · {money(t.cost)}</span></li>
              ))}
            </ul>
          </section>
          <section className="rounded-lg border p-3 text-sm">
            <h3 className="mb-2 font-medium">By task</h3>
            <ul className="space-y-1">
              {totals.byTask.map((t) => (
                <li key={t.task_id ?? "none"} className="flex justify-between gap-2"><span className="truncate">{t.task_id ? taskName.get(t.task_id) ?? "Deleted task" : "No task"}</span><span className="tabular-nums whitespace-nowrap">{t.hours} h · {money(t.cost)}</span></li>
              ))}
            </ul>
          </section>
        </div>
      ) : null}
    </div>
  );
}
