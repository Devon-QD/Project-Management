"use client";

import { useRouter } from "next/navigation";
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  Download,
  History,
  Undo2,
  Upload,
  Users,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { LoadProgressDialog } from "@/components/load-progress-dialog";
import { ProgressFill } from "@/components/progress-fill";
import { Drawer } from "@/components/drawer";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { usePendingAction } from "@/hooks/use-pending-action";
import { resourcePeaks } from "@/lib/schedule/overallocation";
import { unpackOverallocation, type OverallocWire } from "@/lib/schedule/overallocation-pack";
import { cn } from "@/lib/utils";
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
  exportScheduleXmlAction,
  exportScheduleXerAction,
  scheduleImportStateAction,
  undoScheduleImportAction,
  updateScheduleCalendarAction,
} from "@/modules/schedule/import/actions";
import {
  describeJobProgress,
  describeUploadProgress,
  discardUpload,
  ImportClientError,
  runImportJob,
  uploadScheduleFile,
  type ImportJobKindClient,
} from "@/modules/schedule/import/import-client";
import type { SchedulePreview } from "@/modules/schedule/import/preview";
import type { ImportProgressFrom, ScheduleImportDiff } from "@/modules/schedule/import/diff";
import type { ImportUpdateInfo } from "@/modules/schedule/import/actions";
import { MatchDiffPanel } from "@/modules/schedule/import/match-diff-panel";
import {
  defaultAcceptedIds,
  selectionNeedsRemovalConfirm,
} from "@/modules/schedule/import/match-diff-types";
import {
  EXPORT_STAYS_IN_PMTU,
  MAX_IMPORT_TASKS,
  REPLACE_CONFIRM_TEXT,
  type CsvRemap,
  type CsvRemapKey,
  type ImportMode,
} from "@/modules/schedule/import/types";
import { DifferencesPanel } from "@/modules/schedule/import/differences-panel";
import { ValidationIssuesPanel } from "@/modules/schedule/import/validation-issues-panel";
import { ImportHistory } from "@/modules/schedule/import/import-history";
import { PmtuControls, type PmtuApi } from "@/modules/schedule/pmtu/pmtu-controls";
import { RESOURCES_CHANGED_EVENT } from "@/modules/schedule/resource-events";
import { ResourcesDrawer } from "@/modules/schedule/resources-drawer";
import { outlineCodesFromLevels } from "@/modules/tasks/wbs";
import type {
  ScheduleCalendar,
  ScheduleResource,
} from "@/modules/schedule/import/store";
import type { ProjectCheck } from "@/modules/schedule/import/project-check";
import { ProjectCheckNote } from "@/modules/schedule/import/project-check-note";
import type { ImportCheckLine } from "@/modules/schedule/quality/import-review";

type DiffStatus = "idle" | "loading" | "ready" | "error" | "pending";

type DuplicateOf = {
  batchId: string;
  filename: string;
  createdAt: string;
  createdBy: string;
  tasks: number;
};

/** Preview built by the import job (1.27.0): the file stays on the server. */
type Preview = SchedulePreview & {
  uploadId?: string;
  fileSha256?: string | null;
  duplicateOf?: DuplicateOf | null;
  maxTasks?: number;
};

type LastImport = {
  id: string;
  filename: string;
  created_at: string;
  created_count: number;
  created_by_name: string;
};

const STEPS = ["File", "Mapping", "Preview", "Summary"] as const;
/** Preview table rows; the full file is still imported. Keeps the wizard snappy. */
const PREVIEW_ROWS = 300;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
type LoadPhase = "upload" | "convert" | "parse" | "preview" | "apply";
type ImportLoad = {
  open: boolean;
  phase: LoadPhase;
  pct: number;
  status: string;
  canCancel: boolean;
  /** Server progress drives pct/status (1.27.0); no simulated creep. */
  real?: boolean;
};
const LOAD_CAP: Record<LoadPhase, number> = {
  upload: 40,
  convert: 22,
  parse: 68,
  preview: 92,
  apply: 99,
};
const LOAD_STATUS: Record<LoadPhase, string> = {
  upload: "Uploading…",
  convert: "Converting via MPXJ…",
  parse: "Parsing schedule…",
  preview: "Building preview…",
  apply: "Applying schedule…",
};
const MODE_LABEL: Record<ImportMode, string> = {
  append: "Append (add as new tasks)",
  match: "Match by task ID, then WBS (update in place)",
  replace: "Replace schedule (typed confirm + backup)",
};


/** After an import (1.50.0): the 14 checks on the updated schedule, in one line. */
function importChecksNotice(c: ImportCheckLine | null | undefined): string | null {
  if (!c) return null;
  const bits = [`Imported. Schedule check: ${c.passed} of ${c.applicable} checks pass`];
  if (c.passedBefore != null) bits[0] += ` (was ${c.passedBefore} of ${c.applicableBefore})`;
  if (c.broke.length) bits.push(`${c.broke.join(", ")} now fail${c.broke.length === 1 ? "s" : ""}`);
  if (c.actualsChanged) bits.push(`${c.actualsChanged} actual date${c.actualsChanged === 1 ? "" : "s"} changed`);
  if (c.finishShiftDays) bits.push(`finish ${Math.abs(c.finishShiftDays)} day${Math.abs(c.finishShiftDays) === 1 ? "" : "s"} ${c.finishShiftDays > 0 ? "later" : "earlier"}`);
  return `${bits.join(" · ")}. History has the full review.`;
}
export function NewProjectImport({
  canImport = true,
}: {
  canImport?: boolean;
}) {
  return (
    <ScheduleImportBar
      projectId={null}
      canImport={canImport}
      canExport={false}
      canManage={false}
      initialLast={null}
      initialCalendars={[]}
      initialResources={[]}
    />
  );
}

export function ScheduleImportBar({
  projectId,
  canImport,
  canExport = false,
  canManage = false,
  canEditResources = false,
  initialLast,
  initialCalendars,
  initialResources,
  seedFile = null,
  onSeedFileConsumed,
  autoOpen = false,
  overallocation = null,
  historyCount = 0,
  initialUpdates = null,
}: {
  projectId: string | null;
  /** schedule.import — preview / apply / undo / selective. */
  canImport: boolean;
  /** schedule.export — MSPDI download. */
  canExport?: boolean;
  /** schedule.manage — calendar editors. */
  canManage?: boolean;
  /** schedule.edit — add and edit resources. */
  canEditResources?: boolean;
  initialLast: LastImport | null;
  initialCalendars: ScheduleCalendar[];
  initialResources: ScheduleResource[];
  /** Centre (and similar) can drop a file then mount this bar — opens the same wizard. */
  seedFile?: File | null;
  onSeedFileConsumed?: () => void;
  /** Open the empty wizard dialog on mount (project already chosen). */
  autoOpen?: boolean;
  /** Schedule page: drives the load column in the Resources drawer. */
  /** Packed on the wire (lib/schedule/overallocation-pack). */
  overallocation?: OverallocWire | null;
  historyCount?: number;
  /**
   * Schedule updates (1.49.0): tasks from earlier imports (Match is then the
   * default), who keeps progress, the next update number.
   */
  initialUpdates?: ImportUpdateInfo | null;
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const seedHandled = useRef(false);
  const csvRemapRef = useRef<CsvRemap>({});
  const previewRef = useRef<Preview | null>(null);
  /** The running upload / job (1.27.0): Cancel aborts it. */
  const opRef = useRef<AbortController | null>(null);
  /** Staged upload behind the current preview; discarded on reset. */
  const uploadRef = useRef<string | null>(null);
  const remapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [projectCheck, setProjectCheck] = useState<ProjectCheck | null>(null);
  const [pending, start] = usePendingAction();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [drag, setDrag] = useState(false);
  const [ackUnsupported, setAckUnsupported] = useState(false);
  const [last, setLast] = useState(initialLast);
  const [calendars, setCalendars] = useState(initialCalendars);
  const [resources, setResources] = useState(initialResources);
  const [updates, setUpdates] = useState<ImportUpdateInfo | null>(initialUpdates);
  const [mode, setMode] = useState<ImportMode>(() => startMode(initialUpdates));
  /** Who keeps progress (1.49.0); null until chosen for this project. */
  const [progressFrom, setProgressFrom] = useState<ImportProgressFrom | null>(
    initialUpdates?.progressFrom ?? null
  );
  /** Data date and update number as edited (null = the file's / the next one). */
  const [dataDateEdit, setDataDateEdit] = useState<string | null>(null);
  const [updateNoEdit, setUpdateNoEdit] = useState<string | null>(null);
  const [assignOutline, setAssignOutline] = useState(true);
  const [replaceConfirm, setReplaceConfirm] = useState("");
  const [csvRemap, setCsvRemap] = useState<CsvRemap>({});
  const [exportOpen, setExportOpen] = useState(false);
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const pmtuApi = useRef<PmtuApi | null>(null);
  const overallocResult = useMemo(
    () => (overallocation ? unpackOverallocation(overallocation) : null),
    [overallocation]
  );
  const overloadedCount = useMemo(
    () => (overallocResult ? resourcePeaks(overallocResult).filter((p) => p.peak > 1 + 1e-9).length : 0),
    [overallocResult]
  );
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
  const [diff, setDiff] = useState<ScheduleImportDiff | null>(null);
  const [diffStatus, setDiffStatus] = useState<DiffStatus>("idle");
  const [diffError, setDiffError] = useState<string | null>(null);
  const [acceptedIds, setAcceptedIds] = useState<Set<string>>(new Set());
  const [confirmRemovals, setConfirmRemovals] = useState(false);
  /** When false, match mode still uses full applyScheduleImportAction. */
  const [useSelectiveMatch, setUseSelectiveMatch] = useState(true);
  const cancelledRef = useRef(false);
  const createFlow = !projectId;
  const csvLike = preview?.format === "csv" || preview?.format === "excel";
  // Only differences that change what the Gantt shows need an acknowledgement.
  const visibleDiffs = (preview?.differences ?? []).filter((d) => d.impact === "visible");
  const fileHasNoWbs = Boolean(preview && !preview.hasFileWbs);
  const previewOutline =
    preview && fileHasNoWbs && assignOutline
      ? outlineCodesFromLevels(preview.tasks)
      : null;
  const matchCompare =
    !createFlow && mode === "match" && Boolean(projectId) && Boolean(preview);
  /** Match waits for the progress choice before comparing (asked once per project). */
  const needsProgressChoice = matchCompare && !progressFrom;
  const dataDate = dataDateEdit ?? preview?.statusDate ?? "";
  const updateNo = updateNoEdit ?? String(updates?.nextUpdateNo ?? 1);
  const importedTasks = updates?.importedTasks ?? 0;
  const removalConfirmRequired =
    matchCompare &&
    useSelectiveMatch &&
    diff != null &&
    selectionNeedsRemovalConfirm(diff, acceptedIds);

  useEffect(() => {
    if (!load.open || load.real) return;
    const tick = window.setInterval(() => {
      setLoad((cur) => {
        if (!cur.open) return cur;
        const cap = LOAD_CAP[cur.phase];
        if (cur.pct >= cap) return cur;
        return { ...cur, pct: Math.min(cap, cur.pct + 4) };
      });
    }, 180);
    return () => window.clearInterval(tick);
  }, [load.open, load.phase, load.real]);

  useEffect(() => {
    if (!load.open || load.real || load.phase !== "convert") return;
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
  }, [load.open, load.phase, load.real]);

  // Progressive disclosure: only fetch compare when match mode + preview/summary.
  useEffect(() => {
    if (createFlow || mode !== "match" || !preview || !projectId) {
      if (mode !== "match") resetDiffState();
      return;
    }
    if (step < 2) return;
    loadMatchDiff();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load when mode/step/preview identity changes
  }, [
    mode,
    step,
    createFlow,
    projectId,
    preview?.filename,
    preview?.uploadId,
    assignOutline,
    progressFrom,
  ]);

  function resetDiffState() {
    setDiff(null);
    setDiffStatus("idle");
    setDiffError(null);
    setAcceptedIds(new Set());
    setConfirmRemovals(false);
    setUseSelectiveMatch(true);
  }

  function resetWizard() {
    setStep(0);
    setPreview(null);
    setError(null);
    setAckUnsupported(false);
    setMode(startMode(updates));
    setDataDateEdit(null);
    setUpdateNoEdit(null);
    setAssignOutline(true);
    setReplaceConfirm("");
    setCsvRemap({});
    csvRemapRef.current = {};
    previewRef.current = null;
    cancelledRef.current = true;
    opRef.current?.abort();
    opRef.current = null;
    void discardUpload(uploadRef.current);
    uploadRef.current = null;
    resetDiffState();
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

  function loadMatchDiff() {
    if (!projectId || !preview || mode !== "match" || createFlow) {
      resetDiffState();
      return;
    }
    if (!progressFrom) {
      // Asked first: the comparison depends on whose progress counts.
      setDiff(null);
      setDiffStatus("idle");
      return;
    }
    setDiffStatus("loading");
    setDiffError(null);
    const snap = preview;
    start(async () => {
      const out = await runImportJob<{ diff: ScheduleImportDiff }>(
        "diff",
        {
          uploadId: snap.uploadId,
          projectId,
          csvRemap: csvLike ? csvRemap : undefined,
          assignOutlineNumbers: Boolean(!snap.hasFileWbs && assignOutline),
          progressFrom,
        },
        { signal: new AbortController().signal, onProgress: () => undefined }
      );
      if (cancelledRef.current) return;
      if (!out.ok || !out.data) {
        setDiff(null);
        setDiffStatus("error");
        setDiffError(out.ok ? "Compare failed." : out.error);
        return;
      }
      const res = { diff: out.data.diff };
      setDiff(res.diff);
      setAcceptedIds(new Set(defaultAcceptedIds(res.diff)));
      setConfirmRemovals(false);
      setDiffStatus("ready");
    });
  }

  function beginLoad(phase: LoadPhase, canCancel: boolean) {
    cancelledRef.current = false;
    setLoad({
      open: true,
      phase,
      pct: phase === "upload" ? 0 : 4,
      status: LOAD_STATUS[phase],
      canCancel,
      real: true,
    });
  }

  /** Server job progress → the load dialog (never moves backwards). */
  function showJob(
    job: Parameters<typeof describeJobProgress>[0],
    flow: "preview" | "write",
    phase: LoadPhase
  ) {
    if (cancelledRef.current && flow === "preview") return;
    const d = describeJobProgress(job, flow);
    setLoad((cur) => ({
      ...cur,
      open: true,
      phase,
      pct: Math.max(cur.phase === phase ? cur.pct : 0, d.pct),
      status: d.status,
      real: true,
    }));
  }

  function cancelLoad() {
    if (!load.canCancel) return;
    if (load.phase === "apply") {
      // Writes roll back on the server: keep the dialog until it says so.
      opRef.current?.abort();
      setLoad((cur) => ({
        ...cur,
        canCancel: false,
        status: "Cancelling — rolling back anything written…",
      }));
      return;
    }
    cancelledRef.current = true;
    opRef.current?.abort();
    setLoad({
      open: false,
      phase: "parse",
      pct: 0,
      status: "",
      canCancel: true,
    });
  }

  function onFile(file: File) {
    opRef.current?.abort();
    const ac = new AbortController();
    opRef.current = ac;
    void discardUpload(uploadRef.current);
    uploadRef.current = null;
    setOpen(true);
    beginLoad("upload", true);
    const closeLoad = () =>
      setLoad({
        open: false,
        phase: "parse",
        pct: 0,
        status: "",
        canCancel: true,
      });
    start(async () => {
      try {
        const up = await uploadScheduleFile(file, {
          projectId,
          signal: ac.signal,
          onProgress: (sent, total) => {
            if (cancelledRef.current) return;
            const d = describeUploadProgress(sent, total);
            setLoad((cur) => ({ ...cur, open: true, phase: "upload", pct: d.pct, status: d.status, real: true }));
          },
        });
        if (cancelledRef.current) {
          void discardUpload(up.uploadId);
          return;
        }
        uploadRef.current = up.uploadId;
        const res = await runImportJob<Preview>(
          "preview",
          { uploadId: up.uploadId, projectId },
          { signal: ac.signal, onProgress: (job) => showJob(job, "preview", "parse") }
        );
        if (cancelledRef.current) return;
        if (!res.ok || !res.data) {
          closeLoad();
          setError(res.ok ? "Import preview failed." : res.error);
          setPreview(null);
          return;
        }
        const nextPreview = res.data;
        const n = nextPreview.tasks.length;
        setLoad({
          open: true,
          phase: "preview",
          pct: 98,
          status: `Parsed ${n.toLocaleString("en")} of ${n.toLocaleString("en")} tasks`,
          canCancel: true,
          real: true,
        });
        setError(null);
        setPreview(nextPreview);
        previewRef.current = nextPreview;
        const detected = nextPreview.csvRemap ?? {};
        csvRemapRef.current = detected;
        setCsvRemap(detected);
        setStep(1);
        await new Promise((r) => setTimeout(r, 280));
        if (cancelledRef.current) return;
        setLoad({
          open: false,
          phase: "preview",
          pct: 100,
          status: `Parsed ${n.toLocaleString("en")} of ${n.toLocaleString("en")} tasks`,
          canCancel: true,
        });
      } catch (err) {
        if (cancelledRef.current) return;
        closeLoad();
        setPreview(null);
        if (err instanceof ImportClientError && err.code === "cancelled") return;
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg || "Import preview failed.");
      }
    });
  }

  /** CSV / Excel column remap: a fresh preview job on the same upload. */
  async function remapPreview(snap: Preview, remap: CsvRemap) {
    const res = await runImportJob<Preview>(
      "preview",
      { uploadId: snap.uploadId, projectId, csvRemap: remap },
      { signal: new AbortController().signal, onProgress: () => undefined }
    );
    if (!res.ok || !res.data) {
      return { ok: false as const, error: res.ok ? "Remap failed." : res.error };
    }
    return { ok: true as const, preview: res.data };
  }

  /**
   * Apply / create as a background job with live progress (1.27.0). A file
   * already imported here asks once before importing it again.
   */
  async function writeJob(kind: ImportJobKindClient, input: Record<string, unknown>) {
    const ac = new AbortController();
    opRef.current = ac;
    const go = (extra: Record<string, unknown>) =>
      runImportJob(kind, { ...input, ...extra }, {
        signal: ac.signal,
        onProgress: (job) => showJob(job, "write", "apply"),
      });
    let res = await go({});
    if (!res.ok && res.code === "duplicate_file" && !ac.signal.aborted) {
      if (window.confirm(`${res.error}\n\nImport it again anyway?`)) {
        res = await go({ allowDuplicate: true });
      } else {
        return { ok: false as const, error: "Not imported: the same file was already imported.", cancelled: true };
      }
    }
    if (opRef.current === ac) opRef.current = null;
    return res.ok
      ? { ok: true as const, result: (res.job.result ?? {}) as Record<string, unknown> }
      : { ok: false as const, error: res.error, cancelled: res.cancelled };
  }

  useEffect(() => {
    if (!autoOpen || seedFile) return;
    resetWizard();
    setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Centre deep-link opens empty wizard once
  }, [autoOpen]);

  useEffect(() => {
    if (!seedFile) {
      seedHandled.current = false;
      return;
    }
    if (seedHandled.current) return;
    seedHandled.current = true;
    onFile(seedFile);
    onSeedFileConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- consume each Centre seed once
  }, [seedFile]);

  function applyRemap(
    key: CsvRemapKey | "dateOrder" | "sheet",
    header: string
  ) {
    const next: CsvRemap = { ...csvRemapRef.current };
    if (key === "dateOrder") {
      if (header === "dmy" || header === "mdy") next.dateOrder = header;
      else delete next.dateOrder;
    } else if (header) next[key] = header;
    else delete next[key];
    // A different worksheet has different headers: let them re-detect.
    if (key === "sheet") {
      for (const k of Object.keys(next)) {
        if (k !== "sheet" && k !== "dateOrder") delete next[k as CsvRemapKey];
      }
    }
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
        const res = await remapPreview(snap, remap);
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

  function runExport(kind: "xml" | "xer" = "xml") {
    if (!projectId) return;
    const id = projectId;
    start(async () => {
      setProjectCheck(null);
      const res =
        kind === "xer"
          ? await exportScheduleXerAction(id)
          : await exportScheduleXmlAction(id);
      if (!res.ok) {
        setError(res.error);
        setExportOpen(false);
        return;
      }
      if ("projectCheck" in res) setProjectCheck(res.projectCheck);
      const body = kind === "xer" && "xer" in res ? res.xer : "xml" in res ? res.xml : "";
      const mime =
        kind === "xer"
          ? "text/plain;charset=utf-8"
          : "text/xml;charset=utf-8";
      const blob = new Blob([body], { type: mime });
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
      setUpdates(s.updates);
      setProgressFrom(s.updates.progressFrom);
      setMode(startMode(s.updates));
      router.refresh();
      window.dispatchEvent(
        new CustomEvent("pm-tu:gantt-refresh", { detail: { projectId: id } })
      );
    });
  }

  const menuBtn = buttonVariants({ variant: "outline", size: "sm" });
  const onCalendar = (id: string, weekdays: { day: number; working: boolean }[]) =>
    start(async () => {
      const res = await updateScheduleCalendarAction({ calendarId: id, weekdays });
      if (res.ok) {
        setCalendars((list) => list.map((c) => (c.id === id ? res.calendar : c)));
        router.refresh();
      }
    });
  /** Working times saved (or a first calendar made): the Gantt and engines read it on refresh. */
  const onCalendarSaved = (row: ScheduleCalendar) => {
    setCalendars((list) =>
      list.some((c) => c.id === row.id) ? list.map((c) => (c.id === row.id ? row : c)) : [...list, row]
    );
    router.refresh();
    if (projectId) {
      window.dispatchEvent(new CustomEvent("pm-tu:gantt-refresh", { detail: { projectId } }));
    }
  };
  const onResourceSaved = (row: ScheduleResource) => {
    setResources((list) =>
      list.some((r) => r.id === row.id)
        ? list.map((r) => (r.id === row.id ? row : r))
        : [...list, row]
    );
    window.dispatchEvent(
      new CustomEvent(RESOURCES_CHANGED_EVENT, { detail: { projectId: row.project_id } })
    );
  };
  const undoLast = () => {
    if (!projectId) return;
    const id = projectId;
    start(async () => {
      const res = await undoScheduleImportAction(id);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setNotice(`Undid import of ${res.filename} (${res.deleted} tasks)`);
      refreshState();
    });
  };
  const openWizard = () => {
    resetWizard();
    setOpen(true);
  };

  return (
    <div className="space-y-2" data-msp-import>
      <div className="flex flex-wrap items-center gap-2">
        {!projectId ? (
          canImport ? (
            <Button
              type="button"
              size="sm"
              className="rounded-md"
              data-projects-new-import="true"
              onClick={openWizard}
            >
              Import schedule
            </Button>
          ) : null
        ) : (
          <>
            {canImport ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <button
                      type="button"
                      className={cn(menuBtn, "rounded-md")}
                      data-testid="schedule-import-menu"
                      disabled={pending}
                    />
                  }
                >
                  Import
                  <ChevronDown className="size-3.5" aria-hidden />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="min-w-60 rounded-md">
                  <DropdownMenuItem className="rounded-md" onClick={openWizard}>
                    <Upload className="size-3.5" />
                    Import schedule…
                    <span className="text-muted-foreground ml-auto pl-3 text-[10px]">MSP · P6 · Excel</span>
                  </DropdownMenuItem>
                  {last ? (
                    <DropdownMenuItem className="rounded-md" data-msp-undo onClick={undoLast}>
                      <Undo2 className="size-3.5" />
                      Undo last import
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="rounded-md"
                    data-pmtu-restore
                    onClick={() => pmtuApi.current?.pickRestore()}
                  >
                    <ArchiveRestore className="size-3.5" />
                    Restore from .pmtu backup…
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
            {canExport ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <button
                      type="button"
                      className={cn(menuBtn, "rounded-md")}
                      data-testid="schedule-export-menu"
                      disabled={pending}
                    />
                  }
                >
                  Export
                  <ChevronDown className="size-3.5" aria-hidden />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="min-w-60 rounded-md">
                  <DropdownMenuItem
                    className="rounded-md"
                    data-msp-export
                    onClick={() => {
                      setExportOpen(true);
                      setExportStays([...EXPORT_STAYS_IN_PMTU]);
                    }}
                  >
                    <Download className="size-3.5" />
                    MS Project / P6 file…
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    className="rounded-md"
                    data-pmtu-export
                    onClick={() => pmtuApi.current?.exportPmtu()}
                  >
                    <Archive className="size-3.5" />
                    EdgeProjects backup (.pmtu)
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="rounded-md"
              data-testid="schedule-resources-open"
              onClick={() => setResourcesOpen(true)}
            >
              <Users className="size-3.5" aria-hidden />
              Resources
              {resources.length ? (
                <span className="text-muted-foreground tabular-nums">{resources.length}</span>
              ) : null}
              {overloadedCount ? (
                <span
                  className="bg-red-500 px-1 text-[10px] font-semibold text-white tabular-nums"
                  title={`${overloadedCount} overloaded`}
                >
                  {overloadedCount}
                </span>
              ) : null}
            </Button>
            {historyCount ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="rounded-md"
                data-testid="schedule-history-open"
                onClick={() => setHistoryOpen(true)}
              >
                <History className="size-3.5" aria-hidden />
                History
              </Button>
            ) : null}
          </>
        )}
        <PmtuControls
          projectId={projectId}
          canExport={canExport}
          canImport={canImport}
          hideButtons={Boolean(projectId)}
          apiRef={pmtuApi}
        />
        {last ? (
          <span className="text-muted-foreground text-xs" data-testid="schedule-last-import">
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
      {projectCheck ? <ProjectCheckNote check={projectCheck} /> : null}

      {projectId ? (
        <ResourcesDrawer
          open={resourcesOpen}
          onOpenChange={setResourcesOpen}
          projectId={projectId}
          calendars={calendars}
          resources={resources}
          overallocation={overallocResult}
          canManage={canManage}
          canEditResources={canEditResources}
          pending={pending}
          onCalendar={onCalendar}
          onCalendarSaved={onCalendarSaved}
          onResourceSaved={onResourceSaved}
        />
      ) : null}
      {projectId && historyCount ? (
        <Drawer
          open={historyOpen}
          onOpenChange={setHistoryOpen}
          title="Import history"
          description="What each import changed. Click one for detail."
          className="sm:max-w-xl"
        >
          <ImportHistory projectId={projectId} count={historyCount} defaultOpen />
        </Drawer>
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
          className="panel-float border-border bg-card/95 w-[min(56rem,100%)] max-w-none rounded-md shadow-[0_8px_32px_rgba(24,24,27,0.2)] backdrop-blur-[20px] sm:max-w-none"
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
              Microsoft Project XML, native .mpp/.mpt/.mpx (Java MPXJ → MSPDI),
              CSV / Excel, Primavera XER, or Asta/Phoenix/GanttProject/Planner
              via MPXJ.
              {createFlow
                ? " Apply creates a blank project and loads the programme."
                : importedTasks > 0
                  ? " This project already has imported tasks, so a new version of the schedule matches them by task ID (Match). Replace needs typed REPLACE and a backup."
                  : " Match updates tasks in place by task ID, then WBS; replace needs typed REPLACE and a backup."}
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
                    MS Project XML, .mpp/.mpt/.mpx, CSV / Excel (.xlsx),
                    Primavera .xer, or .pp/.ppx/.gan/.planner. Binary formats
                    convert with the pinned Java MPXJ sidecar → MSPDI, then this
                    wizard. P6 XER uses the Node mapper (no Java required).
                  </p>
                  <Input
                    ref={fileRef}
                    type="file"
                    accept=".xml,.csv,.xlsx,.xer,.mpp,.mpt,.mpx,.pp,.ppx,.gan,.planner,text/xml,application/xml,text/csv"
                    aria-label="Schedule file"
                    className="rounded-md"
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
                  <ModePicker
                    mode={mode}
                    defaultMode={startMode(updates)}
                    importedTasks={importedTasks}
                    onChange={(m) => {
                      setMode(m);
                      if (m !== "match") resetDiffState();
                    }}
                  />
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
                    each EdgeProjects field — the preview re-parses without
                    re-uploading.
                  </p>
                ) : null}
                {csvLike ? (
                  <div className="flex flex-wrap gap-3 text-xs" data-csv-options>
                    {(preview.csvSheets?.length ?? 0) > 1 ? (
                      <label className="flex items-center gap-1.5">
                        Worksheet
                        <select
                          aria-label="Worksheet"
                          data-csv-sheet
                          className="border-input bg-background h-7 rounded-md border px-1"
                          value={csvRemap.sheet ?? ""}
                          onChange={(e) => applyRemap("sheet", e.target.value)}
                        >
                          {preview.csvSheets!.map((name) => (
                            <option key={name} value={name}>
                              {name}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}
                    <label className="flex items-center gap-1.5">
                      Date order
                      <select
                        aria-label="Date order"
                        data-csv-date-order
                        className="border-input bg-background h-7 rounded-md border px-1"
                        value={csvRemap.dateOrder ?? "dmy"}
                        onChange={(e) => applyRemap("dateOrder", e.target.value)}
                      >
                        <option value="dmy">Day/Month (15/03/2026)</option>
                        <option value="mdy">Month/Day — US (03/15/2026)</option>
                      </select>
                    </label>
                    {preview.csvDateOrderAmbiguous ? (
                      <span
                        className="text-amber-700 dark:text-amber-400"
                        data-csv-date-ambiguous
                      >
                        Every date in this file fits both orders — check one
                        you know.
                      </span>
                    ) : null}
                  </div>
                ) : null}
                <table
                  className="w-full text-left text-xs"
                  data-csv-remap={csvLike ? "true" : undefined}
                >
                  <thead>
                    <tr className="border-b">
                      <th className="py-1 pr-2">Source</th>
                      <th className="py-1">EdgeProjects</th>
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
                              className="border-input bg-background h-7 w-full rounded-md border px-1 font-mono"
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
                  <ModePicker
                    mode={mode}
                    defaultMode={startMode(updates)}
                    importedTasks={importedTasks}
                    onChange={(m) => {
                      setMode(m);
                      if (m !== "match") resetDiffState();
                    }}
                  />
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
                <p className="text-sm" data-msp-preview-stats>
                  {preview.validationSummary ??
                    `${preview.tasks.length} tasks · ${preview.calendars.length} calendars · ${preview.resources.length} resources · ${preview.assignments} assignments${preview.tasks.length >= (preview.maxTasks ?? MAX_IMPORT_TASKS) ? ` · cap ${(preview.maxTasks ?? MAX_IMPORT_TASKS).toLocaleString("en")}` : ""}`}
                </p>
                {preview.differences ? (
                  <DifferencesPanel items={preview.differences} />
                ) : null}
                <ValidationIssuesPanel
                  filename={preview.filename}
                  format={preview.format}
                  name={preview.name}
                  validation={preview.validation}
                  summary={
                    preview.validation
                      ? `${preview.validation.stats.errorCount} error(s) · ${preview.validation.stats.warningCount} warning(s) · ${preview.validation.stats.infoCount} info`
                      : null
                  }
                />
                {matchCompare ? (
                  <ProgressPicker
                    value={progressFrom}
                    onChange={(v) => {
                      setProgressFrom(v);
                      setDiffStatus("loading");
                    }}
                  />
                ) : null}
                {matchCompare && needsProgressChoice ? (
                  <p className="text-muted-foreground text-xs" data-import-progress-needed>
                    Choose who updates progress to see what this file changes.
                  </p>
                ) : null}
                {matchCompare && !needsProgressChoice ? (
                  <div className="space-y-2" data-msp-match-compare>
                    <MatchDiffPanel
                      diff={diff}
                      status={diffStatus}
                      error={diffError}
                      acceptedIds={acceptedIds}
                      onAcceptedChange={setAcceptedIds}
                      confirmRemovals={confirmRemovals}
                      onConfirmRemovalsChange={setConfirmRemovals}
                      onRetry={loadMatchDiff}
                    />
                    <label className="text-muted-foreground flex cursor-pointer items-start gap-2 text-xs">
                      <input
                        type="checkbox"
                        className="accent-primary mt-0.5 size-4"
                        checked={!useSelectiveMatch}
                        data-msp-full-match
                        onChange={(e) => setUseSelectiveMatch(!e.target.checked)}
                      />
                      Apply full match instead (all matched fields — ignore
                      selection above)
                    </label>
                  </div>
                ) : null}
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
                      {preview.tasks.slice(0, PREVIEW_ROWS).map((t, i) => (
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
                {preview.tasks.length > PREVIEW_ROWS ? (
                  <p className="text-muted-foreground text-xs" data-testid="preview-more">
                    Showing the first {PREVIEW_ROWS} of {preview.tasks.length} tasks. All{" "}
                    {preview.tasks.length} will be imported.
                  </p>
                ) : null}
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
                    Recomputed in EdgeProjects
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
                  <>
                    <ModePicker
                      mode={mode}
                      defaultMode={startMode(updates)}
                      importedTasks={importedTasks}
                      onChange={(m) => {
                        setMode(m);
                        if (m !== "match") resetDiffState();
                      }}
                    />
                    {matchCompare ? (
                      <ProgressPicker
                        value={progressFrom}
                        onChange={(v) => {
                          setProgressFrom(v);
                          setDiffStatus("loading");
                        }}
                      />
                    ) : null}
                  </>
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
                  {matchCompare && useSelectiveMatch && diffStatus === "ready" ? (
                    <>
                      Apply <strong>{acceptedIds.size}</strong> selected change
                      {acceptedIds.size === 1 ? "" : "s"} from{" "}
                      <strong>{preview.filename}</strong>
                      {removalConfirmRequired && !confirmRemovals
                        ? " — confirm removals on the Preview step first"
                        : ""}
                      .
                    </>
                  ) : (
                    <>
                      Import <strong>{preview.tasks.length}</strong> tasks from{" "}
                      <strong>{preview.filename}</strong>
                      {createFlow
                        ? " and create the project"
                        : " into this project"}
                      . They stay editable on the Gantt (dates, %, predecessors,
                      outline, calendars, resources, baselines).
                      {preview.duplicateOf ? (
                        <span className="mt-2 block text-amber-700 dark:text-amber-400" data-import-duplicate>
                          This exact file was already imported here ({preview.duplicateOf.filename},{" "}
                          {new Date(preview.duplicateOf.createdAt).toLocaleString()} by{" "}
                          {preview.duplicateOf.createdBy}). Importing it again adds its tasks again.
                        </span>
                      ) : null}
                    </>
                  )}
                </p>
                {matchCompare && useSelectiveMatch && diffStatus === "ready" ? (
                  <p className="text-muted-foreground text-xs">
                    Protected updates and blocked removals stay skipped. Append /
                    replace modes are unchanged.
                  </p>
                ) : null}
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
                <p data-import-summary-differences>
                  {visibleDiffs.length
                    ? `Will look different from the file: ${visibleDiffs
                        .map((d) => d.title.toLowerCase())
                        .join("; ")} (details on Preview).`
                    : "Dates, links, outline and progress import as they are in the file."}{" "}
                  {preview.unsupported.length
                    ? `${preview.unsupported.length} file ${
                        preview.unsupported.length === 1 ? "field" : "fields"
                      } EdgeProjects doesn't use (mostly file settings, IDs and display flags) ${
                        preview.unsupported.length === 1 ? "is" : "are"
                      } skipped; Preview lists them under Unsupported fields.`
                    : ""}{" "}
                  Up to {(preview.maxTasks ?? MAX_IMPORT_TASKS).toLocaleString("en")} tasks per file.
                </p>
                {!createFlow ? (
                  <div className="space-y-1" data-import-update>
                    <div className="flex flex-wrap items-end gap-3">
                      <label className="space-y-1 text-xs">
                        <span className="block font-medium">Update no.</span>
                        <Input
                          type="number"
                          min={0}
                          max={9999}
                          value={updateNo}
                          onChange={(e) => setUpdateNoEdit(e.target.value)}
                          className="h-8 w-24 rounded-md"
                          aria-label="Update number"
                          data-import-update-no
                        />
                      </label>
                      <label className="space-y-1 text-xs">
                        <span className="block font-medium">Data date</span>
                        <Input
                          type="date"
                          value={dataDate}
                          onChange={(e) => setDataDateEdit(e.target.value)}
                          className="h-8 w-40 rounded-md"
                          aria-label="Data date"
                          data-import-data-date
                        />
                      </label>
                    </div>
                    <p className="text-muted-foreground text-xs">
                      {preview.statusDate
                        ? "Data date from the file's status date: the date its progress is measured to."
                        : "The file has no status date. Enter the date its progress is measured to, if you know it."}{" "}
                      Import history lists each update with its number and data date.
                      {mode === "match" && progressFrom === "file" && dataDate
                        ? " It also becomes the project's status date (Undo puts the old one back)."
                        : ""}
                    </p>
                  </div>
                ) : null}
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
                      className="rounded-md"
                      data-import-replace-confirm
                    />
                  </div>
                ) : null}
                {visibleDiffs.length ? (
                  <label className="flex items-start gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={ackUnsupported}
                      onChange={(e) => setAckUnsupported(e.target.checked)}
                      aria-label="Acknowledge unsupported fields"
                    />
                    I understand these will look different from the file.
                  </label>
                ) : null}
              </div>
            ) : null}
          </DialogBody>

          <DialogFooter className="rounded-md">
            {step > 0 ? (
              <Button
                type="button"
                variant="outline"
                className="rounded-md"
                onClick={() => setStep((s) => s - 1)}
              >
                Back
              </Button>
            ) : null}
            {step > 0 && step < 3 ? (
              <Button
                type="button"
                className="rounded-md"
                disabled={!preview || pending || (step === 2 && needsProgressChoice)}
                onClick={() => {
                  if (step === 1 && csvLike && preview) {
                    if (remapTimer.current) clearTimeout(remapTimer.current);
                    const snap = previewRef.current ?? preview;
                    const remap = { ...csvRemapRef.current };
                    start(async () => {
                      const res = await remapPreview(snap, remap);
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
                className="rounded-md"
                data-msp-import-confirm
                disabled={
                  !preview ||
                  pending ||
                  preview.canApply === false ||
                  (visibleDiffs.length > 0 && !ackUnsupported) ||
                  (mode === "replace" &&
                    !createFlow &&
                    replaceConfirm !== REPLACE_CONFIRM_TEXT) ||
                  (createFlow &&
                    (preview.format === "msp_xml" ||
                      preview.format === "mpp" ||
                      preview.format === "mpx" ||
                      preview.format === "mpt") &&
                    !preview.name) ||
                  (matchCompare &&
                    useSelectiveMatch &&
                    diffStatus === "ready" &&
                    (acceptedIds.size === 0 ||
                      (removalConfirmRequired && !confirmRemovals))) ||
                  (matchCompare &&
                    useSelectiveMatch &&
                    (diffStatus === "loading" || diffStatus === "error")) ||
                  needsProgressChoice
                }
                onClick={() => {
                  if (!preview) return;
                  beginLoad("apply", true);
                  start(async () => {
                    if (createFlow) {
                      const res = await writeJob("create", {
                        uploadId: preview.uploadId,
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
                        if (res.cancelled) setNotice("Import cancelled. Nothing was saved.");
                        else setError(res.error);
                        return;
                      }
                      const createdProject = res.result.project as { id: string };
                      setLoad({
                        open: false,
                        phase: "apply",
                        pct: 100,
                        status: "",
                        canCancel: true,
                      });
                      setOpen(false);
                      uploadRef.current = null;
                      window.location.assign(
                        `/projects/${createdProject.id}/schedule`
                      );
                      return;
                    }

                    const selective =
                      mode === "match" &&
                      useSelectiveMatch &&
                      diffStatus === "ready" &&
                      diff != null;
                    // The update's details (1.49.0).
                    const n = Number(updateNo);
                    const update = {
                      dataDate: dataDate || null,
                      ...(updateNo.trim() !== "" && Number.isInteger(n) && n >= 0
                        ? { updateNo: n }
                        : {}),
                      ...(mode === "match" && progressFrom ? { progressFrom } : {}),
                    };

                    const res = selective
                      ? await writeJob("selective", {
                          uploadId: preview.uploadId,
                          projectId: projectId!,
                          selection: {
                            mode: "accept_selected",
                            changeIds: [...acceptedIds],
                            confirmRemovals,
                          },
                          csvRemap: csvLike ? csvRemap : undefined,
                          assignOutlineNumbers: fileHasNoWbs && assignOutline,
                          ...update,
                        })
                      : await writeJob("apply", {
                          uploadId: preview.uploadId,
                          projectId: projectId!,
                          mode,
                          replaceConfirm:
                            mode === "replace" ? replaceConfirm : undefined,
                          csvRemap: csvLike ? csvRemap : undefined,
                          assignOutlineNumbers: fileHasNoWbs && assignOutline,
                          ...update,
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
                      if (res.cancelled) setNotice("Import cancelled. Nothing was saved.");
                      else setError(res.error);
                      return;
                    }
                    // Applied: the server already removed the staged file.
                    uploadRef.current = null;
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
                    setNotice(importChecksNotice(res.result.checks as ImportCheckLine | null | undefined));
                  });
                }}
              >
                {createFlow
                  ? "Create project & import"
                  : matchCompare && useSelectiveMatch && diffStatus === "ready"
                    ? "Apply selected"
                    : "Import"}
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
            ? "Writing the programme in one transaction. Cancel rolls everything back."
            : load.phase === "upload"
              ? "Large files upload in parts. Stay on this page until the preview is ready."
              : "Stay on this page until the preview is ready."
        }
        pct={load.pct}
        canCancel={load.canCancel}
        onCancel={cancelLoad}
        label="Import progress"
        marker="import"
      />

      <Dialog open={exportOpen} onOpenChange={setExportOpen}>
        <DialogContent className="rounded-md sm:max-w-lg" data-export-confirm>
          <DialogHeader>
            <DialogTitle>Export schedule</DialogTitle>
            <DialogDescription>
              Task UID/ID reuse stored import_uid when it is a unique positive
              integer, so match-by-UID round-trips. Native .mpp write is not
              available (MPXJ 16.11 has no MPPWriter). XER uses MPXJ after the
              MSPDI export (JRE + jar required).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-sm">
            <p className="font-semibold">Stays in EdgeProjects (not written):</p>
            <ul className="list-disc pl-5 text-xs">
              {exportStays.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </div>
          <DialogFooter className="rounded-md flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              className="rounded-md"
              onClick={() => setExportOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="outline"
              className="rounded-md"
              data-export-confirm-xer
              disabled={pending}
              onClick={() => runExport("xer")}
            >
              Export XER
            </Button>
            <Button
              type="button"
              className="rounded-md"
              data-export-confirm-go
              disabled={pending}
              onClick={() => runExport("xml")}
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

/** Match when the project has tasks from an earlier import (1.49.0); else append. */
function startMode(updates: ImportUpdateInfo | null | undefined): ImportMode {
  return updates && updates.importedTasks > 0 ? "match" : "append";
}

/**
 * Who keeps % complete and actual dates (1.49.0): one side owns progress, as
 * in practice; asked once per project and remembered.
 */
function ProgressPicker({
  value,
  onChange,
}: {
  value: ImportProgressFrom | null;
  onChange: (v: ImportProgressFrom) => void;
}) {
  return (
    <fieldset className="space-y-1 border p-3" data-import-progress-from={value ?? ""}>
      <legend className="text-sm font-semibold">Who updates progress on this project?</legend>
      <p className="text-muted-foreground text-xs">
        % complete and actual start and finish. Remembered for this project; you can change it on any update.
      </p>
      {(["app", "file"] as const).map((v) => (
        <label key={v} className="flex cursor-pointer items-start gap-2 text-xs">
          <input
            type="radio"
            name="import_progress_from"
            value={v}
            checked={value === v}
            onChange={() => onChange(v)}
          />
          <span>
            {v === "app" ? (
              <>
                <span className="font-medium">This app</span> — the site updates progress here. Keep it and
                ignore the file&apos;s.
              </>
            ) : (
              <>
                <span className="font-medium">The schedule file</span> — the scheduler updates progress in
                Project or P6. Take the file&apos;s.
              </>
            )}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function ModePicker({
  mode,
  defaultMode,
  importedTasks,
  onChange,
}: {
  mode: ImportMode;
  defaultMode: ImportMode;
  importedTasks: number;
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
            {m === defaultMode ? " (default)" : ""}
            {m === "match"
              ? " · Preview shows selective accept/reject when ready"
              : ""}
          </span>
        </label>
      ))}
      {mode === "append" && importedTasks > 0 ? (
        <p className="text-xs text-amber-700 dark:text-amber-400" data-import-append-warning>
          This project already has {importedTasks.toLocaleString("en")} task
          {importedTasks === 1 ? "" : "s"} from earlier imports. Append adds every task in the file again as new
          tasks; to update them with a new version of the schedule, use match.
        </p>
      ) : null}
    </fieldset>
  );
}
