"use client";

import { CalendarRange, Check, ChevronDown, FileSpreadsheet, FileText, Printer, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { usePendingAction } from "@/hooks/use-pending-action";
import { cn } from "@/lib/utils";
import {
  deleteScheduleViewAction,
  listScheduleViewsAction,
  saveScheduleViewAction,
  updateScheduleViewAction,
} from "@/modules/schedule/view-actions";
import { activeReportOf, REPORT_PRESETS, schedulePrintHref, type ReportPreset } from "@/modules/schedule/report-presets";
import {
  sameViewSettings,
  windowLabel,
  type GanttDateWindow,
  type GanttViewSettings,
} from "@/modules/schedule/view-settings";
import type { ScheduleViewListItem } from "@/modules/schedule/views-store";

type Dialogs =
  | { kind: "save" }
  | { kind: "rename"; view: ScheduleViewListItem }
  | { kind: "delete"; view: ScheduleViewListItem }
  | null;

export function GanttViewsMenu({
  projectId,
  settings,
  activeViewId,
  onPick,
  onDefault,
  onReport,
  onExport,
}: {
  projectId: string;
  /** What the Gantt shows now. */
  settings: GanttViewSettings;
  activeViewId: string | null;
  /** Apply a view (id null with settings = the view was just saved from them). */
  onPick: (view: ScheduleViewListItem) => void;
  /** Go back to this browser's own default (and no picked view). */
  onDefault: () => void;
  /** Open a standard report on the Gantt (1.39). */
  onReport?: (report: ReportPreset) => void;
  /** Save what the table shows as Excel or CSV (1.39). */
  onExport?: (format: "xlsx" | "csv", viewName: string | null) => void;
}) {
  const [views, setViews] = useState<ScheduleViewListItem[]>([]);
  const [canShare, setCanShare] = useState(false);
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [name, setName] = useState("");
  const [shared, setShared] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, start] = usePendingAction();

  const load = useCallback(async () => {
    try {
      const res = await listScheduleViewsAction(projectId);
      if (!res.ok) return;
      setViews(res.views);
      setCanShare(res.canShare);
    } catch {
      /* offline or signed out: the menu just stays as it was */
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 3500);
    return () => window.clearTimeout(t);
  }, [notice]);

  const active = views.find((v) => v.id === activeViewId) ?? null;
  const changed = active ? !sameViewSettings(active.settings, settings) : false;
  const report = useMemo(() => (active ? null : activeReportOf(settings)), [active, settings]);
  const sharedViews = views.filter((v) => v.shared);
  const myViews = views.filter((v) => !v.shared);

  function openSave() {
    setName(active && changed ? `${active.name} (copy)` : "");
    setShared(false);
    setError(null);
    setDialog({ kind: "save" });
  }

  function submitSave() {
    setError(null);
    start(async () => {
      const res = await saveScheduleViewAction({ projectId, name, shared, settings });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setDialog(null);
      await load();
      onPick(res.view);
      setNotice(`Saved “${res.view.name}”${res.view.shared ? " for the team" : ""}`);
    });
  }

  function submitRename(view: ScheduleViewListItem) {
    setError(null);
    start(async () => {
      const res = await updateScheduleViewAction({ viewId: view.id, name });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setDialog(null);
      await load();
      setNotice(`Renamed to “${res.view.name}”`);
    });
  }

  function updateActive() {
    if (!active) return;
    start(async () => {
      const res = await updateScheduleViewAction({ viewId: active.id, settings });
      if (!res.ok) {
        setNotice(res.error);
        return;
      }
      await load();
      setNotice(`Updated “${res.view.name}”`);
    });
  }

  function submitDelete(view: ScheduleViewListItem) {
    setError(null);
    start(async () => {
      const res = await deleteScheduleViewAction(view.id);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setDialog(null);
      if (view.id === activeViewId) onDefault();
      await load();
      setNotice(`Deleted “${view.name}”`);
    });
  }

  function viewItem(v: ScheduleViewListItem) {
    const on = v.id === activeViewId;
    return (
      <DropdownMenuItem
        key={v.id}
        className="rounded-sm"
        data-view-item={v.name}
        data-active={on ? "true" : undefined}
        onClick={() => onPick(v)}
      >
        <Check className={cn("size-3.5", on ? "opacity-100" : "opacity-0")} aria-hidden />
        <span className="min-w-0 flex-1 truncate">{v.name}</span>
        {v.shared ? <Users className="text-muted-foreground size-3.5" aria-label="Shared" /> : null}
      </DropdownMenuItem>
    );
  }

  return (
    <>
      <DropdownMenu onOpenChange={(open) => (open ? void load() : undefined)}>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              className={cn(buttonVariants({ variant: "outline", size: "sm" }), "max-w-64 rounded-sm")}
              data-testid="gantt-views-menu"
              data-active-view={active?.name ?? ""}
              data-active-report={report?.id ?? ""}
              title={
                active
                  ? `View: ${active.name}${changed ? " (changed)" : ""}`
                  : report
                    ? `Report: ${report.name}`
                    : "Saved views and reports"
              }
            />
          }
        >
          <span className="truncate">{active ? active.name : report ? report.name : "Views"}</span>
          {changed ? (
            <span className="text-primary font-extrabold" aria-label="changed">
              •
            </span>
          ) : null}
          <ChevronDown className="size-3.5 shrink-0" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-72 rounded-sm">
          <DropdownMenuItem
            className="rounded-sm"
            data-view-item="__default"
            onClick={onDefault}
          >
            <Check className={cn("size-3.5", activeViewId || report ? "opacity-0" : "opacity-100")} aria-hidden />
            My default (this browser)
          </DropdownMenuItem>
          {sharedViews.length ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Shared with the team</DropdownMenuLabel>
              {sharedViews.map(viewItem)}
            </>
          ) : null}
          {myViews.length ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Only you</DropdownMenuLabel>
              {myViews.map(viewItem)}
            </>
          ) : null}
          {onReport ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Reports</DropdownMenuLabel>
              {REPORT_PRESETS.map((r) => (
                <DropdownMenuItem
                  key={r.id}
                  className="items-start rounded-sm"
                  data-report-item={r.id}
                  data-active={report?.id === r.id ? "true" : undefined}
                  title={r.description}
                  onClick={() => onReport(r)}
                >
                  <Check
                    className={cn("mt-0.5 size-3.5 shrink-0", report?.id === r.id ? "opacity-100" : "opacity-0")}
                    aria-hidden
                  />
                  <span className="grid min-w-0 flex-1">
                    <span className="truncate">{r.name}</span>
                    <span className="text-muted-foreground truncate text-xs">{r.description}</span>
                  </span>
                </DropdownMenuItem>
              ))}
            </>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem className="rounded-sm" data-testid="gantt-view-save" onClick={openSave}>
            Save current view…
          </DropdownMenuItem>
          {active?.canChange ? (
            <>
              <DropdownMenuItem
                className="rounded-sm"
                data-testid="gantt-view-update"
                disabled={!changed || pending}
                onClick={updateActive}
              >
                <span className="truncate">Update “{active.name}”</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                className="rounded-sm"
                data-testid="gantt-view-rename"
                onClick={() => {
                  setName(active.name);
                  setError(null);
                  setDialog({ kind: "rename", view: active });
                }}
              >
                Rename…
              </DropdownMenuItem>
              <DropdownMenuItem
                className="rounded-sm"
                variant="destructive"
                data-testid="gantt-view-delete"
                onClick={() => {
                  setError(null);
                  setDialog({ kind: "delete", view: active });
                }}
              >
                Delete…
              </DropdownMenuItem>
            </>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="rounded-sm"
            data-testid="gantt-view-print"
            onClick={() =>
              window.open(
                schedulePrintHref(projectId, activeViewId ?? (report ? `report:${report.id}` : null), settings),
                "_blank",
                "noopener"
              )
            }
          >
            <Printer className="size-3.5" aria-hidden />
            Print or save as PDF…
          </DropdownMenuItem>
          {onExport ? (
            <>
              <DropdownMenuItem className="rounded-sm" data-testid="gantt-export-xlsx" onClick={() => onExport("xlsx", active?.name ?? report?.name ?? null)}>
                <FileSpreadsheet className="size-3.5" aria-hidden />
                Export table to Excel
              </DropdownMenuItem>
              <DropdownMenuItem className="rounded-sm" data-testid="gantt-export-csv" onClick={() => onExport("csv", active?.name ?? report?.name ?? null)}>
                <FileText className="size-3.5" aria-hidden />
                Export table as CSV
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {notice ? (
        <span className="text-muted-foreground text-xs" role="status" data-testid="gantt-view-notice">
          {notice}
        </span>
      ) : null}

      <Dialog open={dialog?.kind === "save"} onOpenChange={(o) => (o ? undefined : setDialog(null))}>
        <DialogContent className="rounded-sm sm:max-w-md" data-testid="gantt-view-save-dialog">
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              submitSave();
            }}
          >
            <DialogHeader>
              <DialogTitle>Save this view</DialogTitle>
              <DialogDescription>
                Keeps the filter, columns, zoom, date window and the baseline and critical-path
                settings you have now.
              </DialogDescription>
            </DialogHeader>
            <label className="grid gap-1 text-sm">
              View name
              <input
                type="text"
                aria-label="View name"
                autoFocus
                required
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Site meeting · next 3 weeks"
                className="border-input bg-background h-8 rounded-sm border px-2 text-sm"
              />
            </label>
            <label
              className={cn("flex items-start gap-2 text-sm", !canShare && "text-muted-foreground")}
            >
              <input
                type="checkbox"
                className="mt-0.5"
                aria-label="Share with the project team"
                checked={shared}
                disabled={!canShare}
                onChange={(e) => setShared(e.target.checked)}
              />
              <span>
                Share with the project team
                <span className="text-muted-foreground block text-xs">
                  {canShare
                    ? "Everyone on this project can pick it. Only schedule editors can change it."
                    : "Sharing needs permission to edit the schedule. This view will be yours only."}
                </span>
              </span>
            </label>
            {error ? (
              <p className="text-destructive text-sm" role="alert">
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="button" size="sm" variant="outline" className="rounded-sm" onClick={() => setDialog(null)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" className="rounded-sm" disabled={pending || !name.trim()}>
                Save view
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog?.kind === "rename"} onOpenChange={(o) => (o ? undefined : setDialog(null))}>
        <DialogContent className="rounded-sm sm:max-w-md" data-testid="gantt-view-rename-dialog">
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (dialog?.kind === "rename") submitRename(dialog.view);
            }}
          >
            <DialogHeader>
              <DialogTitle>Rename view</DialogTitle>
              <DialogDescription>
                {dialog?.kind === "rename" && dialog.view.shared
                  ? "The team sees the new name too."
                  : "Only you see this view."}
              </DialogDescription>
            </DialogHeader>
            <input
              type="text"
              aria-label="View name"
              autoFocus
              required
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="border-input bg-background h-8 rounded-sm border px-2 text-sm"
            />
            {error ? (
              <p className="text-destructive text-sm" role="alert">
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="button" size="sm" variant="outline" className="rounded-sm" onClick={() => setDialog(null)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" className="rounded-sm" disabled={pending || !name.trim()}>
                Rename
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog?.kind === "delete"} onOpenChange={(o) => (o ? undefined : setDialog(null))}>
        <DialogContent className="rounded-sm sm:max-w-md" data-testid="gantt-view-delete-dialog">
          <DialogHeader>
            <DialogTitle>Delete view?</DialogTitle>
            <DialogDescription>
              {dialog?.kind === "delete"
                ? dialog.view.shared
                  ? `“${dialog.view.name}” is shared, so it goes for the whole team. Tasks and dates are not touched.`
                  : `“${dialog.view.name}” goes from your list. Tasks and dates are not touched.`
                : null}
            </DialogDescription>
          </DialogHeader>
          {error ? (
            <p className="text-destructive text-sm" role="alert">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" size="sm" variant="outline" className="rounded-sm" onClick={() => setDialog(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              className="rounded-sm"
              disabled={pending}
              onClick={() => (dialog?.kind === "delete" ? submitDelete(dialog.view) : undefined)}
            >
              Delete view
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Toolbar button + dialog for the Gantt's fixed date window. */
export function GanttDateWindowButton({
  value,
  onChange,
  disabled,
  format,
}: {
  value: GanttDateWindow;
  onChange: (next: GanttDateWindow) => void;
  disabled?: boolean;
  format: (iso: string) => string;
}) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(value.from ?? "");
  const [to, setTo] = useState(value.to ?? "");
  const set = Boolean(value.from || value.to);
  const bad = Boolean(from && to && from > to);
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant={set ? "default" : "outline"}
        className="rounded-sm"
        disabled={disabled}
        data-testid="gantt-date-window"
        title="Show only part of the programme"
        onClick={() => {
          setFrom(value.from ?? "");
          setTo(value.to ?? "");
          setOpen(true);
        }}
      >
        <CalendarRange className="size-3.5" aria-hidden />
        <span className="hidden max-w-48 truncate sm:inline">{windowLabel(value, format)}</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="rounded-sm sm:max-w-sm" data-testid="gantt-date-window-dialog">
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (bad) return;
              onChange({ from: from || null, to: to || null });
              setOpen(false);
            }}
          >
            <DialogHeader>
              <DialogTitle>Date window</DialogTitle>
              <DialogDescription>
                Show the chart between these dates. Leave one empty to follow the programme.
              </DialogDescription>
            </DialogHeader>
            <div className="grid grid-cols-2 gap-2">
              <label className="grid gap-1 text-sm">
                From
                <input
                  type="date"
                  aria-label="Window from"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                  className="border-input bg-background h-8 rounded-sm border px-2 text-sm"
                />
              </label>
              <label className="grid gap-1 text-sm">
                To
                <input
                  type="date"
                  aria-label="Window to"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  className="border-input bg-background h-8 rounded-sm border px-2 text-sm"
                />
              </label>
            </div>
            {bad ? (
              <p className="text-destructive text-sm" role="alert">
                The window must end on or after it starts.
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="rounded-sm"
                onClick={() => {
                  onChange({ from: null, to: null });
                  setOpen(false);
                }}
              >
                Show all dates
              </Button>
              <Button type="submit" size="sm" className="rounded-sm" disabled={bad}>
                Apply
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
