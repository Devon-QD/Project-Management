"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  completeProjectAction,
} from "@/modules/projects/actions";
import { FidicCloseOutPreview } from "@/modules/contracts/fidic-closeout-preview";
import type { FidicCloseOutPreview as FidicPreview } from "@/modules/contracts/close-out";
import { IncompleteTasksList } from "@/modules/projects/complete-incomplete-list";
import type { IncompleteProjectTask } from "@/modules/projects/complete";
import {
  commitPreparedReportAction,
  discardPreparedReportAction,
  prepareProjectReportAction,
} from "@/modules/reports/actions";
import { pause, useGenerateLoad } from "@/modules/reports/generate-load";

type Props = {
  projectId: string;
  projectName: string;
  projectCode: string;
  projectStart: string | null;
  canGenerate: boolean;
  incompleteTasks: IncompleteProjectTask[];
  fidic: FidicPreview;
};

function todayAst() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Port_of_Spain",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function toDatePeriod(start: string | null) {
  const to = todayAst();
  const from = start && start <= to ? start : to;
  return { from, to };
}

export function CompleteProjectButton({
  projectId,
  projectName,
  projectCode,
  projectStart,
  canGenerate,
  incompleteTasks,
  fidic,
}: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [generate, setGenerate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refused, setRefused] = useState<IncompleteProjectTask[] | null>(null);
  const [pending, start] = useTransition();
  const gen = useGenerateLoad();
  const shownIncomplete = refused ?? incompleteTasks;

  function onConfirm() {
    setError(null);
    setRefused(null);
    const wantReport = generate && canGenerate;
    start(async () => {
      const result = await completeProjectAction(projectId);
      if (!result.ok) {
        setError(result.error);
        setRefused(result.incomplete ?? []);
        return;
      }
      setOpen(false);
      if (!wantReport) {
        router.refresh();
        return;
      }
      gen.begin();
      const period = toDatePeriod(projectStart);
      const prepared = await prepareProjectReportAction(projectId, period);
      if (gen.cancelledRef.current) {
        if (prepared.ok) await discardPreparedReportAction(prepared.token);
        router.refresh();
        return;
      }
      if (!prepared.ok) {
        gen.fail();
        setError(prepared.error);
        router.refresh();
        return;
      }
      gen.showCounts(prepared.progress);
      await pause(280);
      if (gen.cancelledRef.current) {
        await discardPreparedReportAction(prepared.token);
        router.refresh();
        return;
      }
      gen.lockWrite("save", prepared.progress);
      const committed = await commitPreparedReportAction(prepared.token);
      if (!committed.ok) {
        gen.fail();
        setError(committed.error);
        router.refresh();
        return;
      }
      gen.close();
      window.location.assign(
        `/projects/${projectId}/reports?run=${committed.runId}`
      );
    });
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        onClick={() => setOpen(true)}
        data-testid="mark-project-complete"
      >
        Mark project complete
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Mark project complete?"
        description={`“${projectCode} · ${projectName}” will leave active Portfolio and My Work. The project stays openable. Photos and documents are kept. Open purchase orders remain as close-out.`}
        confirmLabel={pending ? "Completing…" : "Mark complete"}
        loading={pending}
        onConfirm={onConfirm}
      >
        {shownIncomplete.length ? (
          <IncompleteTasksList
            projectId={projectId}
            tasks={shownIncomplete}
          />
        ) : null}
        <FidicCloseOutPreview preview={fidic} />
        {error ? (
          <p
            className="text-destructive text-xs"
            role="alert"
            data-testid="complete-project-error"
          >
            {error}
          </p>
        ) : null}
        {canGenerate ? (
          <label className="flex cursor-pointer items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="accent-primary mt-0.5 size-4"
              checked={generate}
              onChange={(e) => setGenerate(e.target.checked)}
              data-testid="generate-final-report"
            />
            <span>
              Generate final report
              <span className="text-muted-foreground mt-0.5 block text-xs">
                Optional. Uses the same load modal as Generate report
                (project to date).
              </span>
            </span>
          </label>
        ) : null}
      </ConfirmDialog>
      {gen.modal}
    </>
  );
}
