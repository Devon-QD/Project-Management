"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  FIELD_TYPE_LABEL,
  isFormula,
  rollupOf,
  ROLLUP_LABEL,
  scopeOf,
  type CustomFieldDef,
  type FieldScope,
  type FieldType,
} from "@/lib/formula/fields";
import { describeRule, ICON_LABEL } from "@/lib/formula/indicators";
import { deleteFieldDefAction } from "@/modules/custom-fields/actions";
import { FieldEditor } from "@/modules/custom-fields/field-editor";
import { IndicatorIcon } from "@/modules/custom-fields/indicator-icon";

const SCOPE_TITLE: Record<FieldScope, string> = { task: "Task fields", project: "Project fields" };
const SCOPE_HELP: Record<FieldScope, string> = {
  task: "Shown as Gantt table columns, in the task drawer, in schedule print and reports.",
  project: "Shown on the project page, as portfolio list columns and in reports.",
};

export function FieldsAdmin({
  initialDefs,
  canManage,
  today,
}: {
  initialDefs: CustomFieldDef[];
  canManage: boolean;
  today: string;
}) {
  const [defs, setDefs] = useState(initialDefs);
  const [editing, setEditing] = useState<{ def: CustomFieldDef | null; scope: FieldScope } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const remove = (def: CustomFieldDef) => {
    if (!window.confirm(`Delete the field “${def.label}”? Values typed into it are kept but no longer shown.`)) return;
    setError(null);
    setMessage(null);
    start(async () => {
      const res = await deleteFieldDefAction(def.id);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setDefs((d) => d.filter((x) => x.id !== def.id));
      setMessage(`Deleted “${def.label}”.`);
    });
  };

  return (
    <div className="grid gap-8" data-testid="custom-fields-admin">
      {message ? (
        <p className="text-sm" role="status">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="text-destructive text-sm" role="alert">
          {error}
        </p>
      ) : null}
      {(["task", "project"] as const).map((scope) => {
        const list = defs.filter((d) => scopeOf(d) === scope);
        return (
          <section key={scope} className="grid gap-3" aria-labelledby={`cf-${scope}`} data-testid={`fields-${scope}`}>
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 id={`cf-${scope}`} className="font-heading text-base font-semibold">
                  {SCOPE_TITLE[scope]}
                </h2>
                <p className="text-muted-foreground text-xs">{SCOPE_HELP[scope]}</p>
              </div>
              {canManage ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setEditing({ def: null, scope })}
                  data-testid={`add-${scope}-field`}
                >
                  Add {scope} field
                </Button>
              ) : null}
            </div>
            {list.length === 0 ? (
              <p className="text-muted-foreground text-sm">No {scope} fields yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[40rem] text-left text-sm">
                  <thead>
                    <tr className="text-muted-foreground border-b text-xs">
                      <th className="py-2 pr-3 font-medium">Name</th>
                      <th className="py-2 pr-3 font-medium">Type</th>
                      <th className="py-2 pr-3 font-medium">Formula</th>
                      <th className="py-2 pr-3 font-medium">Indicators</th>
                      {scope === "task" ? <th className="py-2 pr-3 font-medium">Summary tasks</th> : null}
                      <th className="py-2 font-medium">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((d) => (
                      <tr key={d.id} className="border-b align-top" data-testid="field-row" data-field-key={d.key}>
                        <td className="py-2 pr-3 font-medium">{d.label}</td>
                        <td className="py-2 pr-3 whitespace-nowrap">
                          {isFormula(d) ? `Formula (${FIELD_TYPE_LABEL[d.field_type as FieldType] ?? d.field_type})` : (FIELD_TYPE_LABEL[d.field_type as FieldType] ?? d.field_type)}
                        </td>
                        <td className="max-w-[24rem] py-2 pr-3">
                          {d.formula ? <code className="block truncate font-mono text-xs" title={d.formula}>{d.formula}</code> : d.options?.length ? <span className="text-muted-foreground text-xs">{d.options.join(", ")}</span> : null}
                        </td>
                        <td className="py-2 pr-3">
                          {d.indicators ? (
                            <span className="flex flex-wrap items-center gap-1">
                              {d.indicators.rules.map((r, i) => (
                                <span key={i} title={`${describeRule(r)} → ${ICON_LABEL[r.icon]}`}>
                                  <IndicatorIcon icon={r.icon} size={14} />
                                </span>
                              ))}
                              {d.indicators.otherwise ? (
                                <span title={`Otherwise → ${ICON_LABEL[d.indicators.otherwise]}`}>
                                  <IndicatorIcon icon={d.indicators.otherwise} size={14} />
                                </span>
                              ) : null}
                            </span>
                          ) : (
                            <span className="text-muted-foreground text-xs">—</span>
                          )}
                        </td>
                        {scope === "task" ? (
                          <td className="text-muted-foreground py-2 pr-3 text-xs whitespace-nowrap">
                            {rollupOf(d) === "none" ? (isFormula(d) ? "Own result" : "—") : ROLLUP_LABEL[rollupOf(d)]}
                          </td>
                        ) : null}
                        <td className="py-2 text-right whitespace-nowrap">
                          {canManage ? (
                            <>
                              <Button type="button" size="sm" variant="ghost" onClick={() => setEditing({ def: d, scope })}>
                                Edit
                              </Button>
                              <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => remove(d)}>
                                Delete
                              </Button>
                            </>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      })}

      <Dialog open={editing !== null} onOpenChange={(open) => (open ? null : setEditing(null))}>
        <DialogContent scrollable className="w-[min(48rem,100%)] max-w-none rounded-md sm:max-w-none" data-testid="field-dialog">
          <DialogHeader>
            <DialogTitle>{editing?.def ? `Edit “${editing.def.label}”` : `New ${editing?.scope ?? "task"} field`}</DialogTitle>
            <DialogDescription>
              A typed field people fill in, or a formula worked out from other fields each time the page loads.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            {editing ? (
              <FieldEditor
                key={editing.def?.id ?? `new-${editing.scope}`}
                defs={defs}
                editing={editing.def}
                defaultScope={editing.scope}
                today={today}
                onCancel={() => setEditing(null)}
                onSaved={(def, renamedIn) => {
                  setDefs((list) => {
                    const at = list.findIndex((x) => x.id === def.id);
                    const next = at === -1 ? [...list, def] : list.map((x) => (x.id === def.id ? def : x));
                    if (!renamedIn.length || !editing.def) return next;
                    const before = `[${editing.def.label}]`;
                    // The server rewrote these formulas; mirror the name change so the list matches.
                    return next.map((x) =>
                      renamedIn.includes(x.label) && x.formula ? { ...x, formula: x.formula.split(before).join(`[${def.label}]`) } : x
                    );
                  });
                  setMessage(
                    `Saved “${def.label}”.` + (renamedIn.length ? ` Renamed it in ${renamedIn.map((l) => `“${l}”`).join(", ")}.` : "")
                  );
                  setError(null);
                  setEditing(null);
                }}
              />
            ) : null}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </div>
  );
}
