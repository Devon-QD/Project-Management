/**
 * Custom field values for a page, worked out on the server when it loads
 * (never stored): every task of a project for the Gantt, the drawer, print
 * and reports; every listed project for the portfolio.
 *
 * Built-in fields are read lazily: CPM runs only when a formula reads
 * [Total Slack], [Free Slack] or [Critical], and cost loading only for
 * [Cost], so pages with simple fields stay cheap.
 */
import { projectKpis } from "@/lib/dashboard/kpis";
import { baselineDatesFor } from "@/modules/schedule/baselines";
import {
  computeFields,
  makeEnv,
  wireColumns,
  type Cell,
  type RowSource,
} from "@/lib/formula/engine";
import { isFormula, scopeOf, type CustomFieldDef, type FieldScope } from "@/lib/formula/fields";
import type { EvalEnv } from "@/lib/formula/functions";
import type { WireValue } from "@/lib/formula/indicators";
import { FDate, dayFromIso, type FValue } from "@/lib/formula/values";
import { rollUpTaskCosts } from "@/lib/schedule/cost-loading";
import type { CpmResult } from "@/lib/schedule/cpm";
import { deadlineDate } from "@/lib/schedule/deadline";
import { cpmDurationDays } from "@/lib/schedule/cpm";
import { projectRowDates, scheduleLeaves, tzDateIso } from "@/lib/schedule/progress";
import { projectScheduleCost } from "@/modules/budget/schedule-cost";
import { listFieldDefs, normalizeDef } from "@/modules/custom-fields/store";
import type { Project } from "@/modules/projects/store";
import { buildGanttRows, dayToIso, rollupTasks, STATUS_LABEL } from "@/modules/schedule/gantt-model";
import { latestBaselineOf } from "@/modules/schedule/baselines";
import { contractDeadlineDates } from "@/modules/schedule/deadlines";
import {
  listAssignments,
  listResources,
  memoTaskWorkCalendar,
  projectWorkCalendar,
} from "@/modules/schedule/import/store";
import { BUILTIN_PREFIX, builtinSpec, EXTRA_BUILTINS } from "@/modules/schedule/builtin-fields";
import { formatPredecessorsCell } from "@/modules/schedule/grid-entry";
import { projectCpm } from "@/modules/schedule/project-cpm";
import type { Task } from "@/modules/tasks/store";

/** Task fields as they travel to the Gantt: one value array per field, in `ids` order. */
export type TaskFieldValues = {
  ids: string[];
  values: Record<string, WireValue[]>;
};

const PRIORITY_WORD: Record<string, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  critical: "Critical",
};

const PROJECT_STATUS_WORD: Record<string, string> = {
  draft: "Draft",
  active: "Active",
  on_hold: "On hold",
  completed: "Completed",
  cancelled: "Cancelled",
};

const HEALTH_WORD: Record<string, string> = {
  green: "On track",
  amber: "At risk",
  red: "Delayed",
  na: "No data",
};

function lazy<T>(make: () => T): () => T {
  let done = false;
  let v: T;
  return () => {
    if (!done) {
      v = make();
      done = true;
    }
    return v;
  };
}

function dateCol(values: readonly (string | null | undefined)[], end: boolean) {
  return values.map((v) => {
    const d = dayFromIso(v ?? null);
    return d == null ? null : new FDate(d, end);
  });
}

/** Working days from `a` to `b` on the env's calendar; positive when b is later. */
function workDiff(env: EvalEnv, a: FDate | null, b: FDate | null): number | null {
  if (!a || !b) return null;
  return env.work.index(b.day) - env.work.index(a.day);
}

export function taskRowSource(
  projectId: string,
  tasks: readonly Task[],
  opts?: { today?: string; cpm?: readonly CpmResult[]; contractDeadlines?: Readonly<Record<string, string>> }
): RowSource {
  const today = opts?.today ?? tzDateIso();
  const env = makeEnv({ today, calendar: projectWorkCalendar(projectId) });
  const n = tasks.length;
  const indexOf = new Map(tasks.map((t, i) => [t.id, i]));
  const kids: number[][] = Array.from({ length: n }, () => []);
  tasks.forEach((t, i) => {
    const p = t.parent_id ? indexOf.get(t.parent_id) : undefined;
    if (p != null && p !== i) kids[p]!.push(i);
  });
  const deadlines = lazy(() => opts?.contractDeadlines ?? contractDeadlineDates(tasks));
  const cpm = lazy(() => {
    const list = opts?.cpm ?? projectCpm(projectId, tasks as Task[], deadlines());
    const byId = new Map(list.map((c) => [c.id, c]));
    return tasks.map((t) => byId.get(t.id) ?? null);
  });
  /** Summary tasks span and weigh their subtasks, as the Gantt draws them. */
  const rolled = lazy(() => rollupTasks(tasks as Task[]));
  const spanIso = lazy(() => {
    const r = rolled();
    return tasks.map((t) => {
      const span = r.get(t.id)?.span;
      return span
        ? { start: dayToIso(span.start), end: dayToIso(span.end) }
        : { start: t.start_date ?? null, end: t.end_date ?? null };
    });
  });
  const starts = lazy(() => dateCol(spanIso().map((x) => x.start), false));
  const finishes = lazy(() => dateCol(spanIso().map((x) => x.end), true));
  const baseStarts = lazy(() => dateCol(tasks.map((t) => t.baseline_start), false));
  const baseFinishes = lazy(() => dateCol(tasks.map((t) => t.baseline_due), true));
  /** The latest baseline's entry for each task (1.38: duration, work and cost). */
  const baseline = lazy(() => latestBaselineOf(projectId));
  const baseEntry = lazy(() => new Map((baseline()?.tasks ?? []).map((e) => [e.id, e])));
  const depth = lazy(() => {
    const out = new Array<number>(n).fill(0);
    const walk = (i: number, seen: Set<number>): number => {
      if (out[i]) return out[i]!;
      const p = tasks[i]!.parent_id ? indexOf.get(tasks[i]!.parent_id!) : undefined;
      if (p == null || seen.has(p)) return (out[i] = 1);
      seen.add(i);
      return (out[i] = walk(p, seen) + 1);
    };
    for (let i = 0; i < n; i++) walk(i, new Set());
    return out;
  });
  /** A summary's figure: its own if set, else its subtasks' added up. */
  const rolledSum = (own: (t: Task) => number | null) => {
    const memo = new Array<number | null | undefined>(n);
    const get = (i: number, guard = 0): number | null => {
      if (memo[i] !== undefined) return memo[i]!;
      if (!kids[i]!.length || guard > 100) return (memo[i] = own(tasks[i]!));
      let sum = 0;
      let any = false;
      for (const c of kids[i]!) {
        const v = get(c, guard + 1);
        if (v != null) {
          sum += v;
          any = true;
        }
      }
      return (memo[i] = any ? sum : own(tasks[i]!));
    };
    return get;
  };
  const cost = lazy(() => {
    const result = projectScheduleCost(projectId, { tasks: tasks as Task[], today });
    const rolled = rollUpTaskCosts(tasks as Task[], result.byTask);
    return tasks.map((t) => rolled[t.id] ?? result.byTask[t.id] ?? 0);
  });
  const work = lazy(() => rolledSum((t) => (typeof t.work_hours === "number" ? t.work_hours : null)));
  const baseWork = lazy(() =>
    rolledSum((t) => {
      const w = baseEntry().get(t.id)?.work;
      return typeof w === "number" ? w : null;
    })
  );
  /** Kept cost (1.38), summaries adding up their subtasks; null for an older baseline. */
  const baseCost = lazy(() => {
    const b = baseline();
    if (!b?.costs) return tasks.map(() => null);
    const own: Record<string, number> = {};
    for (const e of b.tasks) if (typeof e.cost === "number") own[e.id] = e.cost;
    const rolled = rollUpTaskCosts(tasks as Task[], own);
    const has = baseEntry();
    return tasks.map((t) => rolled[t.id] ?? (has.has(t.id) ? 0 : null));
  });
  /** Assigned resources by name (as Project's Resource Names); the assignee when none. */
  const resourceNames = lazy(() => {
    const names = new Map(listResources(projectId).map((r) => [r.id, r.name]));
    const byTask = new Map<string, string[]>();
    for (const a of listAssignments(projectId)) {
      const name = names.get(a.resource_id);
      if (!name) continue;
      const list = byTask.get(a.task_id);
      if (list) {
        if (!list.includes(name)) list.push(name);
      } else byTask.set(a.task_id, [name]);
    }
    return tasks.map((t) => byTask.get(t.id)?.join(", ") ?? t.assignee_name ?? "");
  });
  const calFor = lazy(() => memoTaskWorkCalendar(projectId));
  const getters: Record<string, () => (i: number) => FValue> = {
    name: () => (i) => tasks[i]!.title,
    start: () => {
      const col = starts();
      return (i) => col[i]!;
    },
    finish: () => {
      const col = finishes();
      return (i) => col[i]!;
    },
    duration: () => {
      const spans = spanIso();
      return (i) => {
        const { start, end } = spans[i]!;
        if (!start || !end) return null;
        return cpmDurationDays(start, end, calFor()(tasks[i]!.calendar_id));
      };
    },
    percent: () => {
      const r = rolled();
      return (i) => r.get(tasks[i]!.id)?.progress ?? tasks[i]!.progress ?? 0;
    },
    cost: () => {
      const col = cost();
      return (i) => col[i]!;
    },
    work: () => {
      const get = work();
      return (i) => get(i);
    },
    baseline_start: () => {
      const col = baseStarts();
      return (i) => col[i]!;
    },
    baseline_finish: () => {
      const col = baseFinishes();
      return (i) => col[i]!;
    },
    baseline_duration: () => {
      const e = baseEntry();
      return (i) => {
        const d = e.get(tasks[i]!.id)?.duration;
        return typeof d === "number" ? d : null;
      };
    },
    baseline_work: () => {
      const get = baseWork();
      return (i) => get(i);
    },
    baseline_cost: () => {
      const col = baseCost();
      return (i) => col[i]!;
    },
    cost_variance: () => {
      const c = cost();
      const b = baseCost();
      return (i) => (b[i] == null ? null : Math.round((c[i]! - b[i]!) * 100) / 100);
    },
    work_variance: () => {
      const w = work();
      const b = baseWork();
      return (i) => {
        const base = b(i);
        return base == null ? null : Math.round(((w(i) ?? 0) - base) * 100) / 100;
      };
    },
    deadline: () => {
      const map = deadlines();
      const col = dateCol(tasks.map((t) => deadlineDate(t, map)), true);
      return (i) => col[i]!;
    },
    total_slack: () => {
      const col = cpm();
      return (i) => col[i]?.slack ?? null;
    },
    free_slack: () => {
      const col = cpm();
      return (i) => col[i]?.freeFloat ?? null;
    },
    critical: () => {
      const col = cpm();
      return (i) => Boolean(col[i]?.critical);
    },
    milestone: () => (i) => Boolean(tasks[i]!.milestone),
    summary: () => (i) => kids[i]!.length > 0,
    actual_start: () => {
      const col = dateCol(tasks.map((t) => t.actual_start), false);
      return (i) => col[i]!;
    },
    actual_finish: () => {
      const col = dateCol(tasks.map((t) => t.actual_finish), true);
      return (i) => col[i]!;
    },
    status: () => (i) => STATUS_LABEL[tasks[i]!.status] ?? tasks[i]!.status,
    priority: () => (i) => PRIORITY_WORD[tasks[i]!.priority] ?? tasks[i]!.priority,
    resource_names: () => {
      const col = resourceNames();
      return (i) => col[i]!;
    },
    wbs: () => (i) => tasks[i]!.wbs_code ?? "",
    outline_level: () => {
      const col = depth();
      return (i) => col[i]!;
    },
    finish_variance: () => {
      const f = finishes();
      const b = baseFinishes();
      return (i) => workDiff(env, b[i]!, f[i]!);
    },
    start_variance: () => {
      const s = starts();
      const b = baseStarts();
      return (i) => workDiff(env, b[i]!, s[i]!);
    },
    today: () => {
      const d = new FDate(env.today);
      return () => d;
    },
  };
  return {
    count: n,
    builtin: (id) => getters[id]?.(),
    entered: (i, key) => tasks[i]!.custom_fields?.[key] ?? null,
    children: (i) => kids[i]!,
    env,
  };
}

/** Task-scope fields of a project, for the Gantt (and print / reports). */
export function computeTaskFieldValues(
  projectId: string,
  tasks: readonly Task[],
  opts?: {
    defs?: readonly CustomFieldDef[];
    today?: string;
    cpm?: readonly CpmResult[];
    contractDeadlines?: Readonly<Record<string, string>>;
    keys?: readonly string[];
  }
): TaskFieldValues {
  const defs = (opts?.defs ?? listFieldDefs()).filter((d) => scopeOf(d) === "task");
  if (!defs.length || !tasks.length) return { ids: tasks.map((t) => t.id), values: {} };
  const cols = computeFields(defs, "task", taskRowSource(projectId, tasks, opts), { keys: opts?.keys });
  return { ids: tasks.map((t) => t.id), values: wireColumns(cols) };
}

/**
 * Built-in fields as Gantt columns (1.37): "@total_slack", "@cost"… worked
 * out with the formula engine's built-ins, so they read as formulas do,
 * plus Predecessors, Successors and Constraint. Only the keys asked for.
 */
export function computeBuiltinFieldValues(
  projectId: string,
  tasks: readonly Task[],
  keys: readonly string[],
  opts?: { today?: string; cpm?: readonly CpmResult[]; contractDeadlines?: Readonly<Record<string, string>> }
): TaskFieldValues {
  const ids = tasks.map((t) => t.id);
  const wanted = keys.filter((k) => builtinSpec(k));
  if (!wanted.length || !tasks.length) return { ids, values: {} };
  const source = taskRowSource(projectId, tasks, opts);
  const cols = new Map<string, Cell[]>();
  const extra = new Map<string, WireValue[]>();
  const wbs = lazy(() => new Map(buildGanttRows(tasks as Task[], new Set()).map((r) => [r.task.id, r.wbs])));
  for (const key of wanted) {
    const id = key.slice(BUILTIN_PREFIX.length);
    if ((EXTRA_BUILTINS as readonly string[]).includes(id)) {
      extra.set(key, extraColumn(id, tasks, wbs));
      continue;
    }
    const get = source.builtin(id);
    if (!get) continue;
    cols.set(key, tasks.map((_, i) => get(i)));
  }
  return { ids, values: { ...wireColumns(cols), ...Object.fromEntries(extra) } };
}

function extraColumn(id: string, tasks: readonly Task[], wbs: () => Map<string, string>): WireValue[] {
  if (id === "constraint") {
    return tasks.map((t) => {
      const type = t.constraint_type;
      if (!type || type === "ASAP") return "";
      return t.constraint_date ? `${type} ${t.constraint_date.slice(0, 10)}` : type;
    });
  }
  const numbers = wbs();
  const label = (taskId: string) => numbers.get(taskId);
  if (id === "predecessors") return tasks.map((t) => formatPredecessorsCell(t.dependencies ?? [], label));
  // Successors: the tasks that list this one, with their link type and lag.
  const after = new Map<string, string[]>();
  for (const t of tasks) {
    for (const d of t.dependencies ?? []) {
      const text = formatPredecessorsCell([{ ...d, depends_on_task_id: t.id }], label);
      if (!text) continue;
      const list = after.get(d.depends_on_task_id);
      if (list) list.push(text);
      else after.set(d.depends_on_task_id, [text]);
    }
  }
  return tasks.map((t) => after.get(t.id)?.join(", ") ?? "");
}

/** One task's fields (the task drawer). */
/** Task fields and their values for the Gantt (page load and every refresh). */
export type GanttFields = TaskFieldValues & { defs: CustomFieldDef[] };

export function ganttFields(
  projectId: string,
  tasks: readonly Task[],
  opts?: { cpm?: readonly CpmResult[]; contractDeadlines?: Readonly<Record<string, string>>; today?: string }
): GanttFields {
  const defs = listFieldDefs()
    .filter((d) => scopeOf(d) === "task")
    .map(normalizeDef);
  return { ...computeTaskFieldValues(projectId, tasks, { ...opts, defs }), defs };
}

export function taskFieldValuesFor(
  task: Task,
  tasks: readonly Task[],
  defs: readonly CustomFieldDef[]
): Record<string, WireValue> {
  const all = computeTaskFieldValues(task.project_id, tasks, { defs });
  const i = all.ids.indexOf(task.id);
  const out: Record<string, WireValue> = {};
  for (const [k, col] of Object.entries(all.values)) out[k] = i >= 0 ? (col[i] ?? null) : null;
  return out;
}

export function projectRowSource(
  projects: readonly Project[],
  tasksOf: (projectId: string) => readonly Task[],
  opts?: { today?: string }
): RowSource {
  const today = opts?.today ?? tzDateIso();
  const env = makeEnv({ today, calendar: null });
  const envs = new Map<string, EvalEnv>();
  const envOf = (i: number) => {
    const id = projects[i]!.id;
    let e = envs.get(id);
    if (!e) {
      const cal = projectWorkCalendar(id);
      e = cal ? makeEnv({ today, calendar: cal }) : env;
      envs.set(id, e);
    }
    return e;
  };
  const kpis = lazy(() =>
    projects.map((p) => {
      const tasks = [...tasksOf(p.id)];
      return projectKpis(tasks, baselineDatesFor(tasks), today);
    })
  );
  const dates = lazy(() => projects.map((p) => projectRowDates(p, [...tasksOf(p.id)])));
  const baselineFinish = lazy(() =>
    projects.map((p) => {
      let best: string | null = null;
      for (const t of tasksOf(p.id)) if (t.baseline_due && (!best || t.baseline_due > best)) best = t.baseline_due;
      return best;
    })
  );
  const getters: Record<string, () => (i: number) => FValue> = {
    name: () => (i) => projects[i]!.name,
    code: () => (i) => projects[i]!.code,
    status: () => (i) => PROJECT_STATUS_WORD[projects[i]!.status] ?? projects[i]!.status,
    health: () => {
      const k = kpis();
      return (i) => HEALTH_WORD[k[i]!.health] ?? k[i]!.health;
    },
    start: () => {
      const col = dateCol(dates().map((d) => d.start_date), false);
      return (i) => col[i]!;
    },
    finish: () => {
      const col = dateCol(dates().map((d) => d.end_date), true);
      return (i) => col[i]!;
    },
    percent: () => {
      const k = kpis();
      return (i) => k[i]!.pctComplete;
    },
    cost: () => {
      const col = projects.map((p) => projectScheduleCost(p.id, { tasks: [...tasksOf(p.id)], today }).total);
      return (i) => col[i]!;
    },
    work: () => (i) =>
      scheduleLeaves([...tasksOf(projects[i]!.id)]).reduce((a, t) => a + (typeof t.work_hours === "number" ? t.work_hours : 0), 0),
    baseline_finish: () => {
      const col = dateCol(baselineFinish(), true);
      return (i) => col[i]!;
    },
    finish_variance: () => {
      const f = dateCol(dates().map((d) => d.end_date), true);
      const b = dateCol(baselineFinish(), true);
      return (i) => workDiff(envOf(i), b[i]!, f[i]!);
    },
    tasks: () => {
      const k = kpis();
      return (i) => k[i]!.taskCount;
    },
    overdue_tasks: () => {
      const k = kpis();
      return (i) => k[i]!.overdueCount;
    },
    today: () => {
      const d = new FDate(env.today);
      return () => d;
    },
  };
  return {
    count: projects.length,
    builtin: (id) => getters[id]?.(),
    entered: (i, key) => projects[i]!.custom_fields?.[key] ?? null,
    env,
    envOf,
  };
}

/** Project-scope fields for a list of projects: project id → field key → value. */
export function computeProjectFieldValues(
  projects: readonly Project[],
  tasksOf: (projectId: string) => readonly Task[],
  opts?: { defs?: readonly CustomFieldDef[]; today?: string }
): Record<string, Record<string, WireValue>> {
  const defs = (opts?.defs ?? listFieldDefs()).filter((d) => scopeOf(d) === "project");
  const out: Record<string, Record<string, WireValue>> = {};
  if (!defs.length || !projects.length) return out;
  const cols = wireColumns(computeFields(defs, "project", projectRowSource(projects, tasksOf, opts)));
  projects.forEach((p, i) => {
    const row: Record<string, WireValue> = {};
    for (const [k, col] of Object.entries(cols)) row[k] = col[i] ?? null;
    out[p.id] = row;
  });
  return out;
}

/** Only fields with a formula or indicator need working out on a list page. */
export function hasComputedFields(defs: readonly CustomFieldDef[], scope: FieldScope) {
  return defs.some((d) => scopeOf(d) === scope && (isFormula(d) || d.indicators));
}

export type { Cell };
