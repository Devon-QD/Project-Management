"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { usePendingAction } from "@/hooks/use-pending-action";
import { REPLACE_CONFIRM_TEXT } from "@/modules/schedule/import/types";
import {
  exportPmtuPackageAction,
  restorePmtuPackageAction,
} from "@/modules/schedule/pmtu/actions";
import { PMTU_FORMAT_VERSION } from "@/modules/schedule/pmtu/types";

async function fileToB64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

type Props = {
  projectId: string | null;
  canExport: boolean;
  canImport: boolean;
  /** When true and projectId set, restore updates that project (REPLACE). */
  allowUpdate?: boolean;
  className?: string;
  /** Menus elsewhere trigger export / restore; this renders only dialogs + status. */
  hideButtons?: boolean;
  apiRef?: { current: PmtuApi | null };
};

export type PmtuApi = { exportPmtu: () => void; pickRestore: () => void };

/**
 * Minimal .pmtu export / restore entry points for Schedule and Centre.
 */
export function PmtuControls({
  projectId,
  canExport,
  canImport,
  allowUpdate = true,
  className,
  hideButtons = false,
  apiRef,
}: Props) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, start] = usePendingAction();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [replaceConfirm, setReplaceConfirm] = useState("");
  const [pendingFile, setPendingFile] = useState<File | null>(null);

  function runExport() {
    if (!projectId || !canExport) return;
    start(async () => {
      setError(null);
      const res = await exportPmtuPackageAction(projectId);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      const bin = atob(res.payloadB64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: "application/zip" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = res.filename;
      a.click();
      URL.revokeObjectURL(a.href);
      setNotice(
        `Exported ${res.filename} (PMTU v${res.formatVersion}, schedule-only)`
      );
    });
  }

  function pickRestore() {
    if (!canImport) return;
    setError(null);
    setNotice(null);
    setReplaceConfirm("");
    setPendingFile(null);
    fileRef.current?.click();
  }

  function onFile(file: File | null) {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!lower.endsWith(".pmtu")) {
      setError("Choose a .pmtu package.");
      return;
    }
    setPendingFile(file);
    if (projectId && allowUpdate) {
      setRestoreOpen(true);
      return;
    }
    // Create-only path (new project).
    start(async () => {
      setError(null);
      const payloadB64 = await fileToB64(file);
      const res = await restorePmtuPackageAction({
        payloadB64,
        filename: file.name,
        mode: "create",
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setNotice(
        `Restored ${res.project.code} · ${res.created} tasks (PMTU v${PMTU_FORMAT_VERSION})`
      );
      // Hard nav — soft router.push can land on a cold worker before SQL SoT.
      window.location.assign(`/projects/${res.project.id}/schedule`);
    });
  }

  function runRestore(mode: "create" | "update") {
    if (!pendingFile) return;
    if (mode === "update" && replaceConfirm !== REPLACE_CONFIRM_TEXT) {
      setError(`Type ${REPLACE_CONFIRM_TEXT} to update this project.`);
      return;
    }
    const file = pendingFile;
    start(async () => {
      setError(null);
      const payloadB64 = await fileToB64(file);
      const res = await restorePmtuPackageAction({
        payloadB64,
        filename: file.name,
        mode,
        projectId: mode === "update" ? projectId ?? undefined : undefined,
        replaceConfirm: mode === "update" ? replaceConfirm : undefined,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setRestoreOpen(false);
      setPendingFile(null);
      setNotice(
        mode === "create"
          ? `Created ${res.project.code} · ${res.created} tasks`
          : `Restored into project · ${res.created} tasks (${res.replaced} replaced)`
      );
      if (mode === "create") {
        window.location.assign(`/projects/${res.project.id}/schedule`);
      } else {
        router.refresh();
        window.dispatchEvent(
          new CustomEvent("pm-tu:gantt-refresh", {
            detail: { projectId: res.project.id },
          })
        );
      }
    });
  }

  useEffect(() => {
    if (apiRef) apiRef.current = { exportPmtu: runExport, pickRestore };
  });
  if (!canExport && !canImport) return null;

  return (
    <div className={className} data-pmtu-controls>
      <div className={hideButtons ? "hidden" : "flex flex-wrap items-center gap-2"}>
        {canExport && projectId ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="rounded-md"
            data-pmtu-export
            disabled={pending}
            onClick={runExport}
          >
            Export .pmtu
          </Button>
        ) : null}
        {canImport ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="rounded-md"
            data-pmtu-restore
            disabled={pending}
            onClick={pickRestore}
          >
            Restore .pmtu
          </Button>
        ) : null}
        <input
          ref={fileRef}
          type="file"
          accept=".pmtu,application/zip"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            e.target.value = "";
            onFile(f);
          }}
        />
      </div>
      {error ? <p className="text-destructive mt-1 text-sm">{error}</p> : null}
      {notice ? (
        <p role="status" className="text-muted-foreground mt-1 text-xs">
          {notice}
        </p>
      ) : null}

      <Dialog open={restoreOpen} onOpenChange={setRestoreOpen}>
        <DialogContent className="rounded-md sm:max-w-md" data-pmtu-restore-dialog>
          <DialogHeader>
            <DialogTitle>Restore .pmtu package</DialogTitle>
            <DialogDescription>
              Schedule-only package (format v{PMTU_FORMAT_VERSION}). Updating
              this project replaces the live schedule (typed confirm + backup).
              Or create a new project from the package.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            <p className="text-muted-foreground truncate">
              File: {pendingFile?.name ?? "—"}
            </p>
            <label className="block space-y-1">
              <span className="font-medium">
                Type {REPLACE_CONFIRM_TEXT} to update this project
              </span>
              <Input
                className="rounded-md"
                value={replaceConfirm}
                onChange={(e) => setReplaceConfirm(e.target.value)}
                autoComplete="off"
                data-pmtu-replace-confirm
              />
            </label>
          </div>
          <DialogFooter className="flex-wrap gap-2 rounded-md">
            <Button
              type="button"
              variant="outline"
              className="rounded-md"
              onClick={() => setRestoreOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="outline"
              className="rounded-md"
              disabled={pending}
              data-pmtu-restore-create
              onClick={() => runRestore("create")}
            >
              Create new project
            </Button>
            <Button
              type="button"
              className="rounded-md"
              disabled={pending || replaceConfirm !== REPLACE_CONFIRM_TEXT}
              data-pmtu-restore-update
              onClick={() => runRestore("update")}
            >
              Update this project
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
