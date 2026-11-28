"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { deleteProjectAction } from "@/modules/projects/actions";

type ProjectsRowMenuProps = {
  projectId: string;
  projectCode: string;
  projectName: string;
  canDelete: boolean;
};

export function ProjectsRowMenu({
  projectId,
  projectCode,
  projectName,
  canDelete,
}: ProjectsRowMenuProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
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
      setConfirmOpen(false);
      window.location.assign("/projects");
    });
  }

  return (
    <>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={`Actions for ${projectCode}`}
              data-testid="projects-row-menu"
            />
          }
        >
          <span aria-hidden className="text-base leading-none">
            ⋮
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="min-w-36 rounded-none"
          data-testid="projects-row-menu-content"
        >
          <DropdownMenuItem
            render={<Link href={`/projects/${projectId}/settings`} />}
            className="rounded-none"
            data-testid="projects-row-settings"
          >
            Settings
          </DropdownMenuItem>
          {canDelete ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                className="rounded-none"
                closeOnClick={false}
                data-testid="projects-row-delete"
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  setError(null);
                  setConfirmOpen(true);
                  window.setTimeout(() => setMenuOpen(false), 0);
                }}
              >
                Delete
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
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
