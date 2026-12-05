"use client";

import { Fragment, useMemo, useState } from "react";

import { Drawer } from "@/components/drawer";
import { useMentionDirectory } from "@/components/mentions/mention-directory";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatMoney } from "@/lib/format";
import {
  loadPercent,
  resourcePeaks,
  type OverallocResult,
} from "@/lib/schedule/overallocation";
import { cn } from "@/lib/utils";
import { scheduleResourceOptionsAction } from "@/modules/schedule/import/actions";
import type {
  ScheduleCalendar,
  ScheduleResource,
} from "@/modules/schedule/import/store";
import {
  LevelResourcesDialog,
  type LevelPreview,
} from "@/modules/schedule/level-resources-dialog";
import { ResourceForm, type CostCodeOption } from "@/modules/schedule/resource-form";
import { RESOURCE_TYPE_LABEL } from "@/modules/schedule/resource-schemas";

/** Monday-first, as people read a site week. `day` is 0 = Sunday. */
const WEEK = [
  { day: 1, short: "M", long: "Mon" },
  { day: 2, short: "T", long: "Tue" },
  { day: 3, short: "W", long: "Wed" },
  { day: 4, short: "T", long: "Thu" },
  { day: 5, short: "F", long: "Fri" },
  { day: 6, short: "S", long: "Sat" },
  { day: 0, short: "S", long: "Sun" },
];

/** Event the Gantt listens for: show only this resource's tasks. */
export const GANTT_FILTER_EVENT = "pm-tu:gantt-filter";
export type GanttFilterDetail = { projectId: string; resourceId: string; name: string };

const working = (c: ScheduleCalendar, day: number) =>
  c.weekdays.find((d) => d.day === day)?.working ?? false;

const sameWeek = (a: ScheduleCalendar, b: ScheduleCalendar) =>
  WEEK.every((w) => working(a, w.day) === working(b, w.day));

export function workingDaysLabel(c: ScheduleCalendar) {
  const on = WEEK.filter((w) => working(c, w.day));
  if (!on.length) return "No working days";
  const idx = on.map((w) => WEEK.indexOf(w));
  const run = idx.every((v, i) => i === 0 || v === idx[i - 1]! + 1);
  return run && on.length > 2
    ? `${on[0]!.long}–${on[on.length - 1]!.long}`
    : on.map((w) => w.long).join(", ");
}

export function loadTone(peak: number) {
  if (peak > 2 + 1e-9) return "bg-red-700 text-white";
  if (peak > 1.5 + 1e-9) return "bg-red-500 text-white";
  if (peak > 1 + 1e-9) return "bg-amber-400 text-amber-950";
  return "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200";
}

function DayChips({
  calendar,
  editable,
  onChange,
}: {
  calendar: ScheduleCalendar;
  editable: boolean;
  onChange: (weekdays: { day: number; working: boolean }[]) => void;
}) {
  return (
    <div className="flex gap-0.5" role="group" aria-label={`${calendar.name} working days`}>
      {WEEK.map((w) => {
        const on = working(calendar, w.day);
        return (
          <button
            key={w.day}
            type="button"
            disabled={!editable}
            aria-pressed={on}
            aria-label={`${calendar.name} ${w.long}`}
            title={`${w.long}: ${on ? "working" : "not working"}${editable ? " (click to change)" : ""}`}
            onClick={() =>
              onChange(
                [0, 1, 2, 3, 4, 5, 6].map((d) => ({
                  day: d,
                  working: d === w.day ? !on : working(calendar, d),
                }))
              )
            }
            className={cn(
              "size-6 border text-[11px] font-semibold tabular-nums transition-colors",
              on
                ? "bg-primary text-primary-foreground border-primary"
                : "bg-background text-muted-foreground",
              editable ? "cursor-pointer hover:opacity-80" : "cursor-default"
            )}
          >
            {w.short}
          </button>
        );
      })}
    </div>
  );
}

export function ResourcesDrawer({
  open,
  onOpenChange,
  projectId,
  calendars,
  resources,
  overallocation,
  canManage,
  canEditResources,
  pending,
  onCalendar,
  onResourceSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  calendars: ScheduleCalendar[];
  resources: ScheduleResource[];
  overallocation: OverallocResult | null;
  canManage: boolean;
  /** schedule.edit on this project: add and edit resources. */
  canEditResources: boolean;
  pending: boolean;
  onCalendar: (id: string, weekdays: { day: number; working: boolean }[]) => void;
  onResourceSaved: (row: ScheduleResource) => void;
}) {
  const [q, setQ] = useState("");
  const [showCals, setShowCals] = useState(false);
  /** Resource id being edited, "new" for the add form. */
  const [editing, setEditing] = useState<string | null>(null);
  const [costCodes, setCostCodes] = useState<CostCodeOption[] | null>(null);
  const [levelOpen, setLevelOpen] = useState(false);
  /** Kept here so a levelling preview survives the dialog or drawer closing. */
  const [levelPreview, setLevelPreview] = useState<LevelPreview | null>(null);
  const { byId: people } = useMentionDirectory();
  const startEditing = (id: string) => {
    setEditing(id);
    if (costCodes == null) {
      scheduleResourceOptionsAction(projectId)
        .then((o) => setCostCodes(o.costCodes))
        .catch(() => setCostCodes([]));
    }
  };
  const saved = (row: ScheduleResource) => {
    setEditing(null);
    onResourceSaved(row);
  };
  const projectCal = calendars.find((c) => c.is_project_calendar) ?? calendars[0] ?? null;
  const calById = useMemo(() => new Map(calendars.map((c) => [c.id, c])), [calendars]);
  const peakById = useMemo(
    () => new Map((overallocation ? resourcePeaks(overallocation) : []).map((p) => [p.resourceId, p])),
    [overallocation]
  );
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return resources
      .filter((r) => !needle || r.name.toLowerCase().includes(needle))
      .map((r) => ({ r, peak: peakById.get(r.id) ?? null }))
      .sort(
        (a, b) =>
          (b.peak?.peak ?? 0) - (a.peak?.peak ?? 0) || a.r.name.localeCompare(b.r.name)
      );
  }, [resources, q, peakById]);
  const otherCals = calendars.filter((c) => c !== projectCal);
  const overloaded = [...peakById.values()].filter((p) => p.peak > 1 + 1e-9).length;
  const hasWork = resources.some((r) => r.type === "work");
  const openLevelling = () => {
    onOpenChange(false);
    setLevelOpen(true);
  };

  return (
    <>
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      title="Resources & calendars"
      description={
        resources.length
          ? `${resources.length} resource${resources.length === 1 ? "" : "s"}${overloaded ? ` · ${overloaded} overloaded` : ""}`
          : "Working days and the people, crews and plant on this programme."
      }
      className="sm:max-w-2xl"
    >
      <div className="space-y-6" data-msp-editors data-testid="resources-drawer">
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Working week</h3>
          {projectCal ? (
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <DayChips
                calendar={projectCal}
                editable={canManage && !pending}
                onChange={(w) => onCalendar(projectCal.id, w)}
              />
              <span>
                <span className="font-medium">{projectCal.name}</span>
                <span className="text-muted-foreground">
                  {" "}
                  · project default · {workingDaysLabel(projectCal)} · {projectCal.hours_per_day}h/day
                  {projectCal.exceptions.length ? ` · ${projectCal.exceptions.length} holiday/exception day(s)` : ""}
                </span>
              </span>
            </div>
          ) : (
            <p className="text-muted-foreground text-xs">
              No calendar imported. Monday–Friday is assumed.
            </p>
          )}
          {otherCals.length ? (
            <div className="text-xs">
              <button
                type="button"
                className="text-muted-foreground hover:text-foreground underline-offset-2 hover:underline"
                aria-expanded={showCals}
                onClick={() => setShowCals((v) => !v)}
              >
                {showCals ? "Hide" : "Show"} {otherCals.length} other calendar
                {otherCals.length === 1 ? "" : "s"}
                {projectCal
                  ? ` (${otherCals.filter((c) => !sameWeek(c, projectCal)).length} differ from the default)`
                  : ""}
              </button>
              {showCals ? (
                <ul className="mt-2 space-y-2">
                  {otherCals.map((c) => {
                    const differs = projectCal ? !sameWeek(c, projectCal) : true;
                    return (
                      <li key={c.id} className="flex flex-wrap items-center gap-3">
                        <DayChips
                          calendar={c}
                          editable={canManage && !pending}
                          onChange={(w) => onCalendar(c.id, w)}
                        />
                        <span className={differs ? "font-medium" : "text-muted-foreground"}>
                          {c.name}
                          {differs ? "" : " · same as default"}
                          {c.exceptions.length ? ` · ${c.exceptions.length} exception(s)` : ""}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
          ) : null}
        </section>

        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Resources</h3>
            <div className="flex items-center gap-2">
              {resources.length > 10 ? (
                <Input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Find a resource"
                  aria-label="Find a resource"
                  className="h-7 w-48 rounded-md text-xs"
                />
              ) : null}
              {canEditResources && hasWork ? (
                <Button
                  type="button"
                  size="sm"
                  variant={overloaded ? "default" : "outline"}
                  className="h-7 rounded-md text-xs"
                  data-testid="level-resources-open"
                  title="Delay tasks so nobody is booked for more than they can do. Preview first."
                  onClick={openLevelling}
                >
                  Level resources
                </Button>
              ) : null}
              {canEditResources && editing !== "new" ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 rounded-md text-xs"
                  data-testid="resource-add"
                  onClick={() => startEditing("new")}
                >
                  Add resource
                </Button>
              ) : null}
            </div>
          </div>
          {levelPreview ? (
            <div
              className="bg-primary/10 border-primary/40 flex flex-wrap items-center justify-between gap-2 border p-2 text-xs"
              role="status"
              data-testid="level-pending"
            >
              <span>
                Levelling preview: {levelPreview.result.moves.length} task
                {levelPreview.result.moves.length === 1 ? "" : "s"} to delay
                {levelPreview.scenarioId ? ", shown on the Gantt. Not applied yet." : "."}
              </span>
              <Button type="button" size="sm" className="h-7 rounded-md text-xs" onClick={openLevelling}>
                Review
              </Button>
            </div>
          ) : null}
          {editing === "new" ? (
            <ResourceForm
              projectId={projectId}
              resource={null}
              calendars={calendars}
              costCodes={costCodes}
              onSaved={saved}
              onCancel={() => setEditing(null)}
            />
          ) : null}
          {resources.length === 0 ? (
            <p className="text-muted-foreground text-xs">
              {canEditResources
                ? "None yet. Add people, crews, plant or materials here, or import a schedule that has them."
                : "None yet. Resources come in with an imported schedule."}
            </p>
          ) : (
            <div className="overflow-x-auto border">
              <table className="w-full text-left text-xs" data-testid="resources-table">
                <thead className="bg-muted/50 text-muted-foreground">
                  <tr>
                    <th className="p-2 font-medium">Resource</th>
                    <th className="p-2 font-medium">Working days</th>
                    <th className="p-2 text-right font-medium">Capacity</th>
                    <th className="p-2 text-right font-medium">Peak load</th>
                    <th className="p-2" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ r, peak }) => {
                    const cal = r.calendar_id ? calById.get(r.calendar_id) : null;
                    const ownWeek = cal && projectCal && !sameWeek(cal, projectCal);
                    const person = r.user_id ? people.get(r.user_id)?.name : null;
                    const rate =
                      r.standard_rate != null && r.type !== "cost"
                        ? `${formatMoney(r.standard_rate)}/${r.type === "work" ? "h" : r.unit_label || "unit"}`
                        : null;
                    return (
                      <Fragment key={r.id}>
                      <tr className="border-t" data-resource-row={r.id}>
                        <td className="p-2">
                          <span className="font-medium">{r.name}</span>
                          <span className="text-muted-foreground mt-0.5 block">
                            {[
                              RESOURCE_TYPE_LABEL[r.type] ?? r.type,
                              person,
                              r.type === "material" ? r.unit_label : null,
                              rate,
                              r.type === "work" && r.max_overtime_week != null ? `overtime cap ${r.max_overtime_week} h/week` : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </td>
                        <td className="p-2">
                          {ownWeek ? (
                            <span className="font-medium" title={cal!.name}>
                              {workingDaysLabel(cal!)}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">Project default</span>
                          )}
                        </td>
                        <td className="p-2 text-right tabular-nums">
                          {r.type === "work" ? loadPercent(r.max_units ?? 1) : "—"}
                        </td>
                        <td className="p-2 text-right">
                          {peak ? (
                            <span className="inline-flex flex-col items-end gap-0.5">
                              <span
                                className={cn(
                                  "px-1.5 py-0.5 font-semibold tabular-nums",
                                  loadTone(peak.peak)
                                )}
                                data-resource-peak={Math.round(peak.peak * 100)}
                              >
                                {loadPercent(peak.peak)}
                              </span>
                              {peak.overDays ? (
                                <span className="text-muted-foreground">
                                  over on {peak.overDays} day{peak.overDays === 1 ? "" : "s"}
                                </span>
                              ) : null}
                              {peak.overtimeCap ? (
                                <span
                                  className="text-red-700 dark:text-red-400"
                                  data-testid={`resource-overtime-cap-${r.id}`}
                                >
                                  {peak.overtimeCap}
                                </span>
                              ) : null}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">Not assigned</span>
                          )}
                        </td>
                        <td className="space-x-3 p-2 text-right whitespace-nowrap">
                          {canEditResources ? (
                            <button
                              type="button"
                              className="text-primary hover:underline"
                              aria-expanded={editing === r.id}
                              aria-label={`Edit ${r.name}`}
                              onClick={() => (editing === r.id ? setEditing(null) : startEditing(r.id))}
                            >
                              Edit
                            </button>
                          ) : null}
                          {peak ? (
                            <button
                              type="button"
                              className="text-primary whitespace-nowrap hover:underline"
                              onClick={() => {
                                window.dispatchEvent(
                                  new CustomEvent<GanttFilterDetail>(GANTT_FILTER_EVENT, {
                                    detail: { projectId, resourceId: r.id, name: r.name },
                                  })
                                );
                                onOpenChange(false);
                              }}
                            >
                              Show tasks
                            </button>
                          ) : null}
                        </td>
                      </tr>
                      {editing === r.id ? (
                        <tr>
                          <td colSpan={5} className="p-2">
                            <ResourceForm
                              projectId={projectId}
                              resource={r}
                              calendars={calendars}
                              costCodes={costCodes}
                              onSaved={saved}
                              onCancel={() => setEditing(null)}
                            />
                          </td>
                        </tr>
                      ) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </Drawer>
    {canEditResources ? (
      <LevelResourcesDialog
        open={levelOpen}
        onOpenChange={setLevelOpen}
        projectId={projectId}
        resources={resources}
        peaks={peakById}
        canApply={canManage}
        preview={levelPreview}
        onPreviewChange={setLevelPreview}
      />
    ) : null}
    </>
  );
}
