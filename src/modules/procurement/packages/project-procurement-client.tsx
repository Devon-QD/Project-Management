"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { ProgressFill, healthTone } from "@/components/progress-fill";
import {
  PROCUREMENT_PHASES,
  STEP_STATUS_LABEL,
  type StepStatus,
} from "@/modules/procurement/packages/phases";
import {
  createProjectPackageAction,
  updatePackageStepAction,
} from "@/modules/procurement/packages/actions";
import { cn } from "@/lib/utils";

type PhaseSummary = {
  id: string;
  done: number;
  total: number;
  pct: number;
  status: StepStatus;
};

type PackageRow = {
  id: string;
  title: string;
  method: string;
  status: string;
  task_id: string | null;
  cost_code_id: string | null;
  steps: {
    key: string;
    phase_id: string;
    status: StepStatus;
    planned_working_days: number;
    planned_start: string | null;
    planned_end: string | null;
    notes: string;
  }[];
  phases: PhaseSummary[];
};

type Meta = {
  tasks: { id: string; title: string }[];
  costCodes: { id: string; code: string; name: string }[];
};

type Props = {
  projectId: string;
  initialPackages: PackageRow[];
  meta: Meta;
  canCreate: boolean;
  canEdit: boolean;
};

export function ProjectProcurementClient({
  projectId,
  initialPackages,
  meta,
  canCreate,
  canEdit,
}: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [selectedId, setSelectedId] = useState(initialPackages[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);

  const packages = initialPackages;
  const selected =
    packages.find((p) => p.id === selectedId) ?? packages[0] ?? null;

  function refresh() {
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-6">
      {canCreate ? (
        <form
          className="panel-float panel-dense grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
          action={(fd) => {
            startTransition(async () => {
              setError(null);
              const res = await createProjectPackageAction(projectId, fd);
              if (!res.ok) {
                setError(res.error);
                return;
              }
              setSelectedId(res.id);
              refresh();
            });
          }}
        >
          <label className="flex flex-col gap-1 text-xs sm:col-span-2">
            <span className="text-muted-foreground font-medium">
              New package
            </span>
            <input
              name="title"
              required
              placeholder="e.g. Electrical materials package"
              className="border-input bg-background h-8 rounded-none border px-2 text-sm"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-muted-foreground font-medium">Method</span>
            <select
              name="method"
              defaultValue="RFQ"
              className="border-input bg-background h-8 rounded-none border px-2 text-sm"
            >
              <option value="ITT">ITT</option>
              <option value="RFP">RFP</option>
              <option value="RFQ">RFQ</option>
              <option value="direct">Direct</option>
              <option value="other">Other</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-muted-foreground font-medium">
              Task (optional)
            </span>
            <select
              name="task_id"
              defaultValue=""
              className="border-input bg-background h-8 rounded-none border px-2 text-sm"
            >
              <option value="">—</option>
              {meta.tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-muted-foreground font-medium">
              Cost code (optional)
            </span>
            <select
              name="cost_code_id"
              defaultValue=""
              className="border-input bg-background h-8 rounded-none border px-2 text-sm"
            >
              <option value="">—</option>
              {meta.costCodes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} · {c.name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-end sm:col-span-2 lg:col-span-1">
            <Button type="submit" disabled={pending} className="w-full">
              Create package
            </Button>
          </div>
          {error ? (
            <p className="text-destructive text-xs sm:col-span-full">{error}</p>
          ) : null}
        </form>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
        <aside className="panel-float panel-dense space-y-1">
          <p className="text-muted-foreground mb-2 text-[11px] font-semibold tracking-wide uppercase">
            Packages
          </p>
          {packages.length === 0 ? (
            <p className="text-muted-foreground text-sm">No packages yet.</p>
          ) : (
            packages.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelectedId(p.id)}
                className={cn(
                  "hover:bg-muted/60 w-full rounded-none px-2 py-2 text-left text-sm",
                  selected?.id === p.id && "bg-muted"
                )}
              >
                <span className="font-medium">{p.title}</span>
                <span className="text-muted-foreground mt-0.5 block text-[11px]">
                  {p.method} · {p.status}
                </span>
              </button>
            ))
          )}
        </aside>

        {selected ? (
          <div className="space-y-4">
            <div className="panel-float panel-dense">
              <h3 className="font-heading text-base font-semibold">
                {selected.title}
              </h3>
              <p className="text-muted-foreground mt-1 text-xs">
                Method {selected.method}
                {selected.task_id
                  ? ` · Task ${meta.tasks.find((t) => t.id === selected.task_id)?.title ?? selected.task_id}`
                  : ""}
                {selected.cost_code_id
                  ? ` · Code ${meta.costCodes.find((c) => c.id === selected.cost_code_id)?.code ?? selected.cost_code_id}`
                  : ""}
              </p>
              <div className="mt-4 grid gap-2 sm:grid-cols-4 lg:grid-cols-8">
                {PROCUREMENT_PHASES.map((phase) => {
                  const summary = selected.phases.find(
                    (p) => p.id === phase.id
                  );
                  const pct = summary?.pct ?? 0;
                  return (
                    <div
                      key={phase.id}
                      className="border-border rounded-none border p-2"
                      title={phase.summary}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-heading text-sm font-bold">
                          {phase.id}
                        </span>
                        <span className="text-muted-foreground text-[10px]">
                          {summary?.done ?? 0}/{summary?.total ?? 0}
                        </span>
                      </div>
                      <p className="text-muted-foreground mt-0.5 line-clamp-2 text-[10px] leading-tight">
                        {phase.name}
                      </p>
                      <ProgressFill
                        value={pct}
                        tone={healthTone(
                          pct >= 100
                            ? "green"
                            : pct > 0
                              ? "amber"
                              : "red"
                        )}
                        showLabel={false}
                        size="sm"
                        className="mt-2"
                      />
                    </div>
                  );
                })}
              </div>
            </div>

            {PROCUREMENT_PHASES.map((phase) => {
              const steps = selected.steps.filter(
                (s) => s.phase_id === phase.id
              );
              return (
                <section key={phase.id} className="panel-float overflow-hidden">
                  <header className="border-border bg-muted/40 border-b px-3 py-2">
                    <h4 className="text-sm font-semibold">
                      Phase {phase.id} · {phase.name}
                    </h4>
                    <p className="text-muted-foreground text-[11px]">
                      {phase.summary}
                    </p>
                  </header>
                  <ul className="divide-border divide-y">
                    {steps.map((step) => {
                      const def = phase.steps.find((d) => d.key === step.key);
                      return (
                        <li
                          key={step.key}
                          className="flex flex-col gap-2 px-3 py-3 text-sm sm:flex-row sm:items-start sm:justify-between"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="font-medium">
                              {def?.label ?? step.key}
                            </p>
                            <p className="text-muted-foreground mt-0.5 text-[11px]">
                              {step.planned_working_days === 0
                                ? "0 working days (method / gate)"
                                : `${step.planned_working_days} working day${step.planned_working_days === 1 ? "" : "s"}`}
                              {step.planned_start && step.planned_end
                                ? ` · ${step.planned_start} → ${step.planned_end}`
                                : ""}
                            </p>
                            {step.notes || def?.notes ? (
                              <p className="text-muted-foreground mt-1 text-[11px]">
                                {step.notes || def?.notes}
                              </p>
                            ) : null}
                          </div>
                          {canEdit ? (
                            <form
                              className="flex shrink-0 items-center gap-2"
                              action={(fd) => {
                                startTransition(async () => {
                                  await updatePackageStepAction(projectId, fd);
                                  refresh();
                                });
                              }}
                            >
                              <input
                                type="hidden"
                                name="package_id"
                                value={selected.id}
                              />
                              <input
                                type="hidden"
                                name="step_key"
                                value={step.key}
                              />
                              <select
                                name="status"
                                defaultValue={step.status}
                                className="border-input bg-background h-8 rounded-none border px-2 text-xs"
                              >
                                {(
                                  Object.keys(STEP_STATUS_LABEL) as StepStatus[]
                                ).map((s) => (
                                  <option key={s} value={s}>
                                    {STEP_STATUS_LABEL[s]}
                                  </option>
                                ))}
                              </select>
                              <Button
                                type="submit"
                                size="sm"
                                variant="outline"
                                disabled={pending}
                              >
                                Save
                              </Button>
                            </form>
                          ) : (
                            <span className="text-muted-foreground text-xs">
                              {STEP_STATUS_LABEL[step.status]}
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            Create a package to open the A–H tracker.
          </p>
        )}
      </div>
    </div>
  );
}
