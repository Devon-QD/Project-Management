"use client";

import { useState } from "react";

import { LineItemMenu } from "@/components/line-item-menu";
import { DirectoryDeleteDialog } from "@/modules/directory/delete-entry-button";

type EntryKind = "company" | "contact";

export function DirectoryEntryMenu({
  kind,
  id,
  name,
  canDelete,
  redirectTo,
  onDeleted,
}: {
  kind: EntryKind;
  id: string;
  name: string;
  canDelete: boolean;
  redirectTo?: string;
  onDeleted?: () => void;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  if (!canDelete) return null;

  return (
    <>
      <LineItemMenu
        label={name}
        testId={`directory-${kind}-menu`}
        canDelete
        onDelete={() => setConfirmOpen(true)}
      />
      <DirectoryDeleteDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        kind={kind}
        id={id}
        name={name}
        redirectTo={redirectTo}
        onDeleted={onDeleted}
      />
    </>
  );
}
