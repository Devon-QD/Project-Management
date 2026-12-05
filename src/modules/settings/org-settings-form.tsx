"use client";

import { useState, useTransition } from "react";

import { HsvColorPicker } from "@/components/settings/hsv-color-picker";
import { Button } from "@/components/ui/button";
import {
  CardFooter,
  densePadClass,
  floatSurfaceClass,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  DEFAULT_SIDEBAR_COLOR,
  resolveSidebarHex,
} from "@/lib/org/sidebar-brand";
import { cn } from "@/lib/utils";
import { updateOrgSettingsAction } from "@/modules/settings/org-actions";

type Props = {
  initialName: string;
  initialColor: string;
};

export function OrgSettingsForm({ initialName, initialColor }: Props) {
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState(initialName);
  const [color, setColor] = useState(() =>
    resolveSidebarHex(initialColor || DEFAULT_SIDEBAR_COLOR)
  );
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  return (
    <form
      className={cn(floatSurfaceClass, densePadClass, "max-w-2xl")}
      action={(fd) => {
        fd.set("display_name", name);
        fd.set("sidebar_color", color);
        setError(null);
        setSaved(false);
        startTransition(async () => {
          const res = await updateOrgSettingsAction(fd);
          if (!res.ok) {
            setError(res.error);
            return;
          }
          setSaved(true);
        });
      }}
    >
      <div className="space-y-6">
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">Organization name</span>
          <span className="text-muted-foreground text-xs">
            Shown in the sidebar header and on the sign-in card. Leave empty to
            keep the default EdgeProjects label.
          </span>
          <Input
            name="display_name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="EdgeProjects"
            maxLength={80}
            data-testid="org-display-name"
          />
        </label>

        <fieldset className="space-y-3">
          <legend className="text-sm font-medium">Sidebar colour</legend>
          <p className="text-muted-foreground text-xs">
            Frosted glass in light mode and tinted sidebar in dark — both follow
            your pick with contrast-safe nav text.
          </p>
          <input type="hidden" name="sidebar_color" value={color} />
          <HsvColorPicker value={color} onChange={setColor} />
        </fieldset>

        {error ? (
          <p className="text-destructive text-sm" role="alert">
            {error}
          </p>
        ) : null}
        {saved ? (
          <p className="text-health-on-track text-sm" role="status">
            Saved — refresh any open tab to see the sidebar update.
          </p>
        ) : null}
      </div>

      <CardFooter>
        <Button
          type="submit"
          disabled={pending}
          data-testid="org-settings-save"
        >
          {pending ? "Saving…" : "Save organization settings"}
        </Button>
      </CardFooter>
    </form>
  );
}
