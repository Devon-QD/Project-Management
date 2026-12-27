"use client";

import { ClipboardList } from "lucide-react";
import { useId, useState, useTransition, type FormEvent } from "react";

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
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { formFieldClass } from "@/lib/control-styles";
import { createPRAction, submitPRAction } from "@/modules/procurement/actions";
import {
  LineItemsEditor,
  blankLine,
  linesPayload,
  type DraftLine,
} from "@/modules/procurement/line-items-editor";
import type { PurchaseRequestRow } from "@/modules/procurement/list-types";

type Props = {
  projects: { id: string; name: string; code: string }[];
  codes: { id: string; code: string; name: string }[];
  defaultProjectId: string;
  onCreated?: (row: PurchaseRequestRow) => void;
};

export function AddPRButton(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        size="sm"
        onClick={() => setOpen(true)}
        data-testid="add-pr"
      >
        <ClipboardList />
        Add request
      </Button>
      <AddPRDialog {...props} open={open} onOpenChange={setOpen} />
    </>
  );
}

export function AddPRDialog({
  projects,
  codes,
  defaultProjectId,
  onCreated,
  open,
  onOpenChange,
}: Props & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const formId = useId();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [projectId, setProjectId] = useState(defaultProjectId);
  const [title, setTitle] = useState("");
  const [lines, setLines] = useState<DraftLine[]>(() => [blankLine()]);

  function reset() {
    setError(null);
    setProjectId(defaultProjectId);
    setTitle("");
    setLines([blankLine()]);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const fd = new FormData();
    fd.set("project_id", projectId);
    fd.set("title", title);
    fd.set("lines", linesPayload(lines));
    start(async () => {
      const res = await createPRAction(fd);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      const sent = await submitPRAction(res.pr.id);
      onCreated?.({
        id: res.pr.id,
        title: res.pr.title,
        project_id: res.pr.project_id,
        status: sent.ok ? "submitted" : res.pr.status,
        items: res.pr.items,
        deleteBlock: null,
        updated_at: res.pr.updated_at ?? null,
      });
      reset();
      onOpenChange(false);
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent
        className="max-h-[90dvh] gap-4 overflow-y-auto rounded-md p-4 sm:max-w-lg"
        showCloseButton
        data-testid="add-pr-dialog"
      >
        <DialogHeader>
          <DialogTitle>New purchase request</DialogTitle>
          <DialogDescription>
            Once it is approved it can become a purchase order. Prices are your best estimate.
          </DialogDescription>
        </DialogHeader>
        <form
          id={formId}
          className="flex flex-col gap-4"
          data-testid="create-pr-form"
          onSubmit={submit}
        >
          {error ? (
            <div
              className="border-destructive/40 bg-destructive/5 text-destructive border px-3 py-2.5 text-sm"
              role="alert"
            >
              {error}
            </div>
          ) : null}
          <div className={formFieldClass}>
            <Label htmlFor={`${formId}-project`}>Project</Label>
            <Select
              id={`${formId}-project`}
              name="project_id"
              required
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              disabled={pending}
              className="rounded-md"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code ? `${p.code} · ` : ""}
                  {p.name}
                </option>
              ))}
            </Select>
          </div>
          <div className={formFieldClass}>
            <Label htmlFor={`${formId}-title`}>Title</Label>
            <Input
              id={`${formId}-title`}
              name="title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={pending}
              className="rounded-md"
              data-testid="pr-title"
            />
          </div>
          <LineItemsEditor
            lines={lines}
            onChange={setLines}
            codes={codes}
            disabled={pending}
            withUnit
            testPrefix="pr"
          />
        </form>
        <DialogFooter className="rounded-md">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={pending}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            disabled={pending}
            data-testid="pr-submit"
          >
            {pending ? "Submitting…" : "Send for approval"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export { AddPRButton as CreatePRForm };
