"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  addRevisionAction,
  createDocumentAction,
} from "@/modules/documents/actions";
import type { ProjectDocument } from "@/modules/documents/store";

export function DocumentsClient({
  initial,
  canEdit,
}: {
  projectId: string;
  initial: ProjectDocument[];
  canEdit: boolean;
}) {
  const [docs, setDocs] = useState(initial);
  const [pending, start] = useTransition();

  return (
    <div className="space-y-6">
      {canEdit ? (
        <form
          className="grid max-w-lg gap-2 rounded-md border p-4"
          action={(fd) =>
            start(async () => {
              const res = await createDocumentAction(fd);
              if (res.ok) setDocs((d) => [res.doc, ...d]);
            })
          }
        >
          <Input name="title" placeholder="Title" required />
          <Input name="doc_type" placeholder="Type" defaultValue="drawing" />
          <Input name="file_name" placeholder="file.pdf" required />
          <Button type="submit" disabled={pending}>
            Upload document
          </Button>
        </form>
      ) : null}

      <ul className="space-y-4">
        {docs.map((d) => (
          <li key={d.id} className="rounded-md border p-4 text-sm">
            <div className="font-medium">
              {d.title}{" "}
              <span className="text-muted-foreground">
                · Rev {d.current_revision} · {d.doc_type}
              </span>
            </div>
            <ul className="text-muted-foreground mt-2 space-y-1 text-xs">
              {d.revisions.map((r) => (
                <li key={r.id}>
                  {r.revision}: {r.file_name} — {r.notes}
                </li>
              ))}
            </ul>
            {canEdit ? (
              <form
                className="mt-3 flex flex-wrap gap-2"
                action={(fd) =>
                  start(async () => {
                    fd.set("document_id", d.id);
                    const res = await addRevisionAction(fd);
                    if (res.ok) {
                      setDocs((list) =>
                        list.map((x) => (x.id === d.id ? res.doc : x))
                      );
                    }
                  })
                }
              >
                <Input name="file_name" placeholder="new-rev.pdf" required className="w-40" />
                <Input name="notes" placeholder="Notes" className="min-w-40 flex-1" />
                <Button type="submit" size="sm" disabled={pending}>
                  Add revision
                </Button>
              </form>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
