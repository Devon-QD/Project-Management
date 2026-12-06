"use server";

/**
 * Custom field definitions (org-wide, schedule.manage to change) and the
 * values pages ask for after they load. Every definition change is one
 * audit entry; a formula is checked again here before it is saved, and a
 * loop between formula fields is refused.
 */
import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";

import { logAudit } from "@/lib/audit/log";
import { checkFormula } from "@/lib/formula/check";
import {
  builtinFields,
  fieldTypeOf,
  findBuiltin,
  isFormula,
  keyFromLabel,
  normName,
  rollupsFor,
  scopeOf,
  type CustomFieldDef,
  type FieldScope,
} from "@/lib/formula/fields";
import type { WireValue } from "@/lib/formula/indicators";
import { fieldRefs, parseFormula, renameFieldRefs } from "@/lib/formula/parser";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { hasPermission, requirePermission } from "@/lib/permissions/check";
import { canViewProject } from "@/lib/permissions/project-acl";
import { tzDateIso } from "@/lib/schedule/progress";
import { requireSession } from "@/modules/auth/actions";
import {
  computeBuiltinFieldValues,
  computeProjectFieldValues,
  computeTaskFieldValues,
  taskFieldValuesFor,
  type TaskFieldValues,
} from "@/modules/custom-fields/compute";
import { builtinSpec } from "@/modules/schedule/builtin-fields";
import { contractDeadlineDates } from "@/modules/schedule/deadlines";
import { projectCpm } from "@/modules/schedule/project-cpm";
import { fieldDefInputSchema, type FieldDefInput } from "@/modules/custom-fields/schemas";
import {
  getFieldDef,
  insertFieldDef,
  listFieldDefs,
  normalizeDef,
  removeFieldDef,
  replaceFieldDef,
} from "@/modules/custom-fields/store";
import { getProject, listProjects } from "@/modules/projects/store";
import { getTask, listTasks } from "@/modules/tasks/store";

const RELOAD = new Set(["custom_field_defs"]);

async function freshDefs() {
  await reloadSqlCollections(RELOAD, { force: true });
  return listFieldDefs();
}

export async function listFieldDefsAction(): Promise<{ defs: CustomFieldDef[]; canManage: boolean }> {
  const session = await requireSession();
  await requirePermission(session, "schedule.view");
  return { defs: (await freshDefs()).map(normalizeDef), canManage: hasPermission(session, "schedule.manage") };
}

type SaveResult =
  | { ok: true; def: CustomFieldDef; renamedIn: string[] }
  | { ok: false; error: string };

function uniqueKey(base: string, scope: FieldScope, defs: readonly CustomFieldDef[]) {
  const taken = new Set(defs.filter((d) => scopeOf(d) === scope).map((d) => d.key));
  if (!taken.has(base)) return base;
  for (let i = 2; i < 1000; i++) if (!taken.has(`${base}_${i}`)) return `${base}_${i}`;
  return `${base}_${randomUUID().slice(0, 6)}`;
}

/** Problems with a definition, in plain words; null when it can be saved. */
function definitionProblem(def: CustomFieldDef, others: readonly CustomFieldDef[]): string | null {
  const scope = scopeOf(def);
  const type = fieldTypeOf(def);
  if (findBuiltin(scope, def.label)) {
    return `"${def.label}" is already a built-in field (${builtinFields(scope).length} built-in fields, such as Start and Total Slack). Choose another name.`;
  }
  const clash = others.find((d) => scopeOf(d) === scope && (normName(d.label) === normName(def.label) || normName(d.key) === normName(def.label)));
  if (clash) return `There is already a ${scope} field called "${clash.label}".`;
  if (type === "list" && isFormula(def)) return "A list field is typed in, so it cannot have a formula. Use a Text formula instead.";
  if (type === "list" && !(def.options && def.options.length)) return "Add at least one choice to the list.";
  if (def.rollup && def.rollup !== "none") {
    if (scope !== "task") return "Only task fields roll up to summary tasks.";
    if (!rollupsFor(type).includes(def.rollup)) return `A ${type} field cannot roll up by ${def.rollup}.`;
  }
  if (isFormula(def)) {
    const check = checkFormula({
      formula: def.formula!,
      type,
      scope,
      defs: others,
      self: { key: def.key, label: def.label },
    });
    if (!check.ok) return check.error;
  }
  return null;
}

export async function saveFieldDefAction(raw: FieldDefInput): Promise<SaveResult> {
  const session = await requireSession();
  await requirePermission(session, "schedule.manage");
  const parsed = fieldDefInputSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the field." };
  const input = parsed.data;
  const defs = await freshDefs();
  const before = input.id ? getFieldDef(input.id) : null;
  if (input.id && !before) return { ok: false, error: "That field was deleted. Reload the page." };
  if (before && scopeOf(before) !== input.scope) {
    return { ok: false, error: "A field cannot move between projects and tasks. Make a new field instead." };
  }
  const others = defs.filter((d) => d.id !== input.id);
  const def = normalizeDef({
    id: before?.id ?? randomUUID(),
    key: before?.key ?? uniqueKey(keyFromLabel(input.label), input.scope, defs),
    label: input.label,
    field_type: input.field_type,
    scope: input.scope,
    formula: input.formula?.trim() ? input.formula.trim() : null,
    indicators: input.indicators && (input.indicators.rules.length || input.indicators.otherwise) ? input.indicators : null,
    options: input.field_type === "list" ? (input.options ?? []).filter((o, i, all) => all.indexOf(o) === i) : null,
    rollup: input.rollup ?? null,
    decimals: input.field_type === "number" || input.field_type === "cost" ? (input.decimals ?? null) : null,
  });
  const problem = definitionProblem(def, others);
  if (problem) return { ok: false, error: problem };

  // A new name: formulas that use the old one follow it.
  const renamedIn: string[] = [];
  const renames: { before: CustomFieldDef; after: CustomFieldDef }[] = [];
  if (before && before.label !== def.label) {
    for (const other of others) {
      if (scopeOf(other) !== scopeOf(def) || !isFormula(other)) continue;
      let refs: string[] = [];
      try {
        refs = fieldRefs(parseFormula(other.formula!));
      } catch {
        refs = [];
      }
      if (!refs.some((r) => normName(r) === normName(before.label))) continue;
      const next = { ...other, formula: renameFieldRefs(other.formula!, before.label, def.label) };
      renames.push({ before: other, after: next });
      renamedIn.push(other.label);
    }
  }

  const saved = before ? replaceFieldDef(def) : insertFieldDef(def);
  if (!saved) return { ok: false, error: "That field was deleted. Reload the page." };
  for (const r of renames) replaceFieldDef(r.after);

  const changed = before
    ? (Object.keys(def) as (keyof CustomFieldDef)[]).filter(
        (k) => JSON.stringify(normalizeDef(before)[k] ?? null) !== JSON.stringify(def[k] ?? null)
      )
    : Object.keys(def);
  await logAudit({
    session,
    org_id: session.org_id,
    action: before ? "custom_field_updated" : "custom_field_created",
    entity_type: "custom_field_def",
    entity_id: def.id,
    entity_label: def.label,
    before_data: before ? normalizeDef(before) : null,
    after_data: renamedIn.length ? { ...def, formulas_renamed_in: renamedIn } : def,
    changed_fields: changed,
  });
  for (const r of renames) {
    await logAudit({
      session,
      org_id: session.org_id,
      action: "custom_field_updated",
      entity_type: "custom_field_def",
      entity_id: r.after.id,
      entity_label: r.after.label,
      before_data: { formula: r.before.formula },
      after_data: { formula: r.after.formula, reason: `"${before!.label}" renamed to "${def.label}"` },
      changed_fields: ["formula"],
    });
  }
  await flushPersistence(null);
  revalidatePath("/settings/custom-fields");
  revalidatePath("/projects");
  return { ok: true, def, renamedIn };
}

export async function deleteFieldDefAction(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await requireSession();
  await requirePermission(session, "schedule.manage");
  const defs = await freshDefs();
  const def = defs.find((d) => d.id === id);
  if (!def) return { ok: true };
  const users = defs.filter((d) => {
    if (d.id === id || scopeOf(d) !== scopeOf(def) || !isFormula(d)) return false;
    try {
      return fieldRefs(parseFormula(d.formula!)).some(
        (r) => normName(r) === normName(def.label) || normName(r) === normName(def.key)
      );
    } catch {
      return false;
    }
  });
  if (users.length) {
    return {
      ok: false,
      error: `${users.map((u) => `"${u.label}"`).join(", ")} use${users.length === 1 ? "s" : ""} this field in a formula. Change ${users.length === 1 ? "that formula" : "those formulas"} first.`,
    };
  }
  removeFieldDef(id);
  await logAudit({
    session,
    org_id: session.org_id,
    action: "custom_field_deleted",
    entity_type: "custom_field_def",
    entity_id: def.id,
    entity_label: def.label,
    before_data: normalizeDef(def),
    after_data: null,
    changed_fields: [],
  });
  await flushPersistence(null);
  revalidatePath("/settings/custom-fields");
  revalidatePath("/projects");
  return { ok: true };
}

export type PreviewRow = { id: string; title: string; value: WireValue };

export type PreviewResult =
  | { ok: true; source: string; rows: PreviewRow[] }
  | { ok: false; error: string };

/** Five rows spread through a list, so a preview shows variety (not five subtasks of one summary). */
function spread<T>(list: readonly T[], k: number): T[] {
  if (list.length <= k) return [...list];
  return Array.from({ length: k }, (_, i) => list[Math.floor((i * (list.length - 1)) / (k - 1))]!);
}

/**
 * What a formula gives on 5 real tasks (or projects) before it is saved.
 * Task fields use `projectId` when given, else the busiest active project
 * the person can see.
 */
export async function previewFormulaAction(input: FieldDefInput & { key?: string; projectId?: string | null }): Promise<PreviewResult> {
  const session = await requireSession();
  await requirePermission(session, "schedule.view");
  const parsed = fieldDefInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the field." };
  const f = parsed.data;
  const defs = await freshDefs();
  const before = f.id ? getFieldDef(f.id) : null;
  const key = before?.key ?? input.key ?? keyFromLabel(f.label || "preview");
  const draft = normalizeDef({
    id: before?.id ?? "preview",
    key,
    label: f.label || "This field",
    field_type: f.field_type,
    scope: f.scope,
    formula: f.formula ?? null,
    indicators: f.indicators ?? null,
    options: f.options ?? null,
    rollup: f.rollup ?? null,
    decimals: f.decimals ?? null,
  });
  if (isFormula(draft)) {
    const check = checkFormula({
      formula: draft.formula!,
      type: fieldTypeOf(draft),
      scope: f.scope,
      defs: defs.filter((d) => d.id !== draft.id),
      self: { key: draft.key, label: draft.label },
    });
    if (!check.ok) return { ok: false, error: check.error };
  }
  const withDraft = [...defs.filter((d) => d.id !== draft.id && d.key !== draft.key), draft];
  const today = tzDateIso();
  const visible = listProjects().filter((p) => canViewProject(session, p.id));
  if (f.scope === "project") {
    const ranked = [...visible].sort((a, b) => Number(b.status === "active") - Number(a.status === "active"));
    const picked = spread(ranked, 5);
    const values = computeProjectFieldValues(picked, (id) => listTasks(id), { defs: withDraft, today });
    return {
      ok: true,
      source: "projects",
      rows: picked.map((p) => ({ id: p.id, title: `${p.code} · ${p.name}`, value: values[p.id]?.[key] ?? null })),
    };
  }
  let project = input.projectId && canViewProject(session, input.projectId) ? getProject(input.projectId) : null;
  if (!project) {
    project =
      visible
        .filter((p) => p.status === "active")
        .map((p) => ({ p, n: listTasks(p.id).length }))
        .sort((a, b) => b.n - a.n)[0]?.p ?? visible[0] ?? null;
  }
  if (!project) return { ok: false, error: "There are no projects to preview on yet." };
  const tasks = listTasks(project.id);
  if (!tasks.length) return { ok: false, error: `${project.name} has no tasks to preview on.` };
  const parents = new Set(tasks.map((t) => t.parent_id).filter(Boolean));
  const leaves = tasks.filter((t) => !parents.has(t.id) && t.start_date);
  const picked = spread(leaves.length >= 5 ? leaves : tasks, 5);
  const all = computeTaskFieldValues(project.id, tasks, { defs: withDraft, today, keys: [key] });
  const col = all.values[key] ?? [];
  const at = new Map(all.ids.map((id, i) => [id, i]));
  return {
    ok: true,
    source: project.name,
    rows: picked.map((t) => ({ id: t.id, title: t.title, value: col[at.get(t.id) ?? -1] ?? null })),
  };
}

/** The Gantt asks again after tasks change, so formula columns follow edits. */
export async function taskFieldValuesAction(projectId: string): Promise<TaskFieldValues & { defs: CustomFieldDef[] }> {
  const session = await requireSession();
  await requirePermission(session, "schedule.view", { projectId });
  await reloadSqlCollections(new Set(["custom_field_defs", "tasks", "task_dependencies"]), { force: true });
  const defs = listFieldDefs().filter((d) => scopeOf(d) === "task").map(normalizeDef);
  return { ...computeTaskFieldValues(projectId, listTasks(projectId), { defs }), defs };
}

/**
 * Built-in fields the Gantt shows, filters or groups by (1.37): Total Float,
 * Cost, Resource Names… Asked for after a load and after tasks change.
 */
export async function ganttBuiltinFieldsAction(projectId: string, keys: string[]): Promise<TaskFieldValues> {
  const session = await requireSession();
  await requirePermission(session, "schedule.view", { projectId });
  const wanted = [...new Set((Array.isArray(keys) ? keys : []).filter((k) => typeof k === "string" && builtinSpec(k)))].slice(0, 40);
  if (!wanted.length) return { ids: [], values: {} };
  await reloadSqlCollections(
    new Set(["tasks", "task_dependencies", "schedule_assignments", "schedule_resources", "schedule_resource_rates"]),
    { force: true }
  );
  const tasks = listTasks(projectId);
  const needsCpm = wanted.some((k) => k === "@total_slack" || k === "@free_slack" || k === "@critical");
  const contractDeadlines = contractDeadlineDates(tasks);
  const cpm = needsCpm ? projectCpm(projectId, tasks, contractDeadlines) : undefined;
  return computeBuiltinFieldValues(projectId, tasks, wanted, { cpm, contractDeadlines });
}

/** The task drawer: this task's fields with their values worked out. */
export async function taskCustomFieldsAction(
  taskId: string
): Promise<{ defs: CustomFieldDef[]; values: Record<string, WireValue>; today: string } | null> {
  const session = await requireSession();
  const task = getTask(taskId);
  if (!task) return null;
  await requirePermission(session, "tasks.view", { projectId: task.project_id });
  const defs = (await freshDefs()).filter((d) => scopeOf(d) === "task").map(normalizeDef);
  if (!defs.length) return { defs, values: {}, today: tzDateIso() };
  return { defs, values: taskFieldValuesFor(task, listTasks(task.project_id), defs), today: tzDateIso() };
}
