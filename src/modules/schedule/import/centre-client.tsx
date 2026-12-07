"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronDown,
  ChevronRight,
  FileUp,
  History,
} from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { Button } from "@/components/ui/button";
import {
  densePadClass,
  floatSurfaceClass,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { usePendingAction } from "@/hooks/use-pending-action";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  CENTRE_ACCEPT,
  CENTRE_FORMAT_BADGES,
  type FormatCapability,
} from "@/modules/schedule/import/centre-formats";
import {
  exportScheduleXmlAction,
  scheduleImportStateAction,
} from "@/modules/schedule/import/actions";
import type { ImportUpdateInfo } from "@/modules/schedule/import/actions";
import { ScheduleImportBar } from "@/modules/schedule/import/wizard";
import type {
  ScheduleCalendar,
  ScheduleResource,
} from "@/modules/schedule/import/store";
import { PmtuControls } from "@/modules/schedule/pmtu/pmtu-controls";
import type { ProjectCheck } from "@/modules/schedule/import/project-check";
import { ProjectCheckNote } from "@/modules/schedule/import/project-check-note";

export type CentreProjectOption = {
  id: string;
  name: string;
  code: string;
};

export type CentreHistoryRow = {
  id: string;
  project_id: string;
  project_label: string;
  filename: string;
  format: string;
  mode: string | null;
  created_at: string;
  created_by_name: string;
  created_count: number;
  undone: boolean;
  /** False when the project was soft-deleted — do not link (404). */
  project_alive: boolean;
};

type LastImport = {
  id: string;
  filename: string;
  created_at: string;
  created_count: number;
  created_by_name: string;
};

type Target = "new" | string;

const NEW_TARGET = "new";

function capabilityClass(cap: FormatCapability) {
  if (cap === "full") {
    return "border-emerald-600/40 bg-emerald-600/10 text-emerald-800 dark:text-emerald-300";
  }
  if (cap === "partial") {
    return "border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200";
  }
  return "border-border bg-muted/40 text-muted-foreground";
}

function FormatBadge({
  label,
  extensions,
  importCap,
  exportCap,
  note,
  mppReady,
}: {
  label: string;
  extensions: string;
  importCap: FormatCapability;
  exportCap: FormatCapability;
  note?: string;
  mppReady?: boolean;
}) {
  const importLabel =
    importCap === "full" && label === "MPP" && mppReady === false
      ? "gated"
      : importCap;
  return (
    <li
      className={cn(
        "border-border flex flex-col gap-1 border px-3 py-2 text-xs",
        floatSurfaceClass
      )}
      title={note}
    >
      <span className="font-heading text-foreground text-sm font-semibold">
        {label}{" "}
        <span className="text-muted-foreground font-normal">{extensions}</span>
      </span>
      <span className="flex flex-wrap gap-1.5">
        <span
          className={cn(
            "inline-flex border px-1.5 py-0.5 font-medium uppercase tracking-wide",
            capabilityClass(
              importLabel === "gated" ? "partial" : (importCap as FormatCapability)
            )
          )}
        >
          Import · {importLabel}
        </span>
        <span
          className={cn(
            "inline-flex border px-1.5 py-0.5 font-medium uppercase tracking-wide",
            capabilityClass(exportCap)
          )}
        >
          Export · {exportCap}
        </span>
      </span>
      {note ? (
        <span className="text-muted-foreground text-[0.7rem] leading-snug">
          {note}
        </span>
      ) : null}
    </li>
  );
}

export function ImportExportCentreClient({
  projects,
  importableProjectIds,
  exportableProjectIds,
  manageableProjectIds,
  history,
  canImport,
  canExport,
  mppReady,
  mppDetail,
}: {
  projects: CentreProjectOption[];
  importableProjectIds: string[];
  exportableProjectIds: string[];
  manageableProjectIds: string[];
  history: CentreHistoryRow[];
  canImport: boolean;
  canExport: boolean;
  mppReady: boolean;
  mppDetail: string;
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [target, setTarget] = useState<Target>("");
  const [drag, setDrag] = useState(false);
  const [seedFile, setSeedFile] = useState<File | null>(null);
  const [seedKey, setSeedKey] = useState(0);
  const [autoOpen, setAutoOpen] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [showHistory, setShowHistory] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [projectCheck, setProjectCheck] = useState<ProjectCheck | null>(null);
  const [pending, start] = usePendingAction();
  const [barLoading, setBarLoading] = useState(false);
  const [barError, setBarError] = useState<string | null>(null);
  const [last, setLast] = useState<LastImport | null>(null);
  const [calendars, setCalendars] = useState<ScheduleCalendar[]>([]);
  const [resources, setResources] = useState<ScheduleResource[]>([]);
  const [updates, setUpdates] = useState<ImportUpdateInfo | null>(null);

  const projectId = target && target !== NEW_TARGET ? target : null;
  const createFlow = target === NEW_TARGET;
  const ready = Boolean(target);
  const canImportTarget =
    canImport &&
    (createFlow ||
      (projectId != null && importableProjectIds.includes(projectId)));
  const canExportTarget =
    Boolean(projectId) && exportableProjectIds.includes(projectId!);
  const canManageTarget =
    Boolean(projectId) && manageableProjectIds.includes(projectId!);

  useEffect(() => {
    if (!projectId) {
      setLast(null);
      setCalendars([]);
      setResources([]);
      setUpdates(null);
      setBarError(null);
      setBarLoading(false);
      return;
    }
    let cancelled = false;
    setBarLoading(true);
    setBarError(null);
    start(async () => {
      try {
        const s = await scheduleImportStateAction(projectId);
        if (cancelled) return;
        setLast(s.lastImport);
        setCalendars(s.calendars);
        setResources(s.resources);
        setUpdates(s.updates);
        setBarLoading(false);
      } catch {
        if (cancelled) return;
        setBarError("Could not load schedule import state for this project.");
        setBarLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [projectId, start]);

  function queueFile(file: File) {
    setError(null);
    setNotice(null);
    if (!target) {
      setSeedFile(file);
      setError("Choose a project (or “New project”) then the import wizard opens.");
      return;
    }
    if (!canImport) {
      setError("You do not have permission to import schedules.");
      return;
    }
    if (
      target &&
      target !== NEW_TARGET &&
      !importableProjectIds.includes(target)
    ) {
      setError("You can view this project but cannot import into it.");
      return;
    }
    setSeedFile(file);
    setSeedKey((k) => k + 1);
    setAutoOpen(false);
  }

  function openWizardEmpty() {
    setError(null);
    if (!target) {
      setError("Choose a project (or “New project”) first.");
      return;
    }
    if (!canImport) {
      setError("You do not have permission to import schedules.");
      return;
    }
    if (target !== NEW_TARGET && !importableProjectIds.includes(target)) {
      setError("You can view this project but cannot import into it.");
      return;
    }
    setSeedFile(null);
    setSeedKey((k) => k + 1);
    setAutoOpen(true);
  }

  function runExport() {
    if (!projectId) {
      setError("Select an existing project to export MSPDI.");
      return;
    }
    if (!canExport || !exportableProjectIds.includes(projectId)) {
      setError("You do not have permission to export schedules.");
      return;
    }
    start(async () => {
      setProjectCheck(null);
      const res = await exportScheduleXmlAction(projectId);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setProjectCheck(res.projectCheck);
      const blob = new Blob([res.xml], { type: "text/xml;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = res.filename;
      a.click();
      URL.revokeObjectURL(a.href);
      setNotice(`Exported ${res.filename}`);
      setError(null);
    });
  }

  return (
    <div className="space-y-6" data-testid="import-export-centre">
      <section className="space-y-3" aria-labelledby="centre-formats">
        <h2
          id="centre-formats"
          className="text-muted-foreground text-xs font-semibold tracking-wide uppercase"
        >
          Supported formats
        </h2>
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {CENTRE_FORMAT_BADGES.map((f) => (
            <FormatBadge
              key={f.id}
              label={f.label}
              extensions={f.extensions}
              importCap={f.import}
              exportCap={f.export}
              note={
                ["mpp", "mpx", "mpt", "asta", "phoenix", "ganttproject", "planner"].includes(
                  f.id
                ) && !mppReady
                  ? `MPXJ sidecar not ready — ${mppDetail}`
                  : f.id === "xer" && f.export === "partial" && !mppReady
                    ? `${f.note ?? "XER"} (export needs JRE)`
                    : f.note
              }
              mppReady={
                ["mpp", "mpx", "mpt", "asta", "phoenix", "ganttproject", "planner"].includes(
                  f.id
                )
                  ? mppReady
                  : undefined
              }
            />
          ))}
        </ul>
        <p className="text-muted-foreground text-xs">
          Native <code className="text-foreground">.pmtu</code> is schedule-only
          v1 (ZIP + manifest + checksums). MSPDI / XER remain available from the
          project Schedule bar (no native .mpp write).
        </p>
      </section>

      <section
        className={cn("space-y-4", floatSurfaceClass, densePadClass)}
        aria-labelledby="centre-actions"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2
              id="centre-actions"
              className="font-heading text-foreground text-base font-semibold"
            >
              Import &amp; export
            </h2>
            <p className="text-muted-foreground mt-1 text-sm">
              Same schedule wizard as Project → Schedule — choose a target, then
              drop a file or export MSPDI.
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="rounded-md"
            onClick={() => setShowDetails((v) => !v)}
            aria-expanded={showDetails}
          >
            {showDetails ? (
              <ChevronDown className="size-4" aria-hidden />
            ) : (
              <ChevronRight className="size-4" aria-hidden />
            )}
            How it works
          </Button>
        </div>

        {showDetails ? (
          <div className="border-border bg-muted/30 space-y-2 border p-3 text-xs leading-relaxed">
            <p>
              Detect → parse → preview → acknowledge unsupported fields → apply
              through <code>applyCanonical</code>. Modes: append, match by
              task ID then WBS (a new version of a schedule already loaded),
              replace (typed confirm).
            </p>
            <p className="text-muted-foreground">
              Default caps: 50,000 tasks / 100&nbsp;MB. .mpp converts via the pinned
              MPXJ jar, then the MSPDI wizard — not a second mapper.
            </p>
          </div>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <div className="space-y-1.5">
            <Label htmlFor="centre-project">Project</Label>
            <Select
              id="centre-project"
              data-testid="centre-project-select"
              value={target}
              onChange={(e) => {
                const next = e.target.value as Target;
                setTarget(next);
                setError(null);
                setNotice(null);
                setAutoOpen(false);
                // Keep a pending drop until a target is chosen; remount bar to seed it.
                if (seedFile && next) setSeedKey((k) => k + 1);
                else if (!seedFile) setSeedFile(null);
              }}
            >
              <option value="">Select project…</option>
              {canImport ? (
                <option value={NEW_TARGET}>New project from import…</option>
              ) : null}
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code ? `${p.code} · ${p.name}` : p.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-wrap gap-2">
            {canImport ? (
              <Button
                type="button"
                size="sm"
                className="rounded-md"
                disabled={!ready || !canImportTarget || pending}
                onClick={openWizardEmpty}
                data-testid="centre-open-import"
              >
                <FileUp className="size-4" aria-hidden />
                Open import wizard
              </Button>
            ) : null}
            {canExport ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="rounded-md"
                disabled={!canExportTarget || pending}
                onClick={runExport}
                data-testid="centre-export-mspdi"
              >
                <ArrowUpFromLine className="size-4" aria-hidden />
                Export MSPDI
              </Button>
            ) : null}
            <PmtuControls
              projectId={projectId}
              canExport={canExport && canExportTarget}
              canImport={canImport}
              allowUpdate={Boolean(projectId)}
            />
            {projectId ? (
              <Link
                href={`/projects/${projectId}/schedule`}
                className="text-muted-foreground hover:text-foreground inline-flex h-7 items-center px-2.5 text-[0.8rem]"
              >
                Open schedule
              </Link>
            ) : null}
          </div>
        </div>

        {error ? (
          <p className="text-destructive text-sm" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="text-xs" role="status">
            {notice}
          </p>
        ) : null}
        {projectCheck ? <ProjectCheckNote check={projectCheck} /> : null}

        {canImport ? (
          <div
            data-testid="centre-dropzone"
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              const f = e.dataTransfer.files[0];
              if (f) queueFile(f);
            }}
            className={cn(
              "grid min-h-36 place-items-center border-2 border-dashed p-6 text-center text-sm transition-colors",
              drag ? "border-primary bg-muted/40" : "border-border"
            )}
          >
            <div className="space-y-2">
              <ArrowDownToLine
                className="text-muted-foreground mx-auto size-6"
                aria-hidden
              />
              <p>Drag and drop a schedule file here</p>
              <p className="text-muted-foreground text-xs">
                MS Project XML, .mpp, CSV / Excel, or Primavera .xer — opens the
                existing import wizard for the project above.
              </p>
              <Input
                ref={fileRef}
                type="file"
                accept={CENTRE_ACCEPT}
                aria-label="Schedule file for import centre"
                className="rounded-md"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) queueFile(f);
                  e.target.value = "";
                }}
              />
            </div>
          </div>
        ) : (
          <EmptyState
            title="Import not available"
            description="Your role can view or export schedules here, but not import. Ask an admin for schedule manage access."
            className="py-10"
          />
        )}

        {!ready && seedFile ? (
          <p className="text-muted-foreground text-xs" role="status">
            File ready: <strong className="text-foreground">{seedFile.name}</strong>
            . Select a project to continue.
          </p>
        ) : null}

        {ready && (canImportTarget || canExportTarget) ? (
          <div className="border-border space-y-3 border-t pt-4">
            <h3 className="font-heading text-sm font-semibold">
              {createFlow
                ? "New project import"
                : "Schedule tools (this project)"}
            </h3>
            {barLoading && projectId ? (
              <div className="space-y-2" aria-busy="true">
                <Skeleton className="h-8 w-48" />
                <Skeleton className="h-20 w-full" />
              </div>
            ) : barError ? (
              <ErrorState
                title="Could not load import bar"
                description={barError}
                onRetry={() => router.refresh()}
                className="py-8"
              />
            ) : (
              <ScheduleImportBar
                key={`${target}-${seedKey}`}
                projectId={projectId}
                canImport={canImportTarget}
                canExport={canExportTarget}
                canManage={canManageTarget}
                initialLast={last}
                initialCalendars={calendars}
                initialResources={resources}
                initialUpdates={updates}
                seedFile={canImportTarget ? seedFile : null}
                autoOpen={canImportTarget && autoOpen && !seedFile}
                onSeedFileConsumed={() => setSeedFile(null)}
              />
            )}
          </div>
        ) : null}

        {ready && canImport && !canImportTarget && projectId ? (
          <EmptyState
            title="Import not allowed on this project"
            description="You can export or open the schedule, but schedule.import or project ACL blocks writes here."
            className="py-8"
          />
        ) : null}

        {!canImport && canExport && projectId ? (
          <p className="text-muted-foreground text-xs">
            Use Export MSPDI above. Full schedule tools live on{" "}
            <Link
              className="text-foreground underline-offset-2 hover:underline"
              href={`/projects/${projectId}/schedule`}
            >
              the project schedule
            </Link>
            .
          </p>
        ) : null}
      </section>

      <section className="space-y-3" aria-labelledby="centre-history">
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground flex items-center gap-2 text-xs font-semibold tracking-wide uppercase"
          onClick={() => setShowHistory((v) => !v)}
          aria-expanded={showHistory}
          id="centre-history"
        >
          {showHistory ? (
            <ChevronDown className="size-3.5" aria-hidden />
          ) : (
            <ChevronRight className="size-3.5" aria-hidden />
          )}
          <History className="size-3.5" aria-hidden />
          Recent imports
        </button>
        {showHistory ? (
          history.length === 0 ? (
            <EmptyState
              title="No imports yet"
              description="Applied schedule imports appear here from schedule_import_batches across projects you can see."
              className="py-10"
            />
          ) : (
            <div
              className={cn("overflow-x-auto", floatSurfaceClass)}
              data-testid="centre-history-table"
            >
              <table className="w-full min-w-[40rem] text-left text-sm">
                <thead className="border-border bg-muted/40 border-b text-xs tracking-wide uppercase">
                  <tr>
                    <th className="px-3 py-2 font-medium">When</th>
                    <th className="px-3 py-2 font-medium">Project</th>
                    <th className="px-3 py-2 font-medium">File</th>
                    <th className="px-3 py-2 font-medium">Format</th>
                    <th className="px-3 py-2 font-medium">Mode</th>
                    <th className="px-3 py-2 font-medium">Tasks</th>
                    <th className="px-3 py-2 font-medium">By</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((row) => (
                    <tr
                      key={row.id}
                      className={cn(
                        "border-border border-b last:border-0",
                        row.undone && "text-muted-foreground line-through"
                      )}
                    >
                      <td className="px-3 py-2 whitespace-nowrap">
                        {formatDate(row.created_at)}
                      </td>
                      <td className="px-3 py-2">
                        {row.project_alive ? (
                          <Link
                            className="hover:underline"
                            href={`/projects/${row.project_id}/schedule`}
                          >
                            {row.project_label}
                          </Link>
                        ) : (
                          <span title="Project was deleted">
                            {row.project_label} (deleted)
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2">{row.filename}</td>
                      <td className="px-3 py-2 font-mono text-xs">
                        {row.format}
                      </td>
                      <td className="px-3 py-2">{row.mode ?? "—"}</td>
                      <td className="px-3 py-2">{row.created_count}</td>
                      <td className="px-3 py-2">{row.created_by_name}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}
      </section>
    </div>
  );
}
