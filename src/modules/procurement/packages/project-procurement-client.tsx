"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { ConflictDialog, isConflictResult } from "@/components/live/conflict-dialog";
import { Button } from "@/components/ui/button";
import { ProgressFill, healthTone } from "@/components/progress-fill";
import { PackageCardMenu } from "@/modules/procurement/packages/package-card-menu";
import {
  PROCUREMENT_PHASES,
  STEP_STATUS_LABEL,
  allStepDefs,
  type PhaseId,
  type StepStatus,
} from "@/modules/procurement/packages/phases";
import {
  defaultPackageStepDates,
  packageKpis,
  phaseStepsProgress,
  stepCalendarDays,
  type ProgressStep,
} from "@/modules/procurement/packages/progress";
import {
  completeAllPackageStepsAction,
  completePackagePhaseAction,
  createProjectPackageAction,
  deleteProjectPackageAction,
  uncompletePackagePhaseAction,
  updatePackageStepAction,
} from "@/modules/procurement/packages/actions";
import { setProjectProcurementOnScheduleAction } from "@/modules/projects/actions";
import { cn } from "@/lib/utils";

type PackageRow = {
  id: string;
  title: string;
  method: string;
  status: string;
  task_id: string | null;
  cost_code_id: string | null;
  updated_at?: string;
  steps: {
    key: string;
    phase_id: string;
    status: StepStatus;
    planned_working_days: number;
    planned_start: string | null;
    planned_end: string | null;
    notes: string;
  }[];
};

type Meta = {
  tasks: { id: string; title: string }[];
  costCodes: { id: string; code: string; name: string }[];
};

type Props = {
  projectId: string;
  initialPackages: PackageRow[];
  meta: Meta;
  /** Today in Trinidad (YYYY-MM-DD) for overdue calculations. */
  today: string;
  canCreate: boolean;
  canEdit: boolean;
  procurementOnSchedule: boolean;
};

type StepPatch = {
  status?: StepStatus;
  planned_start?: string | null;
  planned_end?: string | null;
};
type StepOverride = Record<string, StepPatch>;

function overrideKey(packageId: string, stepKey: string) {
  return `${packageId}:${stepKey}`;
}

function isoDay(value: string | null | undefined) {
  return value?.slice(0, 10) ?? "";
}

const VIEW_STORAGE = "pm-tu-pkg-view:";

function readPackageView(id: string): "basic" | "advanced" {
  try {
    return sessionStorage.getItem(VIEW_STORAGE + id) === "advanced"
      ? "advanced"
      : "basic";
  } catch {
    return "basic";
  }
}

function writePackageView(id: string, view: "basic" | "advanced") {
  try {
    sessionStorage.setItem(VIEW_STORAGE + id, view);
  } catch {
    /* private mode */
  }
}

function firstIncompletePhaseId(
  steps: PackageRow["steps"]
): PhaseId | null {
  for (const phase of PROCUREMENT_PHASES) {
    const summary = phaseStepsProgress(steps, phase.id);
    if (summary.status !== "done" && summary.status !== "na") return phase.id;
  }
  return null;
}

function withOverrides(
  rows: PackageRow[],
  overrides: StepOverride
): PackageRow[] {
  if (Object.keys(overrides).length === 0) return rows;
  return rows.map((p) => ({
    ...p,
    steps: p.steps.map((st) => {
      const patch = overrides[overrideKey(p.id, st.key)];
      if (!patch) return st;
      return {
        ...st,
        status: patch.status ?? st.status,
        planned_start:
          patch.planned_start !== undefined
            ? patch.planned_start
            : st.planned_start,
        planned_end:
          patch.planned_end !== undefined ? patch.planned_end : st.planned_end,
      };
    }),
  }));
}

export function ProjectProcurementClient({
  projectId,
  initialPackages,
  meta,
  today,
  canCreate,
  canEdit,
  procurementOnSchedule: initialOnSchedule,
}: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [selectedId, setSelectedId] = useState(initialPackages[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [onSchedule, setOnSchedule] = useState(initialOnSchedule);
  const [overrides, setOverrides] = useState<StepOverride>({});
  const [justSaved, setJustSaved] = useState<Set<string>>(() => new Set());
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [unmarkPhase, setUnmarkPhase] = useState<PhaseId | null>(null);
  const [packageView, setPackageViewState] = useState<"basic" | "advanced">(
    "basic"
  );
  const [creating, setCreating] = useState(false);
  const [packageQuery, setPackageQuery] = useState("");
  const [openPhaseId, setOpenPhaseId] = useState<PhaseId | null>(null);

  useEffect(() => {
    setOverrides((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const p of initialPackages) {
        for (const st of p.steps) {
          const k = overrideKey(p.id, st.key);
          const patch = next[k];
          if (!patch) continue;
          const statusMatch = !patch.status || patch.status === st.status;
          const startMatch =
            patch.planned_start === undefined ||
            isoDay(patch.planned_start) === isoDay(st.planned_start);
          const endMatch =
            patch.planned_end === undefined ||
            isoDay(patch.planned_end) === isoDay(st.planned_end);
          if (statusMatch && startMatch && endMatch) {
            delete next[k];
            changed = true;
          }
        }
      }
      return changed ? next : prev;
    });
  }, [initialPackages]);

  const packages = useMemo(
    () => withOverrides(initialPackages, overrides),
    [initialPackages, overrides]
  );
  const selected =
    packages.find((p) => p.id === selectedId) ?? packages[0] ?? null;
  const query = packageQuery.trim().toLowerCase();
  const filteredPackages = query
    ? packages.filter((p) => {
        const hay = `${p.title} ${p.method} ${p.status}`.toLowerCase();
        return hay.includes(query);
      })
    : packages;

  function setPackageView(view: "basic" | "advanced") {
    setPackageViewState(view);
    if (selectedId) writePackageView(selectedId, view);
  }

  useEffect(() => {
    if (!selectedId) {
      setPackageViewState("basic");
      return;
    }
    setPackageViewState(readPackageView(selectedId));
  }, [selectedId]);

  useEffect(() => {
    if (!selected) {
      setOpenPhaseId(null);
      return;
    }
    setOpenPhaseId(firstIncompletePhaseId(selected.steps));
  }, [selected?.id]);

  const labelOf = (key: string) =>
    allStepDefs().find((d) => d.key === key)?.label ?? key;
  const projectKpis = packageKpis(
    packages.flatMap((p) => p.steps as ProgressStep[]),
    today,
    labelOf
  );
  const selectedKpis = selected
    ? packageKpis(selected.steps as ProgressStep[], today, labelOf)
    : null;

  function commitSteps(
    packageId: string,
    patches: Record<string, StepPatch>
  ) {
    setOverrides((prev) => {
      const next = { ...prev };
      for (const [key, patch] of Object.entries(patches)) {
        next[overrideKey(packageId, key)] = {
          ...next[overrideKey(packageId, key)],
          ...patch,
        };
      }
      return next;
    });
    setJustSaved((prev) => {
      const next = new Set(prev);
      for (const key of Object.keys(patches)) {
        next.add(overrideKey(packageId, key));
      }
      return next;
    });
  }

  function saveStep(
    packageId: string,
    stepKey: string,
    draft: {
      status: StepStatus;
      planned_start: string;
      planned_end: string;
    }
  ) {
    setError(null);
    const fd = new FormData();
    fd.set("package_id", packageId);
    fd.set("step_key", stepKey);
    fd.set("status", draft.status);
    fd.set("planned_start", draft.planned_start);
    fd.set("planned_end", draft.planned_end);
    const pkg = packages.find((p) => p.id === packageId);
    if (pkg?.updated_at) fd.set("expected_updated_at", pkg.updated_at);
    startTransition(async () => {
      const res = await updatePackageStepAction(projectId, fd);
      if (!res.ok) {
        if (isConflictResult(res)) setConflictOpen(true);
        setError(res.error);
        return;
      }
      commitSteps(packageId, {
        [stepKey]: {
          status: draft.status,
          planned_start: draft.planned_start || null,
          planned_end: draft.planned_end || null,
        },
      });
      router.refresh();
    });
  }

  function completePhase(packageId: string, phaseId: PhaseId) {
    setError(null);
    const fd = new FormData();
    fd.set("package_id", packageId);
    fd.set("phase_id", phaseId);
    const pkg = packages.find((p) => p.id === packageId);
    if (pkg?.updated_at) fd.set("expected_updated_at", pkg.updated_at);
    startTransition(async () => {
      const res = await completePackagePhaseAction(projectId, fd);
      if (!res.ok) {
        if (isConflictResult(res)) setConflictOpen(true);
        setError(res.error);
        return;
      }
      commitSteps(
        packageId,
        Object.fromEntries(
          Object.entries(res.statuses).map(([key, status]) => [key, { status }])
        )
      );
      router.refresh();
    });
  }

  function undoCompletePhase(packageId: string, phaseId: PhaseId) {
    setError(null);
    const fd = new FormData();
    fd.set("package_id", packageId);
    fd.set("phase_id", phaseId);
    const pkg = packages.find((p) => p.id === packageId);
    if (pkg?.updated_at) fd.set("expected_updated_at", pkg.updated_at);
    startTransition(async () => {
      const res = await uncompletePackagePhaseAction(projectId, fd);
      if (!res.ok) {
        if (isConflictResult(res)) setConflictOpen(true);
        setError(res.error);
        return;
      }
      setUnmarkPhase(null);
      commitSteps(
        packageId,
        Object.fromEntries(
          Object.entries(res.statuses).map(([key, status]) => [key, { status }])
        )
      );
      router.refresh();
    });
  }

  const barKpis = selectedKpis ?? projectKpis;
  const barTone = healthTone(
    barKpis.stepsTotal === 0
      ? "red"
      : barKpis.overallPct >= 100
        ? "green"
        : barKpis.overallPct > 0
          ? "amber"
          : "red"
  );

  return (
    <div className="flex flex-col gap-4">
      <ConflictDialog
        open={conflictOpen}
        onOpenChange={setConflictOpen}
        entityLabel={selected?.title}
        onReload={() => router.refresh()}
      />
      <ConfirmDialog
        open={unmarkPhase != null}
        onOpenChange={(open) => {
          if (!open) setUnmarkPhase(null);
        }}
        title="Undo phase complete?"
        description={
          unmarkPhase
            ? `Phase ${unmarkPhase} will go back to Not started so you can edit stages again. Linked schedule tasks that were marked Done from this phase will reopen.`
            : undefined
        }
        confirmLabel="Undo complete"
        onConfirm={() => {
          if (!selected || !unmarkPhase) return;
          undoCompletePhase(selected.id, unmarkPhase);
        }}
        loading={pending}
      />
      {packages.length > 0 ? (
        <section
          aria-label="Procurement progress"
          data-testid="procurement-kpis"
          className="panel-float panel-dense space-y-2"
        >
          <div className="flex flex-wrap items-end justify-between gap-2">
            <p className="text-[11px] font-semibold tracking-wide uppercase text-muted-foreground">
              {selected ? selected.title : "Packages"}
            </p>
            {canEdit ? (
              <label
                className="text-muted-foreground flex cursor-pointer items-center gap-2 text-xs font-medium"
                data-testid="procurement-schedule-toggle"
              >
                <input
                  type="checkbox"
                  className="accent-primary size-3.5"
                  checked={onSchedule}
                  disabled={pending}
                  data-testid="procurement-on-schedule"
                  onChange={(e) => {
                    const enabled = e.target.checked;
                    setOnSchedule(enabled);
                    startTransition(async () => {
                      const res = await setProjectProcurementOnScheduleAction(
                        projectId,
                        enabled
                      );
                      if (!res.ok) {
                        setOnSchedule(!enabled);
                        setError(res.error);
                      }
                    });
                  }}
                />
                Show on Schedule
              </label>
            ) : null}
          </div>
          <ProgressFill
            value={barKpis.overallPct}
            tone={barTone}
            layout="inline"
            className="w-full"
          />
          <p className="text-muted-foreground text-xs tabular-nums">
            <span data-testid="kpi-overall-pct">{barKpis.overallPct}%</span>
            {" · "}
            <span data-testid="kpi-steps-done">
              {barKpis.stepsDone}/{barKpis.stepsTotal}
            </span>{" "}
            steps
            {" · "}
            <span data-testid="kpi-overdue">{barKpis.overdueSteps}</span> overdue
            {" · "}
            <span data-testid="kpi-phases">
              {barKpis.phasesComplete}/{barKpis.phasesTotal}
            </span>{" "}
            phases
            {barKpis.nextStep?.label
              ? ` · Next ${barKpis.nextStep.label}`
              : " · All done"}
          </p>
        </section>
      ) : null}

      {error ? (
        <p
          className="text-destructive border-destructive/40 border px-3 py-2 text-sm"
          role="alert"
        >
          {error}
        </p>
      ) : null}

      {creating && canCreate ? (
        <CreatePackageForm
          projectId={projectId}
          today={today}
          meta={meta}
          onError={setError}
          onCancel={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            setPackageViewState("basic");
            writePackageView(id, "basic");
            setSelectedId(id);
            router.refresh();
          }}
        />
      ) : null}

      {packages.length === 0 && !creating ? (
        <div
          className="panel-float panel-dense flex flex-col items-start gap-3"
          data-testid="procurement-empty"
        >
          <div>
            <p className="text-sm font-semibold">No packages yet</p>
            <p className="text-muted-foreground mt-0.5 text-sm">
              Add a package to track TURHCL phases A–H on this project.
            </p>
          </div>
          {canCreate ? (
            <Button
              type="button"
              data-testid="new-package"
              onClick={() => setCreating(true)}
            >
              New package
            </Button>
          ) : null}
        </div>
      ) : null}

      {packages.length > 0 ? (
      <div className="grid gap-3 lg:grid-cols-[240px_1fr]">
        <aside className="panel-float panel-dense space-y-2 self-start">
          <div className="flex items-center justify-between gap-2">
            <p className="text-muted-foreground text-[11px] font-semibold tracking-wide uppercase">
              Packages
            </p>
            {canCreate && !creating ? (
              <Button
                type="button"
                size="xs"
                data-testid="new-package"
                onClick={() => setCreating(true)}
              >
                New package
              </Button>
            ) : null}
          </div>
          {packages.length >= 1 ? (
            <input
              type="search"
              value={packageQuery}
              onChange={(e) => setPackageQuery(e.target.value)}
              placeholder="Filter name, method, status"
              aria-label="Filter packages"
              data-testid="package-search"
              className="border-input bg-background h-8 w-full rounded-none border px-2 text-sm"
            />
          ) : null}
          <div data-testid="package-list" className="space-y-0.5">
            {filteredPackages.length === 0 ? (
              <p className="text-muted-foreground text-sm">No matching packages.</p>
            ) : (
              filteredPackages.map((p) => (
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
          </div>
        </aside>

        {selected ? (
          <div className="space-y-4">
            <div
              className="panel-float panel-dense"
              data-testid="package-tracker"
              data-view={packageView}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <h3 className="font-heading text-base font-semibold">
                  {selected.title}
                </h3>
                <PackageCardMenu
                  packageTitle={selected.title}
                  view={packageView}
                  onViewChange={setPackageView}
                  canDelete={canEdit}
                  deleteDisabled={pending}
                  onDelete={() => setDeleteOpen(true)}
                />
              </div>
              <p className="text-muted-foreground mt-1 text-xs">
                Method {selected.method}
                {selected.task_id
                  ? ` · Task ${meta.tasks.find((t) => t.id === selected.task_id)?.title ?? selected.task_id}`
                  : ""}
                {selected.cost_code_id
                  ? ` · Code ${meta.costCodes.find((c) => c.id === selected.cost_code_id)?.code ?? selected.cost_code_id}`
                  : ""}
              </p>
              <ConfirmDialog
                open={deleteOpen}
                onOpenChange={setDeleteOpen}
                title="Delete package?"
                description={`“${selected.title}” will be removed from this project. This cannot be undone from the UI.`}
                confirmLabel={pending ? "Deleting…" : "Delete package"}
                destructive
                loading={pending}
                onConfirm={() => {
                  const packageId = selected.id;
                  startTransition(async () => {
                    setError(null);
                    const res = await deleteProjectPackageAction(
                      projectId,
                      packageId
                    );
                    if (!res.ok) {
                      setError(res.error);
                      return;
                    }
                    setDeleteOpen(false);
                    setSelectedId(
                      packages.find((p) => p.id !== packageId)?.id ?? ""
                    );
                    router.refresh();
                  });
                }}
              />
              {canEdit && selectedKpis && selectedKpis.overallPct < 100 ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-2 rounded-none"
                  data-testid="complete-all-steps"
                  disabled={pending}
                  onClick={() => {
                    startTransition(async () => {
                      setError(null);
                      const res = await completeAllPackageStepsAction(
                        projectId,
                        selected.id
                      );
                      if (!res.ok) {
                        setError(res.error);
                        return;
                      }
                      commitSteps(
                        selected.id,
                        Object.fromEntries(
                          selected.steps
                            .filter((st) => st.status !== "na")
                            .map((st) => [st.key, { status: "done" as const }])
                        )
                      );
                      router.refresh();
                    });
                  }}
                >
                  Mark remaining done
                </Button>
              ) : null}
              <div className="mt-3 flex flex-wrap gap-1">
                {PROCUREMENT_PHASES.map((phase) => {
                  const summary = phaseStepsProgress(selected.steps, phase.id);
                  const pct = summary.pct;
                  const open = openPhaseId === phase.id;
                  return (
                    <button
                      key={phase.id}
                      type="button"
                      data-testid={`phase-tile-${phase.id}`}
                      data-pct={pct}
                      title={phase.summary}
                      onClick={() =>
                        setOpenPhaseId(open ? null : phase.id)
                      }
                      className={cn(
                        "border-border rounded-none border px-2 py-1 text-left",
                        open && "bg-muted",
                        pct >= 100 && "procurement-phase-complete"
                      )}
                    >
                      <span className="font-heading text-xs font-bold">
                        {phase.id}
                      </span>
                      <span className="text-muted-foreground ml-1 text-[10px] tabular-nums">
                        {summary.status === "na" ? "N/A" : `${pct}%`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {PROCUREMENT_PHASES.map((phase) => {
              const steps = selected.steps.filter(
                (s) => s.phase_id === phase.id
              );
              return (
                <PhasePanel
                  key={`${selected.id}:${phase.id}`}
                  phaseId={phase.id}
                  name={phase.name}
                  summary={phase.summary}
                  steps={steps}
                  packageId={selected.id}
                  canEdit={canEdit}
                  pending={pending}
                  justSaved={justSaved}
                  showDates={packageView === "advanced"}
                  open={openPhaseId === phase.id}
                  onToggle={() =>
                    setOpenPhaseId((cur) =>
                      cur === phase.id ? null : phase.id
                    )
                  }
                  onSaveStep={(key, draft) =>
                    saveStep(selected.id, key, draft)
                  }
                  onCompletePhase={() => completePhase(selected.id, phase.id)}
                  onUncompletePhase={() => setUnmarkPhase(phase.id)}
                />
              );
            })}
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            Select a package to open the A–H tracker.
          </p>
        )}
      </div>
      ) : null}
    </div>
  );
}

function CreatePackageForm({
  projectId,
  today,
  meta,
  onError,
  onCancel,
  onCreated,
}: {
  projectId: string;
  today: string;
  meta: Meta;
  onError: (message: string | null) => void;
  onCancel: () => void;
  onCreated: (id: string) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [startDate, setStartDate] = useState(today);
  const [advanced, setAdvanced] = useState(false);
  const [custom, setCustom] = useState<
    Record<string, { start: string; end: string }>
  >({});
  const chained = useMemo(
    () => defaultPackageStepDates(startDate || today),
    [startDate, today]
  );

  useEffect(() => {
    setCustom(
      Object.fromEntries(
        chained.map((s) => [
          s.key,
          { start: s.planned_start, end: s.planned_end },
        ])
      )
    );
  }, [chained]);

  return (
    <form
      className="panel-float panel-dense grid gap-3 sm:grid-cols-2 lg:grid-cols-6"
      data-testid="create-package-form"
      data-advanced={advanced ? "true" : "false"}
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(async () => {
          onError(null);
          const res = await createProjectPackageAction(projectId, fd);
          if (!res.ok) {
            onError(res.error);
            return;
          }
          onCreated(res.id);
        });
      }}
    >
      <label className="flex flex-col gap-1 text-xs sm:col-span-2">
        <span className="text-muted-foreground font-medium">New package</span>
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
        <span className="text-muted-foreground font-medium">Start date</span>
        <input
          type="date"
          name="start_date"
          required
          value={startDate}
          data-testid="package-start-date"
          onChange={(e) => setStartDate(e.target.value)}
          className="border-input bg-background h-8 rounded-none border px-2 text-sm"
        />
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
      <div className="flex flex-wrap items-end justify-between gap-2 sm:col-span-2 lg:col-span-6">
        <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            className="accent-primary size-4"
            checked={advanced}
            data-testid="create-advanced-toggle"
            onChange={(e) => setAdvanced(e.target.checked)}
          />
          Advanced — custom per-step dates
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            data-testid="cancel-new-package"
            onClick={onCancel}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={pending}
            className="min-w-40"
            data-testid="create-package"
          >
            Create package
          </Button>
        </div>
      </div>
      {advanced ? (
        <div
          className="border-border col-span-full space-y-3 border p-3"
          data-testid="create-advanced-dates"
        >
          <p className="text-muted-foreground text-[11px]">
            Defaults chain from the start date in calendar days. Edit any step
            before creating.
          </p>
          {PROCUREMENT_PHASES.map((phase) => (
            <div key={phase.id} className="space-y-1">
              <p className="text-[11px] font-semibold">
                Phase {phase.id} · {phase.name}
              </p>
              <ul className="grid gap-x-6 gap-y-1.5 md:grid-cols-2">
                {phase.steps.map((def) => {
                  const chainedSpan = chained.find((s) => s.key === def.key);
                  const start =
                    custom[def.key]?.start ??
                    chainedSpan?.planned_start ??
                    startDate;
                  const end =
                    custom[def.key]?.end ??
                    chainedSpan?.planned_end ??
                    startDate;
                  const days = stepCalendarDays(start, end);
                  return (
                    <li
                      key={def.key}
                      className="grid grid-cols-[minmax(9.5rem,max-content)_auto_auto_auto] items-center gap-x-2 text-[11px]"
                    >
                      <span className="font-medium leading-snug">
                        {def.label}
                      </span>
                      <label className="flex items-center gap-1">
                        <span className="text-muted-foreground">Start</span>
                        <input
                          type="date"
                          name={`step_start:${def.key}`}
                          data-testid={`create-step-start-${def.key}`}
                          value={start}
                          onChange={(e) => {
                            const nextStart = e.target.value;
                            setCustom((prev) => {
                              const current = prev[def.key] ?? {
                                start,
                                end,
                              };
                              const nextEnd =
                                current.end &&
                                nextStart &&
                                current.end < nextStart
                                  ? nextStart
                                  : current.end;
                              return {
                                ...prev,
                                [def.key]: {
                                  start: nextStart,
                                  end: nextEnd,
                                },
                              };
                            });
                          }}
                          className="border-input bg-background h-7 rounded-none border px-1.5 text-xs"
                        />
                      </label>
                      <label className="flex items-center gap-1">
                        <span className="text-muted-foreground">Finish</span>
                        <input
                          type="date"
                          name={`step_end:${def.key}`}
                          data-testid={`create-step-end-${def.key}`}
                          value={end}
                          min={start || undefined}
                          onChange={(e) =>
                            setCustom((prev) => ({
                              ...prev,
                              [def.key]: {
                                start,
                                end: e.target.value,
                              },
                            }))
                          }
                          className="border-input bg-background h-7 rounded-none border px-1.5 text-xs"
                        />
                      </label>
                      <span className="text-muted-foreground tabular-nums">
                        {days === 0
                          ? "—"
                          : `${days}d`}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      ) : null}
    </form>
  );
}

type StepDraft = {
  status: StepStatus;
  planned_start: string;
  planned_end: string;
};

function draftFromStep(step: PackageRow["steps"][number]): StepDraft {
  return {
    status: step.status,
    planned_start: isoDay(step.planned_start),
    planned_end: isoDay(step.planned_end),
  };
}

function PhasePanel({
  phaseId,
  name,
  summary,
  steps,
  packageId,
  canEdit,
  pending,
  justSaved,
  showDates,
  open,
  onToggle,
  onSaveStep,
  onCompletePhase,
  onUncompletePhase,
}: {
  phaseId: PhaseId;
  name: string;
  summary: string;
  steps: PackageRow["steps"];
  packageId: string;
  canEdit: boolean;
  pending: boolean;
  justSaved: Set<string>;
  showDates: boolean;
  open: boolean;
  onToggle: () => void;
  onSaveStep: (key: string, draft: StepDraft) => void;
  onCompletePhase: () => void;
  onUncompletePhase: () => void;
}) {
  const committed = Object.fromEntries(
    steps.map((s) => [s.key, draftFromStep(s)] as const)
  );
  const committedSig = steps
    .map(
      (s) =>
        `${s.key}:${s.status}:${isoDay(s.planned_start)}:${isoDay(s.planned_end)}`
    )
    .join("|");
  const [drafts, setDrafts] = useState<Record<string, StepDraft>>(committed);
  const [seenSig, setSeenSig] = useState(committedSig);
  if (seenSig !== committedSig) {
    setSeenSig(committedSig);
    setDrafts((prev) => {
      const next = { ...prev };
      for (const s of steps) {
        const flashed = justSaved.has(overrideKey(packageId, s.key));
        const incoming = draftFromStep(s);
        const current = prev[s.key];
        if (
          current === undefined ||
          flashed ||
          (current.status === s.status &&
            current.planned_start === incoming.planned_start &&
            current.planned_end === incoming.planned_end)
        ) {
          next[s.key] = incoming;
        }
      }
      return next;
    });
  }
  const phaseComplete = steps.every(
    (s) => s.status === "done" || s.status === "na"
  );
  const phaseFlashed = steps.some((s) =>
    justSaved.has(overrideKey(packageId, s.key))
  );

  return (
    <section
      className={cn(
        "panel-float overflow-hidden",
        phaseComplete && "procurement-phase-complete",
        phaseComplete && phaseFlashed && "procurement-phase-complete-flash"
      )}
      data-testid={`phase-panel-${phaseId}`}
      data-phase-complete={phaseComplete ? "true" : undefined}
      data-open={open ? "true" : "false"}
    >
      <header className="border-border bg-muted/40 flex flex-wrap items-start justify-between gap-2 border-b px-3 py-2">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          data-testid={`phase-toggle-${phaseId}`}
          className="min-w-0 flex-1 text-left"
        >
          <h4 className="text-sm font-semibold">
            <span className="text-muted-foreground mr-1.5 inline-block w-3 text-[11px]" aria-hidden>
              {open ? "▾" : "▸"}
            </span>
            Phase {phaseId} · {name}
            {phaseComplete ? (
              <span
                className="text-emerald-700 dark:text-emerald-400 ml-2 text-[11px] font-semibold tracking-wide uppercase"
                data-testid={`phase-complete-badge-${phaseId}`}
              >
                COMPLETE
              </span>
            ) : null}
          </h4>
          <p className="text-muted-foreground text-[11px]">{summary}</p>
        </button>
        {canEdit && open ? (
          phaseComplete ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="rounded-none"
              data-testid={`uncomplete-phase-${phaseId}`}
              disabled={pending}
              onClick={onUncompletePhase}
            >
              {pending ? "Undoing…" : "Undo complete"}
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="rounded-none"
              data-testid={`complete-phase-${phaseId}`}
              disabled={pending}
              onClick={onCompletePhase}
            >
              {pending ? "Marking…" : "Mark phase complete"}
            </Button>
          )
        ) : null}
      </header>
      <ul
        className={cn("divide-border divide-y", !open && "hidden")}
        hidden={!open}
      >
        {steps.map((step) => {
          const def = PROCUREMENT_PHASES.find((p) => p.id === phaseId)?.steps.find(
            (d) => d.key === step.key
          );
          const rowKey = overrideKey(packageId, step.key);
          const draft = drafts[step.key] ?? draftFromStep(step);
          const savedDone = step.status === "done";
          const savedNa = step.status === "na";
          const flashed = justSaved.has(rowKey);
          const dirty =
            draft.status !== step.status ||
            (showDates &&
              (draft.planned_start !== isoDay(step.planned_start) ||
                draft.planned_end !== isoDay(step.planned_end)));
          const inverted =
            showDates &&
            Boolean(draft.planned_start) &&
            Boolean(draft.planned_end) &&
            draft.planned_end < draft.planned_start;
          const calendarDays = stepCalendarDays(
            draft.planned_start || null,
            draft.planned_end || null
          );
          return (
            <li
              key={step.key}
              data-testid={`step-row-${step.key}`}
              data-status={step.status}
              data-start={isoDay(step.planned_start) || undefined}
              data-end={isoDay(step.planned_end) || undefined}
              data-just-saved={flashed ? "true" : undefined}
              className={cn(
                "flex flex-col gap-1 px-3 py-2.5 text-sm",
                savedDone && "procurement-step-done",
                flashed && "procurement-step-saved"
              )}
            >
              <div
                className="flex flex-wrap items-center gap-x-3 gap-y-2"
                data-testid={
                  showDates ? `step-date-row-${step.key}` : undefined
                }
              >
                <p className="min-w-40 shrink-0 font-medium">
                  {def?.label ?? step.key}
                  {savedDone ? (
                    <span
                      className="text-emerald-700 dark:text-emerald-400 ml-2 text-[11px] font-semibold tracking-wide uppercase"
                      data-testid={`step-done-badge-${step.key}`}
                    >
                      Completed
                    </span>
                  ) : savedNa ? (
                    <span
                      className="text-muted-foreground ml-2 text-[11px] font-semibold tracking-wide uppercase"
                      data-testid={`step-na-badge-${step.key}`}
                    >
                      N/A
                    </span>
                  ) : null}
                </p>
                {showDates && canEdit ? (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <label className="flex items-center gap-1.5 text-[11px]">
                      <span className="text-muted-foreground font-medium">
                        Start
                      </span>
                      <input
                        type="date"
                        name="planned_start"
                        aria-label={`${def?.label ?? step.key} start`}
                        data-testid={`step-start-${step.key}`}
                        value={draft.planned_start}
                        onChange={(e) => {
                          const start = e.target.value;
                          setDrafts((prev) => {
                            const current =
                              prev[step.key] ?? draftFromStep(step);
                            const finish =
                              current.planned_end &&
                              start &&
                              current.planned_end < start
                                ? start
                                : current.planned_end;
                            return {
                              ...prev,
                              [step.key]: {
                                ...current,
                                planned_start: start,
                                planned_end: finish,
                              },
                            };
                          });
                        }}
                        className="border-input bg-background h-8 rounded-none border px-2 text-xs"
                      />
                    </label>
                    <label className="flex items-center gap-1.5 text-[11px]">
                      <span className="text-muted-foreground font-medium">
                        Finish
                      </span>
                      <input
                        type="date"
                        name="planned_end"
                        aria-label={`${def?.label ?? step.key} finish`}
                        data-testid={`step-end-${step.key}`}
                        value={draft.planned_end}
                        min={draft.planned_start || undefined}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [step.key]: {
                              ...(prev[step.key] ?? draftFromStep(step)),
                              planned_end: e.target.value,
                            },
                          }))
                        }
                        className="border-input bg-background h-8 rounded-none border px-2 text-xs"
                      />
                    </label>
                    <p
                      className="text-muted-foreground text-[11px] tabular-nums whitespace-nowrap"
                      data-testid={`step-calendar-days-${step.key}`}
                    >
                      {calendarDays === 0
                        ? "Set start and finish"
                        : `${calendarDays} calendar day${calendarDays === 1 ? "" : "s"}`}
                    </p>
                  </div>
                ) : showDates ? (
                  <p className="text-muted-foreground text-[11px] tabular-nums">
                    {step.planned_start && step.planned_end
                      ? `${isoDay(step.planned_start)} → ${isoDay(step.planned_end)} · ${stepCalendarDays(step.planned_start, step.planned_end)} calendar day${stepCalendarDays(step.planned_start, step.planned_end) === 1 ? "" : "s"}`
                      : "No dates set"}
                  </p>
                ) : null}
                {canEdit ? (
                  <div
                    className="ml-auto flex shrink-0 items-center gap-2"
                    data-testid={`step-form-${step.key}`}
                  >
                    <select
                      name="status"
                      value={draft.status}
                      onChange={(e) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [step.key]: {
                            ...(prev[step.key] ?? draftFromStep(step)),
                            status: e.target.value as StepStatus,
                          },
                        }))
                      }
                      className="border-input bg-background h-8 rounded-none border px-2 text-xs"
                    >
                      {(Object.keys(STEP_STATUS_LABEL) as StepStatus[]).map(
                        (s) => (
                          <option key={s} value={s}>
                            {STEP_STATUS_LABEL[s]}
                          </option>
                        )
                      )}
                    </select>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={pending || !dirty || inverted}
                      data-testid={`save-step-${step.key}`}
                      onClick={() => onSaveStep(step.key, draft)}
                    >
                      {pending && dirty ? "Saving…" : dirty ? "Save" : "Saved"}
                    </Button>
                  </div>
                ) : (
                  <span className="text-muted-foreground ml-auto text-xs">
                    {STEP_STATUS_LABEL[step.status]}
                  </span>
                )}
              </div>
              {inverted ? (
                <p className="text-destructive text-[11px]" role="alert">
                  Finish must be on or after start.
                </p>
              ) : null}
              {step.notes || def?.notes ? (
                <p className="text-muted-foreground text-[11px]">
                  {step.notes || def?.notes}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
