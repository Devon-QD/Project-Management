"use client";

import { useEffect, useState } from "react";

import { Input } from "@/components/ui/input";
import { fieldTypeOf, isFormula, type CustomFieldDef } from "@/lib/formula/fields";
import type { WireValue } from "@/lib/formula/indicators";
import { taskCustomFieldsAction } from "@/modules/custom-fields/actions";
import { fieldCellView, storedText } from "@/modules/custom-fields/display";
import { FieldCell, IndicatorIcon } from "@/modules/custom-fields/indicator-icon";

type Loaded = { defs: CustomFieldDef[]; values: Record<string, WireValue>; today: string };

function inputType(def: CustomFieldDef): string {
  const t = fieldTypeOf(def);
  if (t === "number" || t === "cost") return "number";
  if (t === "date") return "date";
  return "text";
}

/**
 * The drawer's "Fields" block: typed-in fields as inputs, formula fields
 * worked out on the server (read-only, with their indicator or #ERROR).
 * Values with no field definition (from an import) stay editable as text.
 */
export function TaskFieldsSection({
  taskId,
  version,
  stored,
  canEdit,
  pending,
  onSave,
}: {
  taskId: string;
  /** Reload computed values whenever the task changes. */
  version: number;
  stored: Record<string, string> | undefined;
  canEdit: boolean;
  pending: boolean;
  onSave: (next: Record<string, string>) => void;
}) {
  const [data, setData] = useState<Loaded | null>(null);
  useEffect(() => {
    let live = true;
    taskCustomFieldsAction(taskId)
      .then((res) => {
        if (live && res) setData(res);
      })
      .catch(() => {
        /* the block stays as it was */
      });
    return () => {
      live = false;
    };
  }, [taskId, version]);

  const values = stored ?? {};
  const defs = data?.defs ?? [];
  const known = new Set(defs.map((d) => d.key));
  const loose = Object.entries(values).filter(([k]) => !known.has(k));
  if (!defs.length && !loose.length) return null;

  const save = (key: string, value: string) => {
    if ((values[key] ?? "") === value) return;
    const next = { ...values };
    if (value === "") delete next[key];
    else next[key] = value;
    onSave(next);
  };

  return (
    <div className="space-y-1" data-testid="task-custom-fields">
      <h4 className="text-muted-foreground text-xs font-semibold uppercase">Fields</h4>
      <dl className="grid grid-cols-[minmax(6rem,auto)_1fr] items-center gap-x-3 gap-y-1 text-xs">
        {defs.map((d) => {
          const formula = isFormula(d);
          const raw = values[d.key] ?? "";
          const view = fieldCellView(d, data?.values[d.key], data?.today ?? "");
          return (
            <div key={d.key} className="contents" data-field-key={d.key}>
              <dt className="text-muted-foreground" title={formula ? `${d.label} = ${d.formula}` : undefined}>
                {d.label}
              </dt>
              <dd className="flex min-h-7 min-w-0 items-center gap-1.5">
                {formula ? (
                  <FieldCell view={view} testId={`task-field-${d.key}`} />
                ) : (
                  <>
                    {view.icon ? <IndicatorIcon icon={view.icon} size={14} /> : null}
                    {fieldTypeOf(d) === "flag" ? (
                      <input
                        type="checkbox"
                        aria-label={d.label}
                        checked={raw === "1" || /^(yes|true)$/i.test(raw)}
                        disabled={!canEdit || pending}
                        onChange={(e) => save(d.key, storedText(d, e.target.checked))}
                      />
                    ) : fieldTypeOf(d) === "list" ? (
                      <select
                        aria-label={d.label}
                        className="border-input bg-background h-7 min-w-0 flex-1 rounded-md border px-2 text-xs"
                        value={raw}
                        disabled={!canEdit || pending}
                        onChange={(e) => save(d.key, e.target.value)}
                      >
                        <option value="">—</option>
                        {raw && !(d.options ?? []).includes(raw) ? <option value={raw}>{raw}</option> : null}
                        {(d.options ?? []).map((o) => (
                          <option key={o} value={o}>
                            {o}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <Input
                        key={`${d.key}:${raw}`}
                        type={inputType(d)}
                        step={fieldTypeOf(d) === "cost" ? "0.01" : "any"}
                        defaultValue={raw}
                        aria-label={d.label}
                        className="h-7 min-w-0 flex-1 rounded-md"
                        disabled={!canEdit || pending}
                        onBlur={(e) => save(d.key, storedText(d, e.target.value))}
                      />
                    )}
                  </>
                )}
              </dd>
            </div>
          );
        })}
        {loose.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd>
              <Input
                key={`${k}:${v}`}
                defaultValue={v}
                aria-label={`Custom field ${k}`}
                className="h-7 rounded-md"
                disabled={!canEdit || pending}
                onBlur={(e) => save(k, e.target.value)}
              />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
