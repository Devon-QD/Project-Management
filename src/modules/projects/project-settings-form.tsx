"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { densePadClass, floatSurfaceClass } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { ProcurementFootprint } from "@/modules/projects/procurement-module";
import {
  setProjectAutoWbsNumberingAction,
  setProjectProcurementEnabledAction,
  setProjectProcurementOnScheduleAction,
  updateProjectSiteAction,
} from "@/modules/projects/actions";
import { ProjectSiteFields } from "@/modules/projects/project-site-fields";
import { SCHEDULE_MODE_HINT, SCHEDULE_MODE_LABEL } from "@/lib/schedule/auto-schedule";
import { setDefaultScheduleModeAction, setPartDaySchedulingAction } from "@/modules/schedule/auto-actions";

type Props = {
  projectId: string;
  procurementEnabled: boolean;
  procurementOnSchedule: boolean;
  footprint: ProcurementFootprint;
  canEdit: boolean;
  autoWbsNumbering: boolean;
  /** New tasks are Manual (default) or Automatic (1.23). */
  defaultScheduleMode?: "manual" | "auto";
  /** schedule.manage: may change the scheduling default. */
  canManageSchedule?: boolean;
  /** Task times and hour durations (1.25). */
  partDayScheduling?: boolean;
  siteAddress: string | null;
  siteLat: number | null;
  siteLng: number | null;
};

export function ProjectSettingsForm({
  projectId,
  procurementEnabled: initialModule,
  procurementOnSchedule: initialSchedule,
  footprint,
  canEdit,
  autoWbsNumbering: initialAutoWbs,
  defaultScheduleMode: initialMode = "manual",
  canManageSchedule = false,
  partDayScheduling: initialPartDay = false,
  siteAddress,
  siteLat,
  siteLng,
}: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [sitePending, startSite] = useTransition();
  const [moduleOn, setModuleOn] = useState(initialModule);
  const [scheduleOn, setScheduleOn] = useState(initialSchedule);
  const [autoWbs, setAutoWbs] = useState(initialAutoWbs);
  const [newMode, setNewMode] = useState<"manual" | "auto">(initialMode);
  const [partDay, setPartDay] = useState(initialPartDay);
  const [error, setError] = useState<string | null>(null);
  const [siteError, setSiteError] = useState<string | null>(null);
  const [siteSaved, setSiteSaved] = useState(false);

  function refresh() {
    router.refresh();
  }

  return (
    <div
      className={cn(floatSurfaceClass, densePadClass, "max-w-2xl space-y-6")}
      data-testid="project-settings"
    >
      <form
        className="space-y-4 border-b pb-6"
        action={(fd) => {
          fd.set("project_id", projectId);
          setSiteError(null);
          setSiteSaved(false);
          startSite(async () => {
            const res = await updateProjectSiteAction(fd);
            if (!res.ok) {
              setSiteError(res.error);
              return;
            }
            setSiteSaved(true);
            refresh();
          });
        }}
      >
        <ProjectSiteFields
          defaultAddress={siteAddress}
          defaultLat={siteLat}
          defaultLng={siteLng}
          disabled={!canEdit || sitePending}
        />
        {siteError ? (
          <p className="text-destructive text-sm" role="alert">
            {siteError}
          </p>
        ) : null}
        {siteSaved ? (
          <p className="text-muted-foreground text-xs" role="status">
            Site pin saved.
          </p>
        ) : null}
        <Button
          type="submit"
          disabled={!canEdit || sitePending}
          data-testid="site-save"
        >
          {sitePending ? "Saving…" : "Save site pin"}
        </Button>
      </form>

      <section className="space-y-3">
        <h3 className="text-sm font-semibold">WBS numbering</h3>
        <p className="text-muted-foreground text-xs">
          When on, new tasks and subtasks get the next sibling code under the
          parent (1, 1.1, 1.2.1). Reparent recomputes that branch. Import keeps
          file WBS codes.
        </p>
        <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            className="accent-primary size-4"
            checked={autoWbs}
            disabled={!canEdit || pending}
            data-testid="auto-wbs-numbering-toggle"
            onChange={(e) => {
              const enabled = e.target.checked;
              setAutoWbs(enabled);
              setError(null);
              start(async () => {
                const res = await setProjectAutoWbsNumberingAction(
                  projectId,
                  enabled
                );
                if (!res.ok) {
                  setAutoWbs(!enabled);
                  setError(res.error);
                  return;
                }
                refresh();
              });
            }}
          />
          Auto-assign outline WBS
        </label>
      </section>

      <section className="space-y-3" data-testid="default-schedule-mode">
        <h3 className="text-sm font-semibold">Scheduling of new tasks</h3>
        <p className="text-muted-foreground text-xs">
          Manual tasks keep the dates you set. Automatic tasks follow their
          links, durations and calendar, and move when a task before them
          moves. Tasks already in the project keep their mode; switch them from
          the Gantt (Switch to automatic).
        </p>
        <div className="flex flex-wrap gap-4">
          {(["manual", "auto"] as const).map((m) => (
            <label key={m} className="flex cursor-pointer items-start gap-2 text-sm">
              <input
                type="radio"
                name="default-schedule-mode"
                className="accent-primary mt-1"
                checked={newMode === m}
                disabled={!canManageSchedule || pending}
                data-testid={`default-schedule-mode-${m}`}
                onChange={() => {
                  const prev = newMode;
                  setNewMode(m);
                  setError(null);
                  start(async () => {
                    const res = await setDefaultScheduleModeAction({ projectId, mode: m });
                    if (!res.ok) {
                      setNewMode(prev);
                      setError(res.error);
                      return;
                    }
                    refresh();
                  });
                }}
              />
              <span>
                <span className="font-medium">{SCHEDULE_MODE_LABEL[m]}</span>
                <span className="text-muted-foreground block text-xs">{SCHEDULE_MODE_HINT[m]}</span>
              </span>
            </label>
          ))}
        </div>
      </section>

      <section className="space-y-3" data-testid="part-day-scheduling">
        <h3 className="text-sm font-semibold">Part-day scheduling</h3>
        <p className="text-muted-foreground text-xs">
          When on, tasks can start and finish at a time of day, and durations
          can be typed in hours (4h) or part days (1.5d). The Gantt gets an
          Hours zoom. Tasks without times stay whole working days. Importing
          a Project file with times turns this on.
        </p>
        <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            className="accent-primary size-4"
            checked={partDay}
            disabled={!canManageSchedule || pending}
            data-testid="part-day-scheduling-toggle"
            onChange={(e) => {
              const enabled = e.target.checked;
              setPartDay(enabled);
              setError(null);
              start(async () => {
                const res = await setPartDaySchedulingAction({ projectId, enabled });
                if (!res.ok) {
                  setPartDay(!enabled);
                  setError(res.error);
                  return;
                }
                refresh();
              });
            }}
          />
          Task times and hour durations
        </label>
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-semibold">Procurement module</h3>
        <p className="text-muted-foreground text-xs">
          When off, procurement is hidden from this project&apos;s nav, pages,
          schedule, and reports. Existing records stay in the database.
        </p>
        {!moduleOn && footprint.total > 0 ? (
          <p
            className="border-health-at-risk/40 bg-health-at-risk/10 text-health-at-risk rounded-md border px-3 py-2 text-xs"
            role="status"
            data-testid="procurement-footprint-reminder"
          >
            This project still has {footprint.purchaseRequests} PR
            {footprint.purchaseRequests === 1 ? "" : "s"},{" "}
            {footprint.purchaseOrders} PO
            {footprint.purchaseOrders === 1 ? "" : "s"}, {footprint.packages}{" "}
            package
            {footprint.packages === 1 ? "" : "s"}, and {footprint.costEntries}{" "}
            cost {footprint.costEntries === 1 ? "entry" : "entries"}. Turning
            the module back on will show them again.
          </p>
        ) : null}
        <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            className="accent-primary size-4"
            checked={moduleOn}
            disabled={!canEdit || pending}
            data-testid="procurement-module-toggle"
            onChange={(e) => {
              const enabled = e.target.checked;
              setModuleOn(enabled);
              if (!enabled) setScheduleOn(false);
              setError(null);
              start(async () => {
                const res = await setProjectProcurementEnabledAction(
                  projectId,
                  enabled
                );
                if (!res.ok) {
                  setModuleOn(!enabled);
                  setError(res.error);
                  return;
                }
                refresh();
              });
            }}
          />
          Enable procurement for this project
        </label>
      </section>

      {moduleOn ? (
        <section className="space-y-3 border-t pt-4">
          <h3 className="text-sm font-semibold">Schedule integration</h3>
          <p className="text-muted-foreground text-xs">
            Show procurement packages and phases A–H on the Schedule Gantt.
          </p>
          <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              className="accent-primary size-4"
              checked={scheduleOn}
              disabled={!canEdit || pending}
              data-testid="procurement-on-schedule-toggle"
              onChange={(e) => {
                const enabled = e.target.checked;
                setScheduleOn(enabled);
                setError(null);
                start(async () => {
                  const res = await setProjectProcurementOnScheduleAction(
                    projectId,
                    enabled
                  );
                  if (!res.ok) {
                    setScheduleOn(!enabled);
                    setError(res.error);
                    return;
                  }
                  refresh();
                });
              }}
            />
            Show on Schedule
          </label>
        </section>
      ) : null}

      {error ? (
        <p className="text-destructive text-sm" role="alert">
          {error}
        </p>
      ) : null}
      {pending ? (
        <p className="text-muted-foreground text-xs" role="status">
          Saving…
        </p>
      ) : null}
      {!canEdit ? (
        <p className="text-muted-foreground text-xs">
          You need project edit permission to change these settings.
        </p>
      ) : null}
    </div>
  );
}
