"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import {
  CardFooter,
  densePadClass,
  floatSurfaceClass,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { EdgeLogo } from "@/components/brand/edge-logo";
import { DEFAULT_SIDEBAR_COLOR, resolveSidebarHex } from "@/lib/org/sidebar-brand";
import { ORG_THEMES, themeForStored, type OrgTheme } from "@/lib/org/themes";
import { cn } from "@/lib/utils";
import { updateOrgSettingsAction } from "@/modules/settings/org-actions";

type Props = {
  initialName: string;
  initialColor: string;
};

export function OrgSettingsForm({ initialName, initialColor }: Props) {
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState(initialName);
  const [color, setColor] = useState(() => {
    const theme = themeForStored(initialColor);
    return theme ? theme.sidebar : resolveSidebarHex(initialColor || DEFAULT_SIDEBAR_COLOR);
  });
  // A colour from the old free picker stays selectable until a theme is chosen.
  const [custom] = useState(() =>
    themeForStored(initialColor) ? null : resolveSidebarHex(initialColor || DEFAULT_SIDEBAR_COLOR)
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
          <legend className="text-sm font-medium">Theme</legend>
          <p className="text-muted-foreground text-xs">
            Sets the sidebar glass and the colour of buttons, links and
            highlights for everyone in this organisation.
          </p>
          <input type="hidden" name="sidebar_color" value={color} />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="org-theme-picker">
            {ORG_THEMES.map((t) => (
              <ThemeCard
                key={t.id}
                theme={t}
                checked={color === t.sidebar}
                onSelect={() => setColor(t.sidebar)}
              />
            ))}
            {custom ? (
              <ThemeCard
                theme={{
                  id: "custom",
                  name: "Current custom colour",
                  description: "From the old colour picker. Pick a theme to replace it.",
                  sidebar: custom,
                  primary: "#0f766e",
                  primaryDark: "#0f8a80",
                }}
                checked={color === custom}
                onSelect={() => setColor(custom)}
              />
            ) : null}
          </div>
        </fieldset>

        {error ? (
          <p className="text-destructive text-sm" role="alert">
            {error}
          </p>
        ) : null}
        {saved ? (
          <p className="text-health-on-track text-sm" role="status">
            Saved. Other open tabs pick up the new theme when they refresh.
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

function ThemeCard({
  theme,
  checked,
  onSelect,
}: {
  theme: OrgTheme;
  checked: boolean;
  onSelect: () => void;
}) {
  return (
    <label
      className={cn(
        "group bg-card relative flex cursor-pointer flex-col gap-3 rounded-lg border p-3 transition-[border-color,box-shadow] duration-200",
        "has-[:focus-visible]:ring-ring/50 has-[:focus-visible]:ring-3",
        checked
          ? "border-transparent shadow-[0_0_0_2px_var(--theme-primary)]"
          : "border-border hover:border-foreground/25"
      )}
      style={{ "--theme-primary": theme.primary } as React.CSSProperties}
      data-theme-option={theme.id}
    >
      <input
        type="radio"
        name="org-theme"
        value={theme.id}
        checked={checked}
        onChange={onSelect}
        className="sr-only"
      />
      <span
        aria-hidden
        className="flex h-20 overflow-hidden rounded-md border border-black/5 bg-[#f6f7f9]"
      >
        {theme.rail === "soft" ? (
          <span
            className="flex w-[34%] flex-col gap-1.5 border-r border-black/5 p-2"
            style={{ background: theme.sidebar }}
          >
            <EdgeLogo className="size-3.5 text-[#5b3cf0]" />
            <span className="h-1.5 w-4/5 rounded-sm bg-white shadow-[0_1px_2px_rgba(15,23,42,0.12)]" />
            <span className="h-1.5 w-3/5 rounded-sm bg-[#111827]/20" />
            <span className="h-1.5 w-2/3 rounded-sm bg-[#111827]/20" />
          </span>
        ) : (
          <span
            className="flex w-[34%] flex-col gap-1.5 p-2"
            style={{
              background: `linear-gradient(180deg, ${theme.sidebar}, color-mix(in srgb, ${theme.sidebar} 78%, #000))`,
            }}
          >
            <EdgeLogo className="size-3.5 text-[#b9a9ff]" />
            <span className="h-1.5 w-4/5 rounded-sm bg-white/90" />
            <span className="h-1.5 w-3/5 rounded-sm bg-white/35" />
            <span className="h-1.5 w-2/3 rounded-sm bg-white/35" />
          </span>
        )}
        <span className="flex flex-1 flex-col gap-1.5 p-2">
          <span className="h-2 w-1/2 rounded-sm bg-[#1b2635]/70" />
          <span className="flex gap-1">
            <span className="h-5 flex-1 rounded-sm border border-black/10 bg-white" />
            <span className="h-5 flex-1 rounded-sm border border-black/10 bg-white" />
          </span>
          <span className="mt-auto flex items-center gap-1.5">
            <span className="h-1.5 flex-1 rounded-full bg-black/10">
              <span
                className="block h-full w-2/5 rounded-full"
                style={{ background: theme.accent ?? theme.primary }}
              />
            </span>
            <span className="h-4 w-9 rounded-sm" style={{ background: theme.primary }} />
          </span>
        </span>
      </span>
      <span className="flex items-start gap-2">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{theme.name}</span>
          <span className="text-muted-foreground block text-xs">{theme.description}</span>
        </span>
        <span
          aria-hidden
          className={cn(
            "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border",
            checked ? "border-transparent" : "border-foreground/30"
          )}
          style={checked ? { background: theme.primary } : undefined}
        >
          {checked ? <span className="size-1.5 rounded-full bg-white" /> : null}
        </span>
      </span>
    </label>
  );
}
