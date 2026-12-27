"use client";

import { useEffect, useState, useTransition } from "react";

import { ConflictDialog, isConflictResult } from "@/components/live/conflict-dialog";
import { useMentionDirectory } from "@/components/mentions/mention-directory";
import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDayMonth } from "@/lib/format";
import { PhotoPicker, shrinkPhoto } from "@/modules/field/photo-picker";
import {
  advancePunchAction,
  createPunchAction,
} from "@/modules/field-control/actions";
import { PUNCH_NEXT_STEP } from "@/modules/field-control/punch-steps";
import type { PunchItem } from "@/modules/field-control/store";

const OFFLINE = "Not saved. Check the signal and try again; nothing you typed is lost.";

export function PunchSiteClient({
  projectId,
  initial,
  canEdit,
  today,
}: {
  projectId: string;
  initial: PunchItem[];
  canEdit: boolean;
  /** YYYY-MM-DD in the organisation's time zone. */
  today: string;
}) {
  const { users } = useMentionDirectory();
  const [items, setItems] = useState(initial);
  const [pending, start] = useTransition();
  const [conflictOpen, setConflictOpen] = useState(false);
  const [photo, setPhoto] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setItems(initial);
  }, [initial]);
  const open = items.filter((p) => p.status !== "closed");

  function add(form: HTMLFormElement) {
    const fd = new FormData(form);
    start(async () => {
      setError(null);
      try {
        if (photo) fd.set("file", await shrinkPhoto(photo));
        const res = await createPunchAction(fd);
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setItems((list) => [res.row, ...list]);
        setPhoto(null);
        form.reset();
      } catch {
        setError(OFFLINE);
      }
    });
  }

  return (
    <div className="mx-auto w-full max-w-lg space-y-4" data-testid="punch-site">
      {canEdit ? (
        // onSubmit, not action: a form action clears the fields even when saving fails.
        <form
          className="grid gap-3 rounded-lg border p-4"
          onSubmit={(e) => {
            e.preventDefault();
            add(e.currentTarget);
          }}
        >
          <input type="hidden" name="project_id" value={projectId} />
          <label className="grid gap-1 text-sm font-medium">
            What needs fixing
            <Input name="title" required className="h-12 text-base" data-testid="punch-site-title" />
          </label>
          <label className="grid gap-1 text-sm font-medium">
            Where
            <Input name="location" placeholder="Block, level, room" className="h-12 text-base" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="grid min-w-0 gap-1 text-sm font-medium">
              Who
              <select
                name="assignee_id"
                defaultValue=""
                className="border-input bg-field h-12 w-full min-w-0 rounded-md border px-2 text-base"
              >
                <option value="">Nobody yet</option>
                {users
                  .filter((u) => u.active)
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
              </select>
            </label>
            <label className="grid min-w-0 gap-1 text-sm font-medium">
              Fix by
              <Input name="due_date" type="date" className="h-12 text-base" />
            </label>
          </div>
          <PhotoPicker multiple={false} disabled={pending} onPick={(files) => setPhoto(files[0] ?? null)} />
          {photo ? (
            <p className="flex items-center justify-between gap-2 text-sm">
              <span className="min-w-0 truncate">Photo: {photo.name}</span>
              <Button type="button" variant="ghost" size="sm" onClick={() => setPhoto(null)}>
                Remove
              </Button>
            </p>
          ) : null}
          <Button type="submit" disabled={pending} className="h-12 text-base">
            {pending ? "Saving…" : "Add punch item"}
          </Button>
        </form>
      ) : null}
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
      <ul className="divide-y rounded-lg border">
        {open.length === 0 ? (
          <li className="text-muted-foreground p-4 text-sm">No open punch items.</li>
        ) : (
          open.map((p) => {
            const late = p.due_date != null && p.due_date < today;
            return (
              <li key={p.id} className="grid gap-2 p-4">
                <div className="flex items-start gap-3">
                  {p.photo_url ? (
                    <a href={p.photo_url} target="_blank" rel="noreferrer" className="shrink-0">
                      {/* eslint-disable-next-line @next/next/no-img-element -- auth-gated API image */}
                      <img src={p.photo_url} alt={`Photo of ${p.title}`} loading="lazy" className="bg-muted size-16 rounded-md object-cover" />
                    </a>
                  ) : null}
                  <div className="min-w-0 flex-1">
                    <p className="font-medium break-words">{p.title}</p>
                    <p className="text-muted-foreground text-xs">
                      {p.location}
                      {p.assignee_name ? ` · ${p.assignee_name}` : ""}
                    </p>
                    {p.due_date ? (
                      <p className={late ? "text-destructive text-xs font-medium" : "text-muted-foreground text-xs"}>
                        Fix by {formatDayMonth(p.due_date)}
                        {late ? " · late" : ""}
                      </p>
                    ) : null}
                  </div>
                  <StatusChip status={p.status} />
                </div>
                {canEdit ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11 w-full"
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        setError(null);
                        try {
                          const res = await advancePunchAction(p.id, p.updated_at);
                          if (res.ok) {
                            setItems((list) => list.map((x) => (x.id === p.id ? res.row : x)));
                          } else if (isConflictResult(res)) {
                            setConflictOpen(true);
                          }
                        } catch {
                          setError(OFFLINE);
                        }
                      })
                    }
                  >
                    {PUNCH_NEXT_STEP[p.status]}
                  </Button>
                ) : null}
              </li>
            );
          })
        )}
      </ul>
      <ConflictDialog
        open={conflictOpen}
        onOpenChange={setConflictOpen}
        entityLabel="punch item"
        onReload={() => setItems(initial)}
      />
    </div>
  );
}
