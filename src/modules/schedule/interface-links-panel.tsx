"use client";

import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { densePadClass, floatSurfaceClass } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { usePendingAction } from "@/hooks/use-pending-action";
import { cn } from "@/lib/utils";
import {
  addInterfaceLinkAction,
  removeInterfaceLinkAction,
} from "@/modules/schedule/master-actions";
import type { InterfaceLinkView } from "@/modules/schedule/interface-links";
import { DEPENDENCY_LABEL, DEPENDENCY_TYPES } from "@/modules/tasks/dependencies";
import type { DependencyType } from "@/modules/tasks/store";

const fieldClass =
  "border-input bg-background h-8 rounded-md border px-2 text-sm";

export type InterfacePickerProject = {
  projectId: string;
  code: string;
  name: string;
  tasks: {
    id: string;
    title: string;
    wbs: string | null;
    start: string | null;
    end: string | null;
    parent_id: string | null;
  }[];
};

type Props = {
  masterId: string;
  links: InterfaceLinkView[];
  picker: InterfacePickerProject[];
  canManage: boolean;
  selectedTaskId: string | null;
  overlayCount: number;
  onChanged: () => void;
};

export function InterfaceLinksPanel({
  masterId,
  links,
  picker,
  canManage,
  selectedTaskId,
  overlayCount,
  onChanged,
}: Props) {
  const [pending, start] = usePendingAction();
  const [predProject, setPredProject] = useState(picker[0]?.projectId ?? "");
  const [succProject, setSuccProject] = useState(picker[1]?.projectId ?? picker[0]?.projectId ?? "");
  const [predTask, setPredTask] = useState("");
  const [succTask, setSuccTask] = useState("");
  const [type, setType] = useState<DependencyType>("FS");
  const [lag, setLag] = useState("0");
  const [predQ, setPredQ] = useState("");
  const [succQ, setSuccQ] = useState("");
  const [error, setError] = useState<string | null>(null);

  const predTasks = useMemo(
    () => filterTasks(picker, predProject, predQ, succTask),
    [picker, predProject, predQ, succTask]
  );
  const succTasks = useMemo(
    () => filterTasks(picker, succProject, succQ, predTask),
    [picker, succProject, succQ, predTask]
  );

  const twoMembers = picker.length >= 2;

  function submit() {
    setError(null);
    const lag_days = Number.parseInt(lag, 10);
    start(async () => {
      const res = await addInterfaceLinkAction({
        masterId,
        predTaskId: predTask,
        succTaskId: succTask,
        type,
        lag_days: Number.isFinite(lag_days) ? lag_days : 0,
      });
      if (!res.ok) {
        setError(res.message);
        return;
      }
      setPredTask("");
      setSuccTask("");
      onChanged();
    });
  }

  return (
    <section
      className={cn(floatSurfaceClass, densePadClass, "space-y-3")}
      data-testid="interface-links-panel"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">Interface links</h2>
        <p className="text-muted-foreground text-xs">
          {links.length} link{links.length === 1 ? "" : "s"}
          {overlayCount
            ? ` · CPM overlay delays ${overlayCount} task${overlayCount === 1 ? "" : "s"} (stored dates unchanged)`
            : ""}
        </p>
      </div>
      <p className="text-muted-foreground text-xs">
        FS / SS / FF / SF + whole-day lag between member projects. Tasks stay on
        their project. Select a task on the Gantt to draw the interface.
      </p>
      {links.length === 0 ? (
        <p className="text-muted-foreground text-sm" data-testid="interface-links-empty">
          No interface links yet.
        </p>
      ) : (
        <ul className="divide-border divide-y border" data-testid="interface-links-list">
          {links.map((l) => {
            const active =
              selectedTaskId === l.pred_task_id ||
              selectedTaskId === l.succ_task_id;
            return (
              <li
                key={l.id}
                className={cn(
                  "flex flex-wrap items-center gap-2 px-3 py-2 text-sm",
                  active && "bg-primary/10"
                )}
                data-testid={`interface-link-${l.id}`}
                data-interface-active={active ? "true" : undefined}
              >
                <span className="min-w-0 flex-1">
                  <span className="text-muted-foreground font-mono text-xs">
                    {l.pred.project_code}
                  </span>{" "}
                  {l.pred.title}
                  <span className="text-muted-foreground mx-1.5 font-semibold">
                    {l.label}
                  </span>
                  <span className="text-muted-foreground font-mono text-xs">
                    {l.succ.project_code}
                  </span>{" "}
                  {l.succ.title}
                </span>
                {canManage ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="text-destructive rounded-md"
                    disabled={pending}
                    data-testid={`interface-delete-${l.id}`}
                    onClick={() =>
                      start(async () => {
                        setError(null);
                        await removeInterfaceLinkAction({
                          masterId,
                          linkId: l.id,
                        });
                        onChanged();
                      })
                    }
                  >
                    Delete
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {canManage ? (
        twoMembers ? (
          <form
            className="grid gap-2 sm:grid-cols-2"
            data-testid="interface-add-form"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <Picker
              label="Predecessor"
              projectId={predProject}
              onProject={setPredProject}
              query={predQ}
              onQuery={setPredQ}
              taskId={predTask}
              onTask={setPredTask}
              projects={picker}
              tasks={predTasks}
              testId="interface-pred"
            />
            <Picker
              label="Successor"
              projectId={succProject}
              onProject={setSuccProject}
              query={succQ}
              onQuery={setSuccQ}
              taskId={succTask}
              onTask={setSuccTask}
              projects={picker}
              tasks={succTasks}
              testId="interface-succ"
            />
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium">Type</span>
              <select
                className={fieldClass}
                value={type}
                onChange={(e) => setType(e.target.value as DependencyType)}
                data-testid="interface-type"
              >
                {DEPENDENCY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t} · {DEPENDENCY_LABEL[t]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium">Lag (whole days)</span>
              <Input
                className="rounded-md"
                type="number"
                step={1}
                min={-365}
                max={365}
                value={lag}
                onChange={(e) => setLag(e.target.value)}
                data-testid="interface-lag"
              />
            </label>
            {error ? (
              <p className="text-destructive text-sm sm:col-span-2" role="alert" data-testid="interface-error">
                {error}
              </p>
            ) : null}
            <div className="sm:col-span-2">
              <Button
                type="submit"
                size="sm"
                className="rounded-md"
                disabled={pending || !predTask || !succTask}
                data-testid="interface-add"
              >
                {pending ? "Saving…" : "Add interface"}
              </Button>
            </div>
          </form>
        ) : (
          <p className="text-muted-foreground text-sm">
            Add a second member project to create an interface link.
          </p>
        )
      ) : null}
    </section>
  );
}

function filterTasks(
  picker: InterfacePickerProject[],
  projectId: string,
  query: string,
  excludeId: string
) {
  const group = picker.find((p) => p.projectId === projectId);
  if (!group) return [];
  const q = query.trim().toLowerCase();
  return group.tasks
    .filter((t) => t.id !== excludeId)
    .filter((t) => {
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        (t.wbs ?? "").toLowerCase().includes(q)
      );
    })
    .slice(0, 80);
}

function Picker({
  label,
  projectId,
  onProject,
  query,
  onQuery,
  taskId,
  onTask,
  projects,
  tasks,
  testId,
}: {
  label: string;
  projectId: string;
  onProject: (id: string) => void;
  query: string;
  onQuery: (q: string) => void;
  taskId: string;
  onTask: (id: string) => void;
  projects: InterfacePickerProject[];
  tasks: InterfacePickerProject["tasks"];
  testId: string;
}) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-xs font-medium">{label}</legend>
      <select
        className={fieldClass + " w-full"}
        value={projectId}
        onChange={(e) => {
          onProject(e.target.value);
          onTask("");
        }}
        data-testid={`${testId}-project`}
      >
        {projects.map((p) => (
          <option key={p.projectId} value={p.projectId}>
            {p.code} · {p.name}
          </option>
        ))}
      </select>
      <Input
        className="rounded-md"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        placeholder="Filter tasks"
        aria-label={`${label} filter`}
        data-testid={`${testId}-filter`}
      />
      <select
        className={fieldClass + " w-full"}
        value={taskId}
        onChange={(e) => onTask(e.target.value)}
        data-testid={`${testId}-task`}
      >
        <option value="">Select task</option>
        {tasks.map((t) => (
          <option key={t.id} value={t.id}>
            {t.wbs ? `${t.wbs} ` : ""}
            {t.title}
          </option>
        ))}
      </select>
    </fieldset>
  );
}
