"use client";

import { useEffect, useState, useTransition } from "react";

import { ConflictDialog, isConflictResult } from "@/components/live/conflict-dialog";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  advancePunchAction,
  createPunchAction,
} from "@/modules/field-control/actions";
import type { PunchItem } from "@/modules/field-control/store";

export function PunchSiteClient({
  projectId,
  initial,
  canEdit,
}: {
  projectId: string;
  initial: PunchItem[];
  canEdit: boolean;
}) {
  const [items, setItems] = useState(initial);
  const [pending, start] = useTransition();
  const [conflictOpen, setConflictOpen] = useState(false);

  useEffect(() => {
    setItems(initial);
  }, [initial]);
  const open = items.filter((p) => p.status !== "closed");

  return (
    <div className="mx-auto max-w-lg space-y-4" data-testid="punch-site">
      {canEdit ? (
        <form
          className="grid gap-3 rounded-none border p-4"
          action={(fd) =>
            start(async () => {
              const res = await createPunchAction(fd);
              if (res.ok) setItems((list) => [res.row, ...list]);
            })
          }
        >
          <input type="hidden" name="project_id" value={projectId} />
          <Input
            name="title"
            placeholder="Punch item"
            required
            className="h-12 rounded-none text-base"
            data-testid="punch-site-title"
          />
          <Input
            name="location"
            placeholder="Location"
            className="h-12 rounded-none text-base"
          />
          <Button type="submit" disabled={pending} className="h-12 rounded-none text-base">
            Add punch
          </Button>
        </form>
      ) : null}
      <ul className="divide-y rounded-none border">
        {open.length === 0 ? (
          <li className="text-muted-foreground p-4 text-sm">No open punch items.</li>
        ) : (
          open.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-2 p-4">
              <div className="min-w-0">
                <p className="font-medium">{p.title}</p>
                <p className="text-muted-foreground text-xs">
                  {p.location} · {p.status.replace(/_/g, " ")}
                </p>
              </div>
              {canEdit && p.status !== "closed" ? (
                <Button
                  type="button"
                  size="sm"
                  className="h-11 rounded-none"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const res = await advancePunchAction(p.id, p.updated_at);
                      if (res.ok) {
                        setItems((list) =>
                          list.map((x) => (x.id === p.id ? res.row : x))
                        );
                      } else if (isConflictResult(res)) {
                        setConflictOpen(true);
                      }
                    })
                  }
                >
                  Advance
                </Button>
              ) : null}
            </li>
          ))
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
