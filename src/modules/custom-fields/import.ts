/**
 * Custom task fields from an imported schedule (MS Project XML, 1.22).
 * Before tasks are written, each field in the file is matched to a pm-tu
 * task field by key or name, or added as a new one (audited like any other
 * change to custom_field_defs). Task values move to the matched field's key.
 * Fields that keep a formula drop the file's values: formulas are worked
 * out on each page load, never stored.
 */
import { randomUUID } from "node:crypto";

import { checkFormula } from "@/lib/formula/check";
import { findBuiltin, isFormula, normName, scopeOf, type CustomFieldDef, type FieldType } from "@/lib/formula/fields";
import { insertFieldDef, listFieldDefs, normalizeDef } from "@/modules/custom-fields/store";
import type { CanonicalSchedule } from "@/modules/schedule/import/types";

export type AdoptedFields = {
  parsed: CanonicalSchedule;
  /** Labels of fields added to Settings → Custom fields. */
  created: string[];
};

export function adoptImportedFields(parsed: CanonicalSchedule): AdoptedFields {
  const incoming = parsed.customFieldDefs ?? [];
  if (!incoming.length) return { parsed, created: [] };
  const all = listFieldDefs().map(normalizeDef);
  const tasks = all.filter((d) => scopeOf(d) === "task");
  const takenLabels = new Set(all.filter((d) => scopeOf(d) === "task").map((d) => normName(d.label)));
  const takenKeys = new Set(tasks.map((d) => d.key));
  const keyMap = new Map<string, string>();
  const computed = new Set<string>();
  const created: string[] = [];
  const fresh: CustomFieldDef[] = [];

  for (const c of incoming) {
    const match =
      tasks.find((d) => d.key === c.key) ?? tasks.find((d) => normName(d.label) === normName(c.label));
    if (match) {
      keyMap.set(c.key, match.key);
      if (isFormula(match)) computed.add(match.key);
      continue;
    }
    let label = c.label;
    if (findBuiltin("task", label)) label = `${label} (file)`;
    while (takenLabels.has(normName(label))) label = `${label} 2`;
    let key = c.key;
    while (takenKeys.has(key)) key = `${key}_2`;
    takenLabels.add(normName(label));
    takenKeys.add(key);
    const def: CustomFieldDef = normalizeDef({
      id: randomUUID(),
      key,
      label: label.slice(0, 60),
      field_type: c.fieldType,
      scope: "task",
      formula: c.formula,
      indicators: null,
      options: null,
      rollup: c.rollup === "none" ? null : c.rollup,
      decimals: c.fieldType === "cost" ? 2 : null,
    });
    fresh.push(def);
    keyMap.set(c.key, key);
  }

  // Check the new formulas against every field (old and new) before keeping them.
  const everyDef = [...all, ...fresh];
  for (const def of fresh) {
    if (def.formula) {
      const check = checkFormula({
        formula: def.formula,
        type: def.field_type as FieldType,
        scope: "task",
        defs: everyDef,
        self: { key: def.key, label: def.label },
      });
      if (!check.ok) def.formula = null;
      else computed.add(def.key);
    }
    insertFieldDef(def);
    created.push(def.label);
  }

  const nextTasks = parsed.tasks.map((t) => {
    if (!Object.keys(t.customFields).length) return t;
    const values: Record<string, string> = {};
    for (const [k, v] of Object.entries(t.customFields)) {
      const key = keyMap.get(k) ?? k;
      if (computed.has(key)) continue;
      values[key] = v;
    }
    return { ...t, customFields: values };
  });
  return { parsed: { ...parsed, tasks: nextTasks }, created };
}

/** The import report's line for fields added to Settings. */
export function fieldsAddedNote(created: readonly string[]): string[] {
  if (!created.length) return [];
  return [
    `Added ${created.length === 1 ? "a task field" : `${created.length} task fields`} to Settings → Custom fields: ${created
      .map((l) => `“${l}”`)
      .join(", ")}.`,
  ];
}
