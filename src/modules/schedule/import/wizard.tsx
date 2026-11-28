"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

import { LoadProgressDialog } from "@/components/load-progress-dialog";
import { ProgressFill } from "@/components/progress-fill";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  applyScheduleImportAction,
  createProjectFromImportAction,
  exportScheduleXmlAction,
  previewScheduleImportAction,
  remapSchedulePreviewAction,
  scheduleImportStateAction,
  undoScheduleImportAction,
  updateScheduleCalendarAction,
  updateScheduleResourceAction,
} from "@/modules/schedule/import/actions";
import {
  EXPORT_STAYS_IN_PMTU,
  REPLACE_CONFIRM_TEXT,
  type CsvRemap,
  type CsvRemapKey,
  type ImportMode,
} from "@/modules/schedule/import/types";
import { outlineCodesFromLevels } from "@/modules/tasks/wbs";
import type {
  ScheduleCalendar,
  ScheduleResource,
} from "@/modules/schedule/import/store";

type Preview = Extract<
  Awaited<ReturnType<typeof previewScheduleImportAction>>,
  { ok: true }
>["preview"];

type LastImport = {
  id: string;
  filename: string;
  created_at: string;
  created_count: number;
  created_by_name: string;
};

const STEPS = ["File", "Mapping", "Preview", "Summary"] as const;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
type LoadPhase = "convert" | "parse" | "preview" | "apply";
type ImportLoad = {
  open: boolean;
  phase: LoadPhase;
  pct: number;
  status: string;
  canCancel: boolean;
};
const LOAD_CAP: Record<LoadPhase, number> = {
  convert: 22,
  parse: 68,
  preview: 92,
  apply: 99,
};
const LOAD_STATUS: Record<LoadPhase, string> = {
  convert: "Converting .mpp…",
  parse: "Parsing schedule…",
  preview: "Building preview…",
  apply: "Applying schedule…",
};
const MODE_LABEL: Record<ImportMode, string> = {
  append: "Append (add as new tasks)",
  match: "Match by WBS / UID (update in place)",
  replace: "Replace schedule (typed confirm + backup)",
};

export function NewProjectImport({
  canManage = true,
}: {
  canManage?: boolean;
}) {
  return (
    <ScheduleImportBar
      projectId={null}
      canManage={canManage}
      initialLast={null}
      initialCalendars={[]}
      initialResources={[]}
    />
  );
}

export function ScheduleImportBar({
  projectId,
  canManage,
  initialLast,
  initialCalendars,
  initialResources,
}: {
  projectId: string | null;
  canManage: boolean;
  initialLast: LastImport | null;
  initialCalendars: ScheduleCalendar[];
  initialResources: ScheduleResource[];
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const csvRemapRef = useRef<CsvRemap>({});
  const previewRef = useRef<Preview | null>(null);
  const remapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [drag, setDrag] = useState(false);
  const [ackUnsupported, setAckUnsupported] = useState(false);
  const [last, setLast] = useState(initialLast);
  const [calendars, setCalendars] = useState(initialCalendars);
  const [resources, setResources] = useState(initialResources);
  const [mode, setMode] = useState<ImportMode>("append");
  const [assignOutline, setAssignOutline] = useState(true);
  const [replaceConfirm, setReplaceConfirm] = useState("");
  const [csvRemap, setCsvRemap] = useState<CsvRemap>({});
  const [exportOpen, setExportOpen] = useState(false);
  const [exportStays, setExportStays] = useState<string[]>([
    ...EXPORT_STAYS_IN_PMTU,
  ]);
  const [load, setLoad] = useState<ImportLoad>({
    open: false,
    phase: "parse",
    pct: 0,
    status: "",
    canCancel: true,
  });
  const cancelledRef = useRef(false);
  const createFlow = !projectId;
  const csvLike = preview?.format === "csv" || preview?.format === "excel";
  const fileHasNoWbs = Boolean(preview && !preview.hasFileWbs);
  const previewOutline =
    preview && fileHasNoWbs && assignOutline
      ? outlineCodesFromLevels(preview.tasks)
      : null;

  useEffect(() => {
    if (!load.open) return;
    const tick = window.setInterval(() => {
      setLoad((cur) => {
        if (!cur.open) return cur;
        const cap = LOAD_CAP[cur.phase];
        if (cur.pct >= cap) return cur;
        return { ...cur, pct: Math.min(cap, cur.pct + 4) };
      });
    }, 180);
    return () => window.clearInterval(tick);
  }, [load.open, load.phase]);

  useEffect(() => {
    if (!load.open || load.phase !== "convert") return;
    const t = window.setTimeout(() => {
      setLoad((cur) =>
        cur.open && cur.phase === "convert"
          ? {
              ...cur,
              phase: "parse",
              pct: Math.max(cur.pct, 24),
              status: LOAD_STATUS.parse,
            }
          : cur
      );
    }, 700);
    return () => window.clearTimeout(t);
  }, [load.open, load.phase]);

  function resetWizard() {
    setStep(0);
    setPreview(null);
    setError(null);
    setAckUnsupported(false);
    setMode("append");
    setAssignOutline(true);
    setReplaceConfirm("");
    setCsvRemap({});
    csvRemapRef.current = {};
    previewRef.current = null;
    cancelledRef.current = true;
    setLoad({
      open: false,
      phase: "parse",
      pct: 0,
      status: "",
      canCancel: true,
    });
    if (remapTimer.current) clearTimeout(remapTimer.current);
    if (fileRef.current) fileRef.current.value = "";
  }

  function beginLoad(phase: LoadPhase, canCancel: boolean) {
    cancelledRef.current = false;
    setLoad({
      open: true,
      phase,
      pct: 4,
      status: LOAD_STATUS[phase],
      canCancel,
    });
  }

  function cancelLoad() {
    if (!load.canCancel) return;
    cancelledRef.current = true;
    setLoad({
      open: false,
      phase: "parse",
      pct: 0,
      status: "",
      canCancel: true,
    });
  }

  function onFile(file: File) {
    const fd = new FormData();
    if (projectId) fd.set("project_id", projectId);
    fd.set("file", file);
    const mpp = /\.mpp$/i.test(file.name);
    setOpen(true);
    beginLoad(mpp ? "convert" : "parse", true);
    start(async () => {
      const res = await previewScheduleImportAction(fd);
      if (cancelledRef.current) return;
      if (!res.ok) {
        setLoad({
          open: false,
          phase: "parse",
          pct: 0,
          status: "",
          canCancel: true,
        });
        setError(res.error);
        setPreview(null);
        return;
      }
      const n = res.preview.tasks.length;
      setLoad({
        open: true,
        phase: "preview",
        pct: 96,
        status: `Parsed ${n} of ${n} tasks`,
        canCancel: true,
      });
      setError(null);
      setPreview(res.preview);
      previewRef.current = res.preview;
      const detected = res.preview.csvRemap ?? {};
      csvRemapRef.current = detected;
      setCsvRemap(detected);
      setStep(1);
      await new Promise((r) => setTimeout(r, 280));
      if (cancelledRef.current) return;
      setLoad({
        open: false,
        phase: "preview",
        pct: 100,
        status: `Parsed ${n} of ${n} tasks`,
        canCancel: true,
      });
    });
  }

  function applyRemap(key: CsvRemapKey, header: string) {
    const next: CsvRemap = { ...csvRemapRef.current };
    if (header) next[key] = header;
    else delete next[key];
    csvRemapRef.current = next;
    setCsvRemap(next);
    const current = previewRef.current;
    if (!current) return;
    if (remapTimer.current) clearTimeout(remapTimer.current);
    remapTimer.current = setTimeout(() => {
      const snap = previewRef.current;
      if (!snap) return;
      const remap = { ...csvRemapRef.current };
      start(async () => {
        const res = await remapSchedulePreviewAction({
          filename: snap.filename,
          payloadB64: snap.payloadB64,
          csvRemap: remap,
          projectId,
        });
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setError(null);
        setPreview(res.preview);
        previewRef.current = res.preview;
      });
    }, 250);
  }

  function runExport() {
    if (!projectId) return;
    const id = projectId;
    start(async () => {
      const res = await exportScheduleXmlAction(id);
      if (!res.ok) {
        setError(res.error);
        setExportOpen(false);
        return;
      }
      const blob = new Blob([res.xml], { type: "text/xml;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = res.filename;
      a.click();
      URL.revokeObjectURL(a.href);
      setNotice(
        `Exported ${res.filename} (UIDs reuse import_uid when present)`
      );
      setExportOpen(false);
    });
  }

  function refreshState(createdId?: string) {
    const id = createdId ?? projectId;
    if (!id) {
      router.refresh();
      return;
    }
    start(async () => {
      const s = await scheduleImportStateAction(id);
      setLast(s.lastImport);
      setCalendars(s.calendars);
      setResources(s.resources);
      router.refresh();
      window.dispatchEvent(
        new CustomEvent("pm-tu:gantt-refresh", { detail: { projectId: id } })
      );
    });
  }

  return (
    <div className="space-y-3" data-msp-import>
      <div className="flex flex-wrap items-center gap-2">
        {canManage ? (
          <Button
            type="button"
            size="sm"
            className="rounded-none"
            data-projects-new-import={createFlow ? "true" : undefined}
            onClick={() => {
              resetWizard();
              setOpen(true);
            }}
          >
            {createFlow ? "Import schedule" : "Import schedule"}
          </Button>
        ) : null}
        {projectId ? (
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="rounded-none"
              data-msp-export
              disabled={pending}
              onClick={() => {
                setExportOpen(true);
                setExportStays([...EXPORT_STAYS_IN_PMTU]);
              }}
            >
              Export XML
            </Button>
            {canManage && last ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="rounded-none"
                data-msp-undo
                disabled={pending}
                onClick={() => {
                  const id = projectId;
                  start(async () => {
                    const res = await undoScheduleImportAction(id);
                    if (!res.ok) {
                      setError(res.error);
                      return;
                    }
                    setNotice(
                      `Undid import of ${res.filename} (${res.deleted} tasks)`
                    );
                    refreshState();
                  });
                }}
              >
                Undo last import
              </Button>
            ) : null}
          </>
        ) : null}
        {last ? (
          <span className="text-muted-foreground text-xs">
            Last import: {last.filename} · {last.created_count} tasks
          </span>
        ) : null}
      </div>
      {error ? <p className="text-destructive text-sm">{error}</p> : null}
      {notice ? (
        <p role="status" className="text-xs">
          {notice}
        </p>
      ) : null}

      {calendars.length || resources.length ? (
        <CalendarsResources
          calendars={calendars}
          resources={resources}
          canManage={canManage}
          pending={pending}
          onCalendar={(id, weekdays) =>
            start(async () => {
              const res = await updateScheduleCalendarAction({
                calendarId: id,
                weekdays,
              });
              if (res.ok) {
                setCalendars((list) =>
                  list.map((c) => (c.id === id ? res.calendar : c))
                );
                router.refresh();
              }
            })
          }
          onResource={(id, name) =>
            start(async () => {
              const res = await updateScheduleResourceAction({
                resourceId: id,
                name,
              });
              if (res.ok) {
                setResources((list) =>
                  list.map((r) => (r.id === id ? res.resource : r))
                );
              }
            })
          }
        />
      ) : null}

      <Dialog
        open={open}
        modal="trap-focus"
        onOpenChange={(v) => {
          if (!v && load.open && !load.canCancel) return;
          setOpen(v);
          if (!v) resetWizard();
        }}
      >
        <DialogContent
          scrollable
          className="panel-float border-border bg-card/95 w-[min(56rem,100%)] max-w-none rounded-none shadow-[0_8px_32px_rgba(24,24,27,0.2)] backdrop-blur-[20px] sm:max-w-none"
          data-msp-wizard
          data-testid="msp-import-wizard"
          data-msp-display-name={preview?.name || undefined}
        >
          <DialogHeader>
            <DialogTitle>
              {preview?.name
                ? createFlow
                  ? `Import ${preview.name} as a new project`
                  : `Import ${preview.name}`
                : createFlow
                  ? "Import schedule as a new project"
                  : "Import schedule"}
            </DialogTitle>
            <DialogDescription>
              Microsoft Project XML, native .mpp (Java MPXJ sidecar → XML), CSV
              / Excel, or Primavera XER. Default mode is append.
              {createFlow
                ? " Apply creates a blank project and loads the programme."
                : " Match updates by WBS/UID; replace needs typed REPLACE and a backup."}
            </DialogDescription>
          </DialogHeader>
          <DialogBody data-msp-wizard-body>
            <ol className="flex flex-wrap gap-2 text-xs">
              {STEPS.map((label, i) => (
                <li
                  key={label}
                  className={
                    i === step ? "font-semibold" : "text-muted-foreground"
                  }
                >
                  {i + 1}. {label}
                </li>
              ))}
            </ol>
            {error ? <p className="text-destructive text-sm">{error}</p> : null}

            {step === 0 ? (
              <div
                data-msp-drop
                onDragOver={(e) => {
                  e.preventDefault();
                  setDrag(true);
                }}
                onDragLeave={() => setDrag(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDrag(false);
                  const f = e.dataTransfer.files[0];
                  if (f) onFile(f);
                }}
                className={`grid min-h-40 place-items-center border-2 border-dashed p-6 text-center text-sm ${
                  drag ? "border-primary bg-muted/40" : "border-border"
                }`}
              >
                <div className="space-y-2">
                  <p>Drag and drop a schedule file here</p>
                  <p className="text-muted-foreground text-xs">
                    MS Project XML, native .mpp, CSV / Excel (.xlsx), or
                    Primavera .xer. .mpp is converted with the pinned Java MPXJ
                    sidecar, then this wizard.
                  </p>
                  <Input
                    ref={fileRef}
                    type="file"
                    accept=".xml,.csv,.xlsx,.xer,.mpp,text/xml,application/xml,text/csv"
                    aria-label="Schedule file"
                    className="rounded-none"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) onFile(f);
                    }}
                  />
                </div>
              </div>
            ) : null}

            {step === 1 && preview ? (
              <div className="space-y-2" data-msp-mapping>
                <p className="text-sm">
                  Source fields from{" "}
                  {preview.name ? (
                    <>
                      <strong data-msp-display-name>{preview.name}</strong>
                      {" · "}
                    </>
                  ) : null}
                  <span className="text-muted-foreground">
                    {preview.filename}
                  </span>{" "}
                  ({preview.format}) map as follows.
                </p>
                {!createFlow ? (
                  <ModePicker mode={mode} onChange={setMode} />
                ) : (
                  <p
                    className="text-muted-foreground text-xs"
                    data-import-mode="append"
                  >
                    Mode: append — the programme is applied to a new project.
                  </p>
                )}
                {csvLike ? (
                  <p className="text-muted-foreground text-xs">
                    Contractor headers rarely match. Pick a source column for
                    each PM-TU field — the preview re-parses without
                    re-uploading.
                  </p>
                ) : null}
                <table
                  className="w-full text-left text-xs"
                  data-csv-remap={csvLike ? "true" : undefined}
                >
                  <thead>
                    <tr className="border-b">
                      <th className="py-1 pr-2">Source</th>
                      <th className="py-1">PM-TU</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.mapping.map((m) => (
                      <tr key={m.remapKey ?? m.source} className="border-b">
                        <td className="py-1 pr-2">
                          {m.remappable &&
                          csvLike &&
                          preview.csvHeaders?.length ? (
                            <select
                              aria-label={`Map ${m.target}`}
                              data-csv-remap={m.remapKey}
                              className="border-input bg-background h-7 w-full rounded-none border px-1 font-mono"
                              value={
                                (m.remapKey ? csvRemap[m.remapKey] : "") ?? ""
                              }
                              onChange={(e) => {
                                if (m.remapKey)
                                  applyRemap(m.remapKey, e.target.value);
                              }}
                            >
                              <option value="">(not mapped)</option>
                              {preview.csvHeaders.map((h) => (
                                <option key={h} value={h}>
                                  {h}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="font-mono">{m.source}</span>
                          )}
                        </td>
                        <td className="py-1">
                          {m.target}
                          {m.required ? " *" : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}

            {step === 2 && preview ? (
              <div className="space-y-3" data-msp-preview>
                {!createFlow ? (
                  <ModePicker mode={mode} onChange={setMode} />
                ) : null}
                {preview.name ? (
                  <p className="text-sm">
                    Project:{" "}
                    <strong data-msp-display-name>{preview.name}</strong>
                  </p>
                ) : (
                  <p className="text-muted-foreground text-sm">
                    This file has no Title or Name — the project will not be
                    renamed.
                  </p>
                )}
                <p className="text-sm">
                  {preview.tasks.length} tasks · {preview.calendars.length}{" "}
                  calendars · {preview.resources.length} resources ·{" "}
                  {preview.assignments} assignments
                  {preview.tasks.length >= 500 ? " · cap 500" : ""}
                </p>
                {preview.calendars.length ? (
                  <ul
                    className="text-muted-foreground text-xs"
                    data-msp-calendar
                  >
                    {preview.calendars.map((c) => (
                      <li key={c.name}>
                        {c.name}: {workingDaysLabel(c.weekdays)}
                        {c.exceptions
                          ? ` · ${c.exceptions} exception${c.exceptions === 1 ? "" : "s"}`
                          : ""}
                      </li>
                    ))}
                  </ul>
                ) : null}
                <div className="max-h-56 overflow-auto border">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="bg-muted sticky top-0 border-b">
                        <th className="p-1">WBS</th>
                        <th className="p-1">Name</th>
                        <th className="p-1">Start</th>
                        <th className="p-1">Finish</th>
                        <th className="p-1">CPM</th>
                        <th className="p-1">%</th>
                        <th className="p-1">Pred</th>
                        <th className="p-1">Cstr</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.tasks.map((t, i) => (
                        <tr key={t.uid} className="border-b">
                          <td className="p-1 tabular-nums">
                            {previewOutline?.[i] || t.wbs || t.outlineLevel}
                          </td>
                          <td
                            className="p-1"
                            style={{ paddingLeft: 4 + t.outlineLevel * 8 }}
                          >
                            {t.summary ? <strong>{t.name}</strong> : t.name}
                            {t.milestone ? " ◆" : ""}
                          </td>
                          <td className="p-1">{t.start ?? "—"}</td>
                          <td className="p-1">{t.finish ?? "—"}</td>
                          <td className="p-1" data-cpm-delta={t.uid}>
                            {t.startShiftDays || t.finishShiftDays
                              ? [
                                  t.startShiftDays
                                    ? `S${t.startShiftDays > 0 ? "+" : ""}${t.startShiftDays}d`
                                    : null,
                                  t.finishShiftDays
                                    ? `F${t.finishShiftDays > 0 ? "+" : ""}${t.finishShiftDays}d`
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(" ")
                              : "same"}
                          </td>
                          <td className="p-1">
                            <ProgressFill
                              value={t.percent}
                              layout="inline"
                              label={`${t.name} progress`}
                              className="gap-1"
                            />
                          </td>
                          <td className="p-1">{t.predecessors || "—"}</td>
                          <td className="p-1">{t.constraint || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {fileHasNoWbs ? (
                  <label
                    className="flex cursor-pointer items-center gap-2 text-sm"
                    data-testid="assign-outline-numbers"
                  >
                    <input
                      type="checkbox"
                      className="accent-primary size-4"
                      checked={assignOutline}
                      onChange={(e) => setAssignOutline(e.target.checked)}
                    />
                    Assign outline numbers (1, 1.1, 1.2.1)
                  </label>
                ) : null}
                {preview.warnings.length ? (
                  <div data-msp-warnings>
                    <h3 className="text-sm font-semibold">Warnings</h3>
                    <ul className="list-disc pl-5 text-xs">
                      {preview.warnings.map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                <div data-msp-unsupported>
                  <h3 className="text-sm font-semibold">
                    Unsupported fields (not imported)
                  </h3>
                  {preview.unsupported.length ? (
                    <ul className="max-h-32 list-disc overflow-auto pl-5 text-xs">
                      {preview.unsupported.map((u) => (
                        <li key={`${u.area}-${u.field}`}>
                          {u.area}.{u.field} ×{u.count}
                          {u.sample ? ` — e.g. ${u.sample}` : ""}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground text-xs">
                      None in this file.
                    </p>
                  )}
                  <h3 className="mt-2 text-sm font-semibold">
                    Recomputed in PM-TU
                  </h3>
                  <ul className="list-disc pl-5 text-xs">
                    {preview.recomputed.map((r) => (
                      <li key={r.field}>
                        {r.field} — {r.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : null}

            {step === 3 && preview ? (
              <div className="space-y-2 text-sm" data-msp-summary>
                {!createFlow ? (
                  <ModePicker mode={mode} onChange={setMode} />
                ) : (
                  <p data-import-mode="append">
                    Mode: <strong>append</strong> on a new project
                    {preview.name ? (
                      <>
                        {" "}
                        named{" "}
                        <strong data-msp-display-name>{preview.name}</strong>
                      </>
                    ) : (
                      " — this file has no Title or Name"
                    )}
                    .
                  </p>
                )}
                <p>
                  Import <strong>{preview.tasks.length}</strong> tasks from{" "}
                  <strong>{preview.filename}</strong>
                  {createFlow
                    ? " and create the project"
                    : " into this project"}
                  . They stay editable on the Gantt (dates, %, predecessors,
                  outline, calendars, resources, baselines).
                </p>
                {fileHasNoWbs ? (
                  <label
                    className="flex cursor-pointer items-center gap-2 text-sm"
                    data-testid="assign-outline-numbers-summary"
                  >
                    <input
                      type="checkbox"
                      className="accent-primary size-4"
                      checked={assignOutline}
                      onChange={(e) => setAssignOutline(e.target.checked)}
                    />
                    Assign outline numbers (1, 1.1, 1.2.1)
                  </label>
                ) : (
                  <p className="text-muted-foreground text-xs">
                    File WBS codes are kept as stored.
                  </p>
                )}
                <p>
                  {preview.unsupported.length} unsupported field
                  {preview.unsupported.length === 1 ? "" : "s"} listed on the
                  previous step will not be written. Nothing is dropped
                  silently. Cap is 500 tasks.
                </p>
                {mode === "replace" && !createFlow ? (
                  <div
                    className="border-destructive/40 space-y-1 border p-3"
                    data-import-replace
                  >
                    <p className="text-destructive text-xs font-semibold">
                      Replace will soft-delete the current programme (except
                      locked / contract tasks), write a JSON backup, then import
                      this file. Type <strong>{REPLACE_CONFIRM_TEXT}</strong> to
                      enable Apply.
                    </p>
                    <Input
                      value={replaceConfirm}
                      onChange={(e) => setReplaceConfirm(e.target.value)}
                      aria-label="Type REPLACE to confirm"
                      placeholder={REPLACE_CONFIRM_TEXT}
                      className="rounded-none"
                      data-import-replace-confirm
                    />
                  </div>
                ) : null}
                {preview.unsupported.length ? (
                  <label className="flex items-start gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={ackUnsupported}
                      onChange={(e) => setAckUnsupported(e.target.checked)}
                      aria-label="Acknowledge unsupported fields"
                    />
                    I understand those fields will not be imported.
                  </label>
                ) : null}
              </div>
            ) : null}
          </DialogBody>

          <DialogFooter className="rounded-none">
            {step > 0 ? (
              <Button
                type="button"
                variant="outline"
                className="rounded-none"
                onClick={() => setStep((s) => s - 1)}
              >
                Back
              </Button>
            ) : null}
            {step > 0 && step < 3 ? (
              <Button
                type="button"
                className="rounded-none"
                disabled={!preview || pending}
                onClick={() => {
                  if (step === 1 && csvLike && preview) {
                    if (remapTimer.current) clearTimeout(remapTimer.current);
                    const snap = previewRef.current ?? preview;
                    const remap = { ...csvRemapRef.current };
                    start(async () => {
                      const res = await remapSchedulePreviewAction({
                        filename: snap.filename,
                        payloadB64: snap.payloadB64,
                        csvRemap: remap,
                        projectId,
                      });
                      if (!res.ok) {
                        setError(res.error);
                        return;
                      }
                      setError(null);
                      setPreview(res.preview);
                      previewRef.current = res.preview;
                      setStep(2);
                    });
                    return;
                  }
                  setStep((s) => s + 1);
                }}
              >
                Next
              </Button>
            ) : null}
            {step === 3 ? (
              <Button
                type="button"
                className="rounded-none"
                data-msp-import-confirm
                disabled={
                  !preview ||
                  pending ||
                  (Boolean(preview.unsupported.length) && !ackUnsupported) ||
                  (mode === "replace" &&
                    !createFlow &&
                    replaceConfirm !== REPLACE_CONFIRM_TEXT) ||
                  (createFlow &&
                    (preview.format === "msp_xml" ||
                      preview.format === "mpp") &&
                    !preview.name)
                }
                onClick={() => {
                  if (!preview) return;
                  beginLoad("apply", false);
                  start(async () => {
                    if (createFlow) {
                      const res = await createProjectFromImportAction({
                        filename: preview.filename,
                        payloadB64: preview.payloadB64,
                        name: preview.name || undefined,
                        csvRemap: csvLike ? csvRemap : undefined,
                        assignOutlineNumbers: fileHasNoWbs && assignOutline,
                      });
                      if (cancelledRef.current) return;
                      if (!res.ok) {
                        setLoad({
                          open: false,
                          phase: "apply",
                          pct: 0,
                          status: "",
                          canCancel: true,
                        });
                        setError(res.error);
                        return;
                      }
                      setLoad({
                        open: false,
                        phase: "apply",
                        pct: 100,
                        status: "",
                        canCancel: true,
                      });
                      setOpen(false);
                      window.location.assign(
                        `/projects/${res.project.id}/schedule`
                      );
                      return;
                    }
                    const res = await applyScheduleImportAction({
                      projectId: projectId!,
                      filename: preview.filename,
                      payloadB64: preview.payloadB64,
                      mode,
                      replaceConfirm:
                        mode === "replace" ? replaceConfirm : undefined,
                      csvRemap: csvLike ? csvRemap : undefined,
                      assignOutlineNumbers: fileHasNoWbs && assignOutline,
                    });
                    if (cancelledRef.current) return;
                    if (!res.ok) {
                      setLoad({
                        open: false,
                        phase: "apply",
                        pct: 0,
                        status: "",
                        canCancel: true,
                      });
                      setError(res.error);
                      return;
                    }
                    setLoad({
                      open: false,
                      phase: "apply",
                      pct: 100,
                      status: "",
                      canCancel: true,
                    });
                    setOpen(false);
                    resetWizard();
                    refreshState();
                  });
                }}
              >
                {createFlow ? "Create project & import" : "Import"}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <LoadProgressDialog
        open={load.open}
        status={load.status || "Importing…"}
        description={
          load.phase === "apply"
            ? "Writing the programme. This window stays until the Gantt is ready."
            : "Stay on this page until the preview is ready."
        }
        pct={load.pct}
        canCancel={load.canCancel}
        onCancel={cancelLoad}
        label="Import progress"
        marker="import"
      />

      <Dialog open={exportOpen} onOpenChange={setExportOpen}>
        <DialogContent className="rounded-none sm:max-w-lg" data-export-confirm>
          <DialogHeader>
            <DialogTitle>Export Microsoft Project XML</DialogTitle>
            <DialogDescription>
              Task UID/ID reuse stored import_uid when it is a unique positive
              integer, so match-by-UID round-trips. Native .mpp write is not
              available (MPXJ has no MPPWriter).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-sm">
            <p className="font-semibold">Stays in PM-TU (not written):</p>
            <ul className="list-disc pl-5 text-xs">
              {exportStays.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </div>
          <DialogFooter className="rounded-none">
            <Button
              type="button"
              variant="outline"
              className="rounded-none"
              onClick={() => setExportOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              className="rounded-none"
              data-export-confirm-go
              disabled={pending}
              onClick={runExport}
            >
              Download XML
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function workingDaysLabel(weekdays: boolean[]) {
  const on = DAYS.filter((_, i) => weekdays[i]);
  return on.length ? on.join(" ") : "no working days";
}

function ModePicker({
  mode,
  onChange,
}: {
  mode: ImportMode;
  onChange: (m: ImportMode) => void;
}) {
  return (
    <fieldset className="space-y-1 border p-3" data-import-mode={mode}>
      <legend className="text-sm font-semibold">Import mode</legend>
      {(Object.keys(MODE_LABEL) as ImportMode[]).map((m) => (
        <label
          key={m}
          className="flex cursor-pointer items-start gap-2 text-xs"
        >
          <input
            type="radio"
            name="import_mode"
            value={m}
            checked={mode === m}
            onChange={() => onChange(m)}
          />
          <span>
            <span className="font-medium">{m}</span>
            {" — "}
            {MODE_LABEL[m]}
            {m === "append" ? " (default)" : ""}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function CalendarsResources({
  calendars,
  resources,
  canManage,
  pending,
  onCalendar,
  onResource,
}: {
  calendars: ScheduleCalendar[];
  resources: ScheduleResource[];
  canManage: boolean;
  pending: boolean;
  onCalendar: (
    id: string,
    weekdays: { day: number; working: boolean }[]
  ) => void;
  onResource: (id: string, name: string) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2" data-msp-editors>
      <section className="space-y-2 border p-3">
        <h3 className="text-sm font-semibold">Working calendars</h3>
        {calendars.map((c) => (
          <div key={c.id} className="space-y-1 text-xs">
            <p>
              {c.name}
              {c.is_project_calendar ? " · project" : ""}
            </p>
            <div className="flex flex-wrap gap-2">
              {DAYS.map((label, day) => {
                const row = c.weekdays.find((d) => d.day === day);
                const on = row?.working ?? false;
                return (
                  <label key={label} className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={!canManage || pending}
                      aria-label={`${c.name} ${label}`}
                      onChange={(e) => {
                        const weekdays = DAYS.map((_, d) => ({
                          day: d,
                          working:
                            d === day
                              ? e.target.checked
                              : (c.weekdays.find((x) => x.day === d)?.working ??
                                false),
                        }));
                        onCalendar(c.id, weekdays);
                      }}
                    />
                    {label}
                  </label>
                );
              })}
            </div>
            {c.exceptions.length ? (
              <p className="text-muted-foreground">
                Exceptions: {c.exceptions.map((e) => e.date).join(", ")}
              </p>
            ) : null}
          </div>
        ))}
      </section>
      <section className="space-y-2 border p-3">
        <h3 className="text-sm font-semibold">Resources</h3>
        {resources.length === 0 ? (
          <p className="text-muted-foreground text-xs">None imported yet.</p>
        ) : (
          <ul className="space-y-1">
            {resources.map((r) => (
              <li key={r.id} className="flex items-center gap-2 text-xs">
                {canManage ? (
                  <Input
                    defaultValue={r.name}
                    aria-label={`Resource ${r.name}`}
                    className="h-7 rounded-none"
                    onBlur={(e) => {
                      const name = e.target.value.trim();
                      if (name && name !== r.name) onResource(r.id, name);
                    }}
                  />
                ) : (
                  <span>{r.name}</span>
                )}
                <span className="text-muted-foreground">{r.type}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
