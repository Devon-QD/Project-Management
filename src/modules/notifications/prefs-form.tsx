"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import {
  CardFooter,
  densePadClass,
  floatSurfaceClass,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { saveNotificationPrefsAction } from "@/modules/notifications/actions";
import type { UserNotificationPrefs } from "@/modules/notifications/rules";

/**
 * Task changes on my projects (1.54.0). Ticked = pop-up (and email for
 * flags); unticked = the bell and the digest only.
 */
const TASK_CHANGE_TOGGLES: { key: string; label: string }[] = [
  { key: "task.flagged", label: "A task is flagged At risk or Blocked (pop-up and email)" },
  { key: "task.back_on_track", label: "A task is back on track (pop-up)" },
  { key: "task.completed", label: "A task is completed (pop-up)" },
  { key: "task.changes_summary", label: "Many tasks change at once, e.g. a schedule import (pop-up)" },
];

export function NotificationPrefsForm({
  initial,
}: {
  initial: UserNotificationPrefs;
}) {
  const [prefs, setPrefs] = useState(initial);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <form
      className={cn(floatSurfaceClass, densePadClass, "grid max-w-md")}
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const next = await saveNotificationPrefsAction(prefs);
          setPrefs(next);
          setStatus("Saved.");
        });
      }}
    >
      <div className="grid gap-4">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={prefs.email_enabled}
            onChange={(e) =>
              setPrefs((p) => ({ ...p, email_enabled: e.target.checked }))
            }
          />
          Instant email enabled
        </label>
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label>Quiet hours start</Label>
            <Input
              value={prefs.quiet_hours_start ?? ""}
              onChange={(e) =>
                setPrefs((p) => ({ ...p, quiet_hours_start: e.target.value }))
              }
              placeholder="19:00"
            />
          </div>
          <div className="grid gap-2">
            <Label>Quiet hours end</Label>
            <Input
              value={prefs.quiet_hours_end ?? ""}
              onChange={(e) =>
                setPrefs((p) => ({ ...p, quiet_hours_end: e.target.value }))
              }
              placeholder="06:00"
            />
          </div>
        </div>
        <fieldset className="grid gap-2" data-testid="task-change-prefs">
          <legend className="mb-1 text-sm font-medium">Task changes on my projects</legend>
          <p className="text-muted-foreground text-xs">
            Every change a teammate makes to a task on your project teams goes to
            your bell. Untick one to keep it in the bell and the digest only.
          </p>
          {TASK_CHANGE_TOGGLES.map((t) => (
            <label key={t.key} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={!prefs.muted_events.includes(t.key)}
                onChange={(e) =>
                  setPrefs((p) => ({
                    ...p,
                    muted_events: e.target.checked
                      ? p.muted_events.filter((k) => k !== t.key)
                      : [...p.muted_events, t.key],
                  }))
                }
              />
              {t.label}
            </label>
          ))}
        </fieldset>
        <div className="grid gap-2">
          <Label>Digest</Label>
          <p className="text-muted-foreground text-xs">
            One email at 07:00 with the task changes you have not seen yet
            (weekly: on Mondays).
          </p>
          <select
            className="border-input bg-background h-9 rounded-md border px-3 text-sm"
            value={prefs.digest}
            onChange={(e) =>
              setPrefs((p) => ({
                ...p,
                digest: e.target.value as UserNotificationPrefs["digest"],
              }))
            }
          >
            <option value="off">Off</option>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
          </select>
        </div>
        {status ? (
          <p className="text-muted-foreground text-sm">{status}</p>
        ) : null}
      </div>
      <CardFooter>
        <Button type="submit" disabled={pending}>
          Save preferences
        </Button>
      </CardFooter>
    </form>
  );
}
