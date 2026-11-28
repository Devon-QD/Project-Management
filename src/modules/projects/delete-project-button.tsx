"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { deleteProjectAction } from "@/modules/projects/actions";

type DeleteProjectButtonProps = {
  projectId: string;
  projectName: string;
  /** Where to land after a successful delete (detail → list). */
  redirectTo?: string;
  /** @deprecated Ignored — delete triggers always use `destructive` (red). */
  variant?: "ghost" | "outline" | "destructive";
  size?: "xs" | "sm" | "default";
  className?: string;
  /** Trigger label. Settings uses “Delete project”; list stays compact. */
  label?: string;
};

export function DeleteProjectButton({
  projectId,
  projectName,
  redirectTo = "/projects",
  size = "sm",
  className,
  label = "Delete",
}: DeleteProjectButtonProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onConfirm() {
    setError(null);
    startTransition(async () => {
      const result = await deleteProjectAction(projectId);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setOpen(false);
      if (redirectTo) {
        window.location.assign(redirectTo);
        return;
      }
      router.refresh();
    });
  }

  return (
    <>
      <Button
        type="button"
        variant="destructive"
        size={size}
        className={className}
        onClick={() => setOpen(true)}
        data-testid="delete-project"
      >
        {label}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Delete project?"
        description={`“${projectName}” will be removed from the portfolio and project list. This cannot be undone from the UI.`}
        confirmLabel={pending ? "Deleting…" : "Delete project"}
        destructive
        loading={pending}
        onConfirm={onConfirm}
      />
      {error ? (
        <p className="text-destructive mt-1 text-xs" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}
