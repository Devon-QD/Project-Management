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
import {
  MAX_FIELD_COLUMNS,
  type FieldFilterOp,
  type GanttFieldFilter,
  type GanttSort,
} from "@/modules/schedule/view-settings";

/** Filter tests offered for a field: its comparisons, then icon and #ERROR. */
function filterOps(def: CustomFieldDef): FieldFilterOp[] {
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
function fieldIcons(def: CustomFieldDef): Icon[] {
  const out: Icon[] = [];
  for (const r of def.indicators?.rules ?? []) if (!out.includes(r.icon)) out.push(r.icon);
  const o = def.indicators?.otherwise;
  if (o && !out.includes(o)) out.push(o);
  return out.length ? out : ICON_SETS[0]!.icons;
}

/**
 * The Gantt toolbar's "Fields" button: pick custom field columns, filter
 * by a field (or by the indicator it shows), sort by a field.
 */
export function GanttFieldControls({
  defs,
  columns,
  onColumns,
  filter,
  onFilter,
  sort,
  onSort,
  canManage,
}: {
  defs: CustomFieldDef[];
  columns: string[];
  onColumns: (next: string[]) => void;
  filter: GanttFieldFilter | null;
  onFilter: (next: GanttFieldFilter | null) => void;
  sort: GanttSort | null;
  onSort: (next: GanttSort | null) => void;
  canManage: boolean;
}) {
  const [open, setOpen] = useState(false);
  const active = columns.length + (filter ? 1 : 0) + (sort ? 1 : 0);
  const filterDef = filter ? defs.find((d) => d.key === filter.key) : undefined;

  const pickFilterField = (key: string) => {
    if (!key) return onFilter(null);
    const def = defs.find((d) => d.key === key);
    if (!def) return;
    const op = filterOps(def)[0]!;
    onFilter({ key, op, value: op === "icon" ? fieldIcons(def)[0]! : "" });
  };

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant={active ? "default" : "outline"}
        className="rounded-sm"
        data-testid="gantt-fields-button"
        title="Custom field columns, filter and sort"
        onClick={() => setOpen(true)}
      >
        <Calculator className="size-3.5" aria-hidden />
        <span className="hidden sm:inline">Fields</span>
        {active ? <span className="tabular-nums">· {active}</span> : null}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent scrollable className="w-[min(34rem,100%)] max-w-none rounded-sm sm:max-w-none" data-testid="gantt-fields-dialog">
          <DialogHeader>
            <DialogTitle>Custom fields</DialogTitle>
            <DialogDescription>
              Show fields as columns, filter by them and sort by them. Saved with the view.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="grid gap-5">
            {defs.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                There are no task fields yet.{" "}
                {canManage ? (
                  <Link href="/settings/custom-fields" className="text-primary hover:underline">
                    Add one in Settings
                  </Link>
                ) : (
                  "Ask someone who manages the schedule to add one."
                )}
              </p>
            ) : (
              <>
                <fieldset className="grid gap-1.5">
                  <legend className="mb-1 text-sm font-medium">Columns</legend>
                  {defs.map((d) => {
                    const on = columns.includes(d.key);
                    return (
                      <label key={d.key} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={on}
                          disabled={!on && columns.length >= MAX_FIELD_COLUMNS}
                          data-testid={`gantt-field-column-${d.key}`}
                          onChange={(e) =>
                            onColumns(e.target.checked ? [...columns, d.key] : columns.filter((k) => k !== d.key))
                          }
                        />
                        {d.label}
                        {isFormula(d) ? <span className="text-muted-foreground text-xs">formula</span> : null}
                      </label>
                    );
                  })}
                </fieldset>

                <fieldset className="grid gap-2">
                  <legend className="mb-1 text-sm font-medium">Filter</legend>
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      size="sm"
                      className="w-auto min-w-40"
                      aria-label="Filter by field"
                      value={filter?.key ?? ""}
                      onChange={(e) => pickFilterField(e.target.value)}
                      data-testid="gantt-field-filter-field"
                    >
                      <option value="">No field filter</option>
                      {defs.map((d) => (
                        <option key={d.key} value={d.key}>
                          {d.label}
                        </option>
                      ))}
                    </Select>
                    {filter && filterDef ? (
                      <>
                        <Select
                          size="sm"
                          className="w-auto"
                          aria-label="Test"
                          value={filter.op}
                          data-testid="gantt-field-filter-op"
                          onChange={(e) => {
                            const op = e.target.value as FieldFilterOp;
                            onFilter({ ...filter, op, value: op === "icon" ? fieldIcons(filterDef)[0]! : op === "error" ? "" : filter.op === "icon" ? "" : filter.value });
                          }}
                        >
                          {filterOps(filterDef).map((op) => (
                            <option key={op} value={op}>
                              {op === "icon" || op === "error" ? EXTRA_OP_LABEL[op] : OP_LABEL[op]}
                            </option>
                          ))}
                        </Select>
                        {filter.op === "icon" ? (
                          <span className="flex items-center gap-1.5">
                            <IndicatorIcon icon={filter.value as Icon} size={14} />
                            <Select
                              size="sm"
                              className="w-auto"
                              aria-label="Icon"
                              value={filter.value}
                              data-testid="gantt-field-filter-icon"
                              onChange={(e) => onFilter({ ...filter, value: e.target.value })}
                            >
                              {fieldIcons(filterDef).map((i) => (
                                <option key={i} value={i}>
                                  {ICON_LABEL[i]}
                                </option>
                              ))}
                            </Select>
                          </span>
                        ) : filter.op === "error" || filter.op === "empty" || filter.op === "not_empty" ? null : (
                          <Input
                            className="h-7 w-36 text-[0.8rem]"
                            aria-label="Value"
                            value={filter.value}
                            placeholder={fieldTypeOf(filterDef) === "date" ? "2026-01-31 or today" : "value"}
                            data-testid="gantt-field-filter-value"
                            onChange={(e) => onFilter({ ...filter, value: e.target.value.slice(0, 100) })}
                          />
                        )}
                      </>
                    ) : null}
                  </div>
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
                      {defs.map((d) => (
                        <option key={d.key} value={d.key}>
                          {d.label}
                        </option>
                      ))}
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
                    Tasks sort within their summary task, so the outline stays. Empty values go last.
                  </p>
                </fieldset>
                {canManage ? (
                  <Link href="/settings/custom-fields" className="text-primary text-xs hover:underline">
                    Manage fields and formulas
                  </Link>
                ) : null}
              </>
            )}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  );
}
