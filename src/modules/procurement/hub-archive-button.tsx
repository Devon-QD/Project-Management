"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  archiveProcurementHubAction,
  unarchiveProcurementHubAction,
} from "@/modules/procurement/packages/actions";

type Props = {
  projectId: string;
  projectName: string;
  archived?: boolean;
};

export function HubArchiveButton({
  projectId,
  projectName,
  archived = false,
}: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onConfirm() {
    setError(null);
    startTransition(async () => {
      const result = archived
        ? await unarchiveProcurementHubAction(projectId)
        : await archiveProcurementHubAction(projectId);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <div className="shrink-0">
      <Button
        type="button"
        variant={archived ? "outline" : "secondary"}
        size="sm"
        className="rounded-none"
        data-testid={archived ? "hub-unarchive" : "hub-archive"}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen(true);
        }}
      >
        {archived ? "Unarchive" : "Archive"}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={archived ? "Return to hub?" : "Archive from hub?"}
        description={
          archived
            ? `“${projectName}” will show on the procurement hub again. Packages stay as they are.`
            : `Hide “${projectName}” from the procurement hub? Packages, POs and related procurement stay on the project — nothing is deleted.`
        }
        confirmLabel={
          pending
            ? archived
              ? "Restoring…"
              : "Archiving…"
            : archived
              ? "Unarchive"
              : "Archive"
        }
        loading={pending}
        onConfirm={onConfirm}
      />
      {error ? (
        <p className="text-destructive mt-1 text-xs" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
