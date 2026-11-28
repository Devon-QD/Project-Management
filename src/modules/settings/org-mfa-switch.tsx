"use client";

import { useState, useTransition } from "react";

import { cn } from "@/lib/utils";
import { setOrgMfaEnabledAction } from "@/modules/settings/org-actions";

type Props = {
  initialEnabled: boolean;
};

export function OrgMfaSwitch({ initialEnabled }: Props) {
  const [pending, start] = useTransition();
  const [enabled, setEnabled] = useState(initialEnabled);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="space-y-3" data-testid="org-mfa-card">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-medium" id="org-mfa-label">
            Require 2FA at sign-in
          </p>
          <p
            className="text-muted-foreground text-xs"
            data-testid="org-mfa-state"
          >
            {enabled
              ? "On — authenticator step after password"
              : "Off — password only"}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-labelledby="org-mfa-label"
          disabled={pending}
          data-testid="org-mfa-switch"
          className={cn(
            "relative inline-flex h-7 w-12 shrink-0 items-center rounded-none border border-border",
            "shadow-[0_1px_2px_rgba(24,24,27,0.06),0_8px_24px_rgba(24,24,27,0.08)]",
            "backdrop-blur-[20px] transition-colors",
            "focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none",
            "disabled:cursor-not-allowed disabled:opacity-50",
            enabled ? "bg-primary/80" : "bg-muted/80"
          )}
          onClick={() => {
            const next = !enabled;
            setEnabled(next);
            setError(null);
            start(async () => {
              const res = await setOrgMfaEnabledAction(next);
              if (!res.ok) {
                setEnabled(!next);
                setError(res.error);
              }
            });
          }}
        >
          <span
            className={cn(
              "inline-block size-5 rounded-none bg-card shadow-sm transition-transform",
              enabled ? "translate-x-6" : "translate-x-1"
            )}
            aria-hidden
          />
        </button>
      </div>

      {error ? (
        <p className="text-destructive text-sm" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
