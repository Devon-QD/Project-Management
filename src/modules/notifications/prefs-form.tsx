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
        <div className="grid gap-2">
          <Label>Digest</Label>
          <select
            className="border-input bg-background h-9 rounded-none border px-3 text-sm"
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
