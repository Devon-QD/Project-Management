"use client";

import Link from "next/link";
import { useState } from "react";
import { Calculator } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { fieldTypeOf, isFormula, type CustomFieldDef } from "@/lib/formula/fields";
import { ICON_LABEL, ICON_SETS, OP_LABEL, opsFor, type IndicatorIcon as Icon } from "@/lib/formula/indicators";
import { IndicatorIcon } from "@/modules/custom-fields/indicator-icon";
import { builtinSpec } from "@/modules/schedule/builtin-fields";
import {
  MAX_FIELD_COLUMNS,
  MAX_FILTER_RULES,
  type FieldFilterOp,
  type GanttFieldFilter,
  type GanttFilterSpec,
  type GanttGroup,
  type GanttSort,
} from "@/modules/schedule/view-settings";

/** Filter tests offered for a field: its comparisons, then icon and #ERROR. */
export function filterOps(def: CustomFieldDef): FieldFilterOp[] {
  const ops: FieldFilterOp[] = [...opsFor(fieldTypeOf(def))];
  if (def.indicators) ops.unshift("icon");
  if (isFormula(def)) ops.push("error");
  return ops;
}

const EXTRA_OP_LABEL: Record<"icon" | "error", string> = {
  icon: "shows the icon",
  error: "shows #ERROR",
};

export function fieldFilterLabel(def: CustomFieldDef, f: GanttFieldFilter): string {
  if (f.op === "icon") return `${def.label}: ${ICON_LABEL[f.value as Icon] ?? f.value}`;
  if (f.op === "error") return `${def.label}: #ERROR`;
  if (f.op === "empty" || f.op === "not_empty") return `${def.label} ${OP_LABEL[f.op]}`;
  return `${def.label} ${OP_LABEL[f.op]} ${f.value}`;
}

/** Icons this field's rules can show, for the "shows the icon" filter. */
export function fieldIcons(def: CustomFieldDef): Icon[] {
  const out: Icon[] = [];
  for (const r of def.indicators?.rules ?? []) if (!out.includes(r.icon)) out.push(r.icon);
  const o = def.indicators?.otherwise;
  if (o && !out.includes(o)) out.push(o);
  return out.length ? out : ICON_SETS[0]!.icons;
}

/** The toolbar chip's words for the conditions in force. */
export function filterSpecLabel(spec: GanttFilterSpec, defOf: (key: string) => CustomFieldDef | undefined): string {
  const first = spec.rules[0];
  const def = first ? defOf(first.key) : undefined;
  const words =
    spec.rules.length === 1 && first && def
      ? fieldFilterLabel(def, first)
      : `${spec.rules.length} conditions (${spec.match === "any" ? "any" : "all"})`;
  return spec.highlight ? `Highlight: ${words}` : words;
}

/** Test ids: the first condition keeps the names it had before 1.37. */
const nth = (base: string, i: number) => (i === 0 ? base : `${base}-${i + 1}`);

function FieldOptions({ builtins, defs }: { builtins: CustomFieldDef[]; defs: CustomFieldDef[] }) {
  return (
    <>
      {builtins.length ? (
        <optgroup label="Task fields">
          {builtins.map((d) => (
            <option key={d.key} value={d.key}>
              {d.label}
            </option>
          ))}
        </optgroup>
      ) : null}
      {defs.length ? (
        <optgroup label="Custom fields">
          {defs.map((d) => (
            <option key={d.key} value={d.key}>
              {d.label}
            </option>
          ))}
        </optgroup>
      ) : null}
    </>
  );
}

/**
 * The Gantt toolbar's "Fields" button: field columns (built-in fields such
 * as Total Float and Cost, 1.37, and custom fields), conditions joined by
 * And or Or that hide or highlight tasks, Group by with totals, and sort.
 */
export function GanttFieldControls({
  defs,
  builtins,
  columns,
  onColumns,
  filter,
  onFilter,
  sort,
  onSort,
  group,
  onGroup,
  canManage,
}: {
  /** Custom task fields. */
  defs: CustomFieldDef[];
  /** Built-in task fields (1.37); empty where they aren't offered. */
  builtins: CustomFieldDef[];
  columns: string[];
  onColumns: (next: string[]) => void;
  filter: GanttFilterSpec;
  onFilter: (next: GanttFilterSpec) => void;
  sort: GanttSort | null;
  onSort: (next: GanttSort | null) => void;
  group: GanttGroup | null;
  onGroup: (next: GanttGroup | null) => void;
  canManage: boolean;
}) {
  const [open, setOpen] = useState(false);
  const all = [...builtins, ...defs];
  const defOf = (key: string) => all.find((d) => d.key === key);
  const builtinColumns = builtins.filter((d) => builtinSpec(d.key)?.column);
  const active = columns.length + filter.rules.length + (sort ? 1 : 0) + (group ? 1 : 0);
  const full = columns.length >= MAX_FIELD_COLUMNS;

  const newRule = (key: string): GanttFieldFilter | null => {
    const def = defOf(key);
    if (!def) return null;
    const op = filterOps(def)[0]!;
    return { key, op, value: op === "icon" ? fieldIcons(def)[0]! : "" };
  };
  const setRule = (i: number, next: GanttFieldFilter | null) => {
    const rules = [...filter.rules];
    if (next) rules[i] = next;
    else rules.splice(i, 1);
    onFilter({ ...filter, rules });
  };
  const pickRuleField = (i: number, key: string) => setRule(i, key ? newRule(key) : null);
  // With no conditions, one empty row offers the first.
  const shownRules: (GanttFieldFilter | null)[] = filter.rules.length ? filter.rules : [null];

  const columnBox = (d: CustomFieldDef, note?: string) => {
    const on = columns.includes(d.key);
    return (
      <label key={d.key} className="flex items-center gap-2 text-sm" title={builtinSpec(d.key)?.help}>
        <input
          type="checkbox"
          checked={on}
          disabled={!on && full}
          data-testid={`gantt-field-column-${d.key}`}
          onChange={(e) => onColumns(e.target.checked ? [...columns, d.key] : columns.filter((k) => k !== d.key))}
        />
        {d.label}
        {note ? <span className="text-muted-foreground text-xs">{note}</span> : null}
      </label>
    );
  };

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant={active ? "default" : "outline"}
        className="rounded-sm"
        data-testid="gantt-fields-button"
        title="Columns, filter, group and sort"
        onClick={() => setOpen(true)}
      >
        <Calculator className="size-3.5" aria-hidden />
        <span className="hidden sm:inline">Fields</span>
        {active ? <span className="tabular-nums">· {active}</span> : null}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent scrollable className="w-[min(40rem,100%)] max-w-none rounded-sm sm:max-w-none" data-testid="gantt-fields-dialog">
          <DialogHeader>
            <DialogTitle>Columns, filter, group and sort</DialogTitle>
            <DialogDescription>
              Add task fields as columns, show only the tasks that meet your conditions (or highlight them), and
              group tasks with totals. Saved with the view.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="grid gap-5">
            <fieldset className="grid gap-1.5">
              <legend className="mb-1 text-sm font-medium">Columns</legend>
              {builtinColumns.length ? (
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3" data-testid="gantt-builtin-columns">
                  {builtinColumns.map((d) => columnBox(d))}
                </div>
              ) : null}
              {defs.length ? (
                <div className="mt-2 grid gap-1.5">
                  <span className="text-muted-foreground text-xs">Custom fields</span>
                  {defs.map((d) => columnBox(d, isFormula(d) ? "formula" : undefined))}
                </div>
              ) : (
                <p className="text-muted-foreground text-xs">
                  No custom fields yet.{" "}
                  {canManage ? (
                    <Link href="/settings/custom-fields" className="text-primary hover:underline">
                      Add one in Settings
                    </Link>
                  ) : (
                    "Ask someone who manages the schedule to add one."
                  )}
                </p>
              )}
              {full ? (
                <p className="text-muted-foreground text-xs">Up to {MAX_FIELD_COLUMNS} field columns. Turn one off to add another.</p>
              ) : null}
            </fieldset>

            <fieldset className="grid gap-2">
              <legend className="mb-1 text-sm font-medium">Filter</legend>
              {filter.rules.length > 1 ? (
                <Select
                  size="sm"
                  className="w-auto justify-self-start"
                  aria-label="Conditions to meet"
                  value={filter.match}
                  data-testid="gantt-filter-match"
                  onChange={(e) => onFilter({ ...filter, match: e.target.value === "any" ? "any" : "all" })}
                >
                  <option value="all">Every condition (And)</option>
                  <option value="any">Any condition (Or)</option>
                </Select>
              ) : null}
              {shownRules.map((rule, i) => {
                const def = rule ? defOf(rule.key) : undefined;
                return (
                  <div key={i} className="flex flex-wrap items-center gap-2" data-testid="gantt-filter-rule">
                    {i > 0 ? (
                      <span className="text-muted-foreground w-7 text-xs">{filter.match === "any" ? "or" : "and"}</span>
                    ) : filter.rules.length > 1 ? (
                      <span className="w-7" />
                    ) : null}
                    <Select
                      size="sm"
                      className="w-auto min-w-40"
                      aria-label={i === 0 ? "Filter by field" : `Condition ${i + 1} field`}
                      value={rule?.key ?? ""}
                      onChange={(e) => pickRuleField(i, e.target.value)}
                      data-testid={nth("gantt-field-filter-field", i)}
                    >
                      <option value="">{rule ? "Remove this condition" : "No field filter"}</option>
                      <FieldOptions builtins={builtins} defs={defs} />
                    </Select>
                    {rule && def ? (
                      <>
                        <Select
                          size="sm"
                          className="w-auto"
                          aria-label="Test"
                          value={rule.op}
                          data-testid={nth("gantt-field-filter-op", i)}
                          onChange={(e) => {
                            const op = e.target.value as FieldFilterOp;
                            setRule(i, {
                              ...rule,
                              op,
                              value: op === "icon" ? fieldIcons(def)[0]! : op === "error" ? "" : rule.op === "icon" ? "" : rule.value,
                            });
                          }}
                        >
                          {filterOps(def).map((op) => (
                            <option key={op} value={op}>
                              {op === "icon" || op === "error" ? EXTRA_OP_LABEL[op] : OP_LABEL[op]}
                            </option>
                          ))}
                        </Select>
                        {rule.op === "icon" ? (
                          <span className="flex items-center gap-1.5">
                            <IndicatorIcon icon={rule.value as Icon} size={14} />
                            <Select
                              size="sm"
                              className="w-auto"
                              aria-label="Icon"
                              value={rule.value}
                              data-testid={nth("gantt-field-filter-icon", i)}
                              onChange={(e) => setRule(i, { ...rule, value: e.target.value })}
                            >
                              {fieldIcons(def).map((ic) => (
                                <option key={ic} value={ic}>
                                  {ICON_LABEL[ic]}
                                </option>
                              ))}
                            </Select>
                          </span>
                        ) : rule.op === "error" || rule.op === "empty" || rule.op === "not_empty" ? null : (
                          <Input
                            className="h-7 w-36 text-[0.8rem]"
                            aria-label="Value"
                            value={rule.value}
                            placeholder={fieldTypeOf(def) === "date" ? "2026-01-31 or today" : "value"}
                            data-testid={nth("gantt-field-filter-value", i)}
                            onChange={(e) => setRule(i, { ...rule, value: e.target.value.slice(0, 100) })}
                          />
                        )}
                      </>
                    ) : null}
                  </div>
                );
              })}
              <div className="flex flex-wrap items-center gap-4">
                {filter.rules.length && filter.rules.length < MAX_FILTER_RULES ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="rounded-sm"
                    data-testid="gantt-filter-add"
                    onClick={() => {
                      const r = newRule(filter.rules[filter.rules.length - 1]!.key);
                      if (r) onFilter({ ...filter, rules: [...filter.rules, r] });
                    }}
                  >
                    Add condition
                  </Button>
                ) : null}
                {filter.rules.length ? (
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={filter.highlight}
                      data-testid="gantt-filter-highlight"
                      onChange={(e) => onFilter({ ...filter, highlight: e.target.checked })}
                    />
                    Highlight the matches instead of hiding the rest
                  </label>
                ) : null}
              </div>
            </fieldset>

            <fieldset className="grid gap-2">
              <legend className="mb-1 text-sm font-medium">Group by</legend>
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  size="sm"
                  className="w-auto min-w-40"
                  aria-label="Group by field"
                  value={group?.key ?? ""}
                  data-testid="gantt-group-field"
                  onChange={(e) => onGroup(e.target.value ? { key: e.target.value, dir: group?.dir ?? "asc" } : null)}
                >
                  <option value="">No groups (outline)</option>
                  <FieldOptions builtins={builtins} defs={defs} />
                </Select>
                {group ? (
                  <Select
                    size="sm"
                    className="w-auto"
                    aria-label="Group order"
                    value={group.dir}
                    data-testid="gantt-group-dir"
                    onChange={(e) => onGroup({ ...group, dir: e.target.value === "desc" ? "desc" : "asc" })}
                  >
                    <option value="asc">Lowest first</option>
                    <option value="desc">Highest first</option>
                  </Select>
                ) : null}
              </div>
              <p className="text-muted-foreground text-xs">
                Each group shows its tasks&apos; dates, % complete and totals: work and cost added up, the least
                float, the latest finish. Summary tasks are left out while grouped, and the Edit table is off.
              </p>
            </fieldset>

            <fieldset className="grid gap-2">
              <legend className="mb-1 text-sm font-medium">Sort</legend>
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  size="sm"
                  className="w-auto min-w-40"
                  aria-label="Sort by field"
                  value={sort?.key ?? ""}
                  data-testid="gantt-field-sort"
                  onChange={(e) => onSort(e.target.value ? { key: e.target.value, dir: sort?.dir ?? "asc" } : null)}
                >
                  <option value="">Outline order</option>
                  <FieldOptions builtins={builtins} defs={defs} />
                </Select>
                {sort ? (
                  <Select
                    size="sm"
                    className="w-auto"
                    aria-label="Direction"
                    value={sort.dir}
                    data-testid="gantt-field-sort-dir"
                    onChange={(e) => onSort({ ...sort, dir: e.target.value as GanttSort["dir"] })}
                  >
                    <option value="asc">Lowest first</option>
                    <option value="desc">Highest first</option>
                  </Select>
                ) : null}
              </div>
              <p className="text-muted-foreground text-xs">
                Tasks sort within their summary task (or their group), so the outline stays. Empty values go last.
              </p>
            </fieldset>
            {canManage ? (
              <Link href="/settings/custom-fields" className="text-primary text-xs hover:underline">
                Manage fields and formulas
              </Link>
            ) : null}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  );
}
