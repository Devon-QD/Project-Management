/**
 * Custom field definitions (`custom_field_defs`), for the whole
 * organisation. Typed-in values live on each project and task
 * (`projects.custom_fields`, `tasks.custom_fields`), keyed by the
 * definition's `key`; formula fields have no stored values (they are worked
 * out when a page loads).
 *
 * Before 1.22 the two project fields here were code-defined reference rows.
 * They are ordinary rows now, so definitions people add persist, and every
 * change is in the audit log.
 */
import { persistentArray, touch } from "@/lib/persistence/state";
import {
  fieldTypeOf,
  isFormula,
  scopeOf,
  type CustomFieldDef,
  type FieldScope,
} from "@/lib/formula/fields";

export type { CustomFieldDef } from "@/lib/formula/fields";

/** The two project fields every organisation started with. */
export const DEFAULT_FIELD_DEFS: CustomFieldDef[] = [
  {
    id: "00000000-0000-4000-8000-000000000411",
    key: "contract_no",
    label: "Contract no.",
    field_type: "text",
  },
  {
    id: "00000000-0000-4000-8000-000000000412",
    key: "ward",
    label: "Ward / region",
    field_type: "text",
  },
];

function defs(): CustomFieldDef[] {
  return persistentArray<CustomFieldDef>("custom_field_defs", () =>
    DEFAULT_FIELD_DEFS.map((d) => ({ ...d }))
  );
}

export function listFieldDefs(): CustomFieldDef[] {
  return defs();
}

export function fieldDefsFor(scope: FieldScope): CustomFieldDef[] {
  return defs().filter((d) => scopeOf(d) === scope);
}

/** Project fields people type in (the new-project wizard, the overview). */
export function enteredProjectFieldDefs(): CustomFieldDef[] {
  return fieldDefsFor("project").filter((d) => !isFormula(d));
}

export function getFieldDef(id: string): CustomFieldDef | null {
  return defs().find((d) => d.id === id) ?? null;
}

export function findFieldDefByKey(scope: FieldScope, key: string): CustomFieldDef | null {
  return defs().find((d) => scopeOf(d) === scope && d.key === key) ?? null;
}

export function insertFieldDef(def: CustomFieldDef): CustomFieldDef {
  const row = { ...def };
  defs().push(row);
  touch("custom_field_defs");
  return row;
}

export function replaceFieldDef(def: CustomFieldDef): CustomFieldDef | null {
  const list = defs();
  const i = list.findIndex((d) => d.id === def.id);
  if (i < 0) return null;
  list[i] = { ...def };
  touch("custom_field_defs");
  return list[i]!;
}

export function removeFieldDef(id: string): CustomFieldDef | null {
  const list = defs();
  const i = list.findIndex((d) => d.id === id);
  if (i < 0) return null;
  const [gone] = list.splice(i, 1);
  touch("custom_field_defs");
  return gone ?? null;
}

/** Stored row shape: every column present, so the audit diff is exact. */
export function normalizeDef(d: CustomFieldDef): CustomFieldDef {
  return {
    id: d.id,
    key: d.key,
    label: d.label,
    field_type: fieldTypeOf(d),
    scope: scopeOf(d),
    formula: isFormula(d) ? d.formula!.trim() : null,
    indicators: d.indicators ?? null,
    options: d.options?.length ? d.options : null,
    rollup: d.rollup && d.rollup !== "none" ? d.rollup : null,
    decimals: d.decimals ?? null,
  };
}
