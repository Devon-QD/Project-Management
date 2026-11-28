"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  companyReferencesAction,
  deleteCompanyAction,
  deleteContactAction,
  restoreCompanyAction,
  restoreContactAction,
} from "@/modules/directory/actions";
import type { DirectoryReference } from "@/modules/directory/references";

type EntryKind = "company" | "contact";

export function DirectoryDeleteDialog({
  open,
  onOpenChange,
  kind,
  id,
  name,
  redirectTo,
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: EntryKind;
  id: string;
  name: string;
  /** Navigate here after deleting (detail page → list); otherwise refresh in place. */
  redirectTo?: string;
  onDeleted?: () => void;
}) {
  const router = useRouter();
  const [refs, setRefs] = useState<DirectoryReference[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!open) return;
    setError(null);
    setRefs(kind === "company" ? null : []);
    if (kind !== "company") return;
    let cancelled = false;
    companyReferencesAction(id)
      .then((rows) => {
        if (!cancelled) setRefs(rows);
      })
      .catch(() => {
        if (!cancelled) setRefs([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, kind, id]);

  function onConfirm() {
    setError(null);
    startTransition(async () => {
      const result =
        kind === "company" ? await deleteCompanyAction(id) : await deleteContactAction(id);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      onOpenChange(false);
      onDeleted?.();
      if (redirectTo) {
        router.push(redirectTo);
        return;
      }
      if (!onDeleted) router.refresh();
    });
  }

  const noun = kind === "company" ? "company" : "contact";

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Delete ${noun}?`}
      description={`“${name}” will be removed from the directory, pickers and search. History and audit records are kept, and an admin can restore it from Recently deleted.`}
      confirmLabel={pending ? "Deleting…" : `Delete ${noun}`}
      destructive
      loading={pending || (open && refs === null)}
      onConfirm={onConfirm}
    >
      {open && refs === null ? (
        <p className="text-muted-foreground text-xs">Checking references…</p>
      ) : refs && refs.length > 0 ? (
        <div
          className="rounded-none border border-amber-500/40 bg-amber-500/10 p-3 text-xs"
          role="status"
          data-testid="delete-references"
        >
          <p className="font-medium">This {noun} is still referenced by:</p>
          <ul className="mt-1 list-disc pl-4">
            {refs.map((r) => (
              <li key={r.singular}>
                {r.count} {r.count === 1 ? r.singular : r.plural}
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground mt-1">
            Those records keep the stored name; the {noun} just won&apos;t be offered for new
            records.
          </p>
        </div>
      ) : null}
      {error ? (
        <p className="text-destructive text-xs" role="alert">
          {error}
        </p>
      ) : null}
    </ConfirmDialog>
  );
}

export function DeleteDirectoryEntryButton({
  kind,
  id,
  name,
  redirectTo,
  size = "xs",
}: {
  kind: EntryKind;
  id: string;
  name: string;
  redirectTo?: string;
  size?: "xs" | "sm" | "default";
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        type="button"
        variant="destructive"
        size={size}
        onClick={() => setOpen(true)}
        data-testid={`delete-${kind}`}
        aria-label={`Delete ${name}`}
      >
        Delete
      </Button>
      <DirectoryDeleteDialog
        open={open}
        onOpenChange={setOpen}
        kind={kind}
        id={id}
        name={name}
        redirectTo={redirectTo}
      />
    </>
  );
}

export function RestoreDirectoryEntryButton({ kind, id }: { kind: EntryKind; id: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <Button
        type="button"
        variant="outline"
        size="xs"
        disabled={pending}
        data-testid={`restore-${kind}`}
        onClick={() =>
          startTransition(async () => {
            setError(null);
            const result =
              kind === "company" ? await restoreCompanyAction(id) : await restoreContactAction(id);
            if (!result.ok) {
              setError(result.error);
              return;
            }
            router.refresh();
          })
        }
      >
        {pending ? "Restoring…" : "Restore"}
      </Button>
      {error ? (
        <span className="text-destructive text-xs" role="alert">
          {error}
        </span>
      ) : null}
    </span>
  );
}
