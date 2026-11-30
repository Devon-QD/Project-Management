"use client";

import { useMemo, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import {
  CardFooter,
  densePadClass,
  floatSurfaceClass,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  createMasterAction,
  updateMasterAction,
} from "@/modules/schedule/master-actions";

export type MasterFormProject = {
  id: string;
  code: string;
  name: string;
  status: string;
};

export type MasterFormMember = {
  project_id: string;
  wbs_prefix: string;
};

type Props = {
  masterId?: string;
  initialName?: string;
  initialDescription?: string;
  initialMembers?: MasterFormMember[];
  projects: MasterFormProject[];
};

export function MasterForm({
  masterId,
  initialName = "",
  initialDescription = "",
  initialMembers = [],
  projects,
}: Props) {
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState(initialDescription);
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(initialMembers.map((m) => m.project_id))
  );
  const [prefixes, setPrefixes] = useState<Record<string, string>>(() =>
    Object.fromEntries(initialMembers.map((m) => [m.project_id, m.wbs_prefix]))
  );
  const [error, setError] = useState<string | null>(null);

  const members = useMemo(
    () =>
      projects
        .filter((p) => selected.has(p.id))
        .map((p) => ({
          project_id: p.id,
          wbs_prefix: prefixes[p.id]?.trim() || undefined,
        })),
    [projects, selected, prefixes]
  );

  function toggle(id: string, checked: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        const result = masterId
          ? await updateMasterAction({
              id: masterId,
              name,
              description,
              members,
            })
          : await createMasterAction({ name, description, members });
        if (!result.ok) {
          if (
            "openMastersList" in result &&
            result.openMastersList &&
            result.master?.id
          ) {
            window.location.assign(`/masters/${result.master.id}`);
            return;
          }
          setError(result.error);
          return;
        }
        // Hard nav — soft router.push can 404 on another of the 8 workers.
        window.location.assign(`/masters/${result.master.id}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(
          /Failed to find Server Action|older or newer deployment/i.test(msg)
            ? "The app was updated. Hard-refresh this page (Ctrl+Shift+R), then save again."
            : msg || "Could not save master."
        );
      }
    });
  }

  return (
    <form
      onSubmit={onSubmit}
      className={cn(floatSurfaceClass, densePadClass, "max-w-3xl")}
      data-testid="master-form"
    >
      <div className="space-y-6">
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">Name</span>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            maxLength={200}
            placeholder="2026 Housing Programme"
            className="rounded-none"
            data-testid="master-name"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">Description</span>
          <span className="text-muted-foreground text-xs">
            Optional. Membership is a view — tasks stay on each project.
          </span>
          <Input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={2000}
            className="rounded-none"
            data-testid="master-description"
          />
        </label>

        <fieldset className="space-y-3">
          <legend className="text-sm font-medium">Member projects</legend>
          <p className="text-muted-foreground text-xs">
            One project can sit in several masters. Adding or removing here
            does not copy or delete tasks. Optional WBS prefix limits the view
            (for example 1.2).
          </p>
          {projects.length === 0 ? (
            <p className="text-muted-foreground text-sm" role="status">
              No live projects to add.
            </p>
          ) : (
            <ul className="divide-border divide-y border" data-testid="master-project-list">
              {projects.map((p) => {
                const on = selected.has(p.id);
                return (
                  <li
                    key={p.id}
                    className="flex flex-wrap items-center gap-3 px-3 py-2.5"
                  >
                    <label className="flex min-w-0 flex-1 items-center gap-3 text-sm">
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={(e) => toggle(p.id, e.target.checked)}
                        className="border-input size-4 shrink-0 rounded-none border accent-primary"
                        data-testid={`master-project-${p.id}`}
                      />
                      <span className="text-muted-foreground font-mono text-xs">
                        {p.code}
                      </span>
                      <span className="min-w-0 truncate">{p.name}</span>
                    </label>
                    {on ? (
                      <Input
                        value={prefixes[p.id] ?? ""}
                        onChange={(e) =>
                          setPrefixes((prev) => ({
                            ...prev,
                            [p.id]: e.target.value,
                          }))
                        }
                        placeholder="WBS prefix"
                        aria-label={`WBS prefix for ${p.code}`}
                        className="h-7 w-28 rounded-none text-xs"
                      />
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </fieldset>

        {error ? (
          <p className="text-destructive text-sm" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <CardFooter>
        <Button type="submit" disabled={pending} data-testid="master-save">
          {pending ? "Saving…" : masterId ? "Save master" : "Create master"}
        </Button>
      </CardFooter>
    </form>
  );
}
