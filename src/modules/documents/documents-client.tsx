"use client";

import { useMemo, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  addRevisionAction,
  createDocumentAction,
  linkDrawingTaskAction,
  unlinkDrawingTaskAction,
} from "@/modules/documents/actions";
import type { ProjectDocument } from "@/modules/documents/store";

const ACCEPT =
  ".pdf,.dwg,.dxf,.png,.jpg,.jpeg,.webp,.gif,.doc,.docx,.xls,.xlsx,.csv,.txt,.zip";

type TaskOpt = { id: string; title: string; wbs_code: string | null };
type Link = { document_id: string; task_id: string };

export function DocumentsClient({
  projectId,
  initial,
  canEdit,
  tasks,
  links: initialLinks,
  drawingsOnly,
}: {
  projectId: string;
  initial: ProjectDocument[];
  canEdit: boolean;
  tasks: TaskOpt[];
  links: Link[];
  drawingsOnly?: boolean;
}) {
  const [docs, setDocs] = useState(initial);
  const [links, setLinks] = useState(initialLinks);
  const [error, setError] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [pending, start] = useTransition();
  const shown = useMemo(
    () =>
      drawingsOnly
        ? docs.filter((d) => /drawing|dwg|plan/i.test(d.doc_type || d.title))
        : docs,
    [docs, drawingsOnly]
  );

  return (
    <div className="space-y-6">
      {canEdit ? (
        <form
          key={`new-${formKey}`}
          className="grid max-w-lg gap-2 rounded-none border p-4"
          action={(fd) =>
            start(async () => {
              setError(null);
              fd.set("project_id", projectId);
              const res = await createDocumentAction(fd);
              if (res.ok) {
                setDocs((d) => [res.doc, ...d]);
                setFormKey((k) => k + 1);
              } else setError(res.error);
            })
          }
        >
          <input type="hidden" name="project_id" value={projectId} />
          <Input name="title" placeholder="Title" required />
          <Input
            name="doc_type"
            placeholder="Type"
            defaultValue={drawingsOnly ? "drawing" : "drawing"}
          />
          <Input name="file" type="file" accept={ACCEPT} required aria-label="File" />
          <Input name="notes" placeholder="Notes (optional)" />
          <Button type="submit" disabled={pending} className="rounded-none">
            {pending ? "Uploading…" : drawingsOnly ? "Add drawing" : "Upload document"}
          </Button>
          {error ? <p className="text-destructive text-xs">{error}</p> : null}
        </form>
      ) : null}

      <ul className="space-y-4" data-testid="drawing-register">
        {shown.map((d) => {
          const linked = links.filter((l) => l.document_id === d.id);
          return (
            <li key={d.id} className="rounded-none border p-4 text-sm">
              <div className="font-medium">
                {d.title}{" "}
                <span className="text-muted-foreground">
                  · Rev {d.current_revision} · {d.doc_type}
                </span>
              </div>
              <ul className="mt-2 space-y-2">
                {d.revisions.map((r) => {
                  const current = r.revision === d.current_revision;
                  return (
                    <li
                      key={r.id}
                      className={cn(
                        "relative overflow-hidden rounded-none border p-2 text-xs",
                        !current && "bg-muted/40"
                      )}
                    >
                      {!current ? (
                        <span
                          className="pointer-events-none absolute inset-0 flex items-center justify-center text-lg font-extrabold tracking-[0.3em] text-destructive/50"
                          aria-hidden
                        >
                          SUPERSEDED
                        </span>
                      ) : (
                        <span className="text-muted-foreground mb-1 block text-[10px] font-bold tracking-wider uppercase">
                          Current
                        </span>
                      )}
                      <div className={cn(!current && "opacity-80")}>
                        Rev {r.revision}:{" "}
                        {r.file_id ? (
                          <a
                            href={`/api/files/${r.file_id}`}
                            target="_blank"
                            rel="noreferrer"
                            className="text-primary underline-offset-2 hover:underline"
                          >
                            {r.file_name}
                          </a>
                        ) : (
                          <span title="Recorded before uploads were stored">
                            {r.file_name} (no file)
                          </span>
                        )}
                        {r.notes ? ` — ${r.notes}` : ""}
                      </div>
                    </li>
                  );
                })}
              </ul>
              <div className="mt-3 space-y-2">
                <p className="text-muted-foreground text-xs">
                  Linked tasks:{" "}
                  {linked.length
                    ? linked
                        .map((l) => {
                          const t = tasks.find((x) => x.id === l.task_id);
                          return t
                            ? `${t.wbs_code ? `${t.wbs_code} ` : ""}${t.title}`
                            : l.task_id.slice(0, 8);
                        })
                        .join("; ")
                    : "none"}
                </p>
                {canEdit && tasks.length ? (
                  <form
                    className="flex flex-wrap gap-2"
                    action={(fd) =>
                      start(async () => {
                        fd.set("document_id", d.id);
                        const res = await linkDrawingTaskAction(fd);
                        if (res.ok) {
                          setLinks((list) => [
                            ...list.filter(
                              (x) =>
                                !(
                                  x.document_id === d.id &&
                                  x.task_id === res.link.task_id
                                )
                            ),
                            {
                              document_id: d.id,
                              task_id: res.link.task_id,
                            },
                          ]);
                        }
                      })
                    }
                  >
                    <Select name="task_id" required defaultValue="" aria-label={`Link task for ${d.title}`}>
                      <option value="">Link a task</option>
                      {tasks.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.wbs_code ? `${t.wbs_code} ` : ""}
                          {t.title}
                        </option>
                      ))}
                    </Select>
                    <Button type="submit" size="sm" className="rounded-none" disabled={pending}>
                      Link
                    </Button>
                  </form>
                ) : null}
                {canEdit
                  ? linked.map((l) => (
                      <form
                        key={l.task_id}
                        action={(fd) =>
                          start(async () => {
                            fd.set("document_id", d.id);
                            fd.set("task_id", l.task_id);
                            await unlinkDrawingTaskAction(fd);
                            setLinks((list) =>
                              list.filter(
                                (x) =>
                                  !(
                                    x.document_id === d.id &&
                                    x.task_id === l.task_id
                                  )
                              )
                            );
                          })
                        }
                      >
                        <Button
                          type="submit"
                          size="sm"
                          variant="outline"
                          className="rounded-none"
                          disabled={pending}
                        >
                          Unlink{" "}
                          {tasks.find((t) => t.id === l.task_id)?.title ?? "task"}
                        </Button>
                      </form>
                    ))
                  : null}
              </div>
              {canEdit ? (
                <form
                  key={`rev-${d.id}-${d.current_revision}`}
                  className="mt-3 flex flex-wrap gap-2"
                  action={(fd) =>
                    start(async () => {
                      setError(null);
                      fd.set("document_id", d.id);
                      const res = await addRevisionAction(fd);
                      if (res.ok) {
                        setDocs((list) =>
                          list.map((x) => (x.id === d.id ? res.doc : x))
                        );
                      } else setError(res.error);
                    })
                  }
                >
                  <Input
                    name="file"
                    type="file"
                    accept={ACCEPT}
                    required
                    aria-label={`New revision file for ${d.title}`}
                    className="w-56"
                  />
                  <Input name="notes" placeholder="Notes" className="min-w-40 flex-1" />
                  <Button type="submit" size="sm" className="rounded-none" disabled={pending}>
                    Add revision
                  </Button>
                </form>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
