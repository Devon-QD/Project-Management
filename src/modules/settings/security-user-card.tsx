"use client";

import { useState, useTransition } from "react";

import { RoleAvatar, RoleDot } from "@/components/role-avatar";
import { Button } from "@/components/ui/button";
import { densePadClass, floatSurfaceClass } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formFieldClass } from "@/lib/control-styles";
import { cn } from "@/lib/utils";
import { OrgMfaSwitch } from "@/modules/settings/org-mfa-switch";
import {
  beginTotpEnrollmentAction,
  cancelTotpEnrollmentAction,
  confirmTotpEnrollmentAction,
  disableTotpAction,
} from "@/modules/settings/totp-actions";

type UserInfo = {
  fullName: string;
  email: string;
  roleName: string;
};

type Props = {
  user: UserInfo;
  orgMfaEnabled: boolean;
  totpEnrolled: boolean;
};

export function SecurityUserCard({
  user,
  orgMfaEnabled,
  totpEnrolled: initialEnrolled,
}: Props) {
  const [pending, start] = useTransition();
  const [enrolled, setEnrolled] = useState(initialEnrolled);
  const [setup, setSetup] = useState<{
    secret: string;
    formatted: string;
    otpauth: string;
  } | null>(null);
  const [code, setCode] = useState("");
  const [disabling, setDisabling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<"secret" | "uri" | null>(null);

  function resetForm() {
    setCode("");
    setError(null);
    setCopied(null);
  }

  return (
    <section
      className={cn(floatSurfaceClass, densePadClass, "max-w-2xl space-y-5")}
      data-testid="security-user-card"
    >
      <div className="flex items-start gap-3">
        <RoleAvatar
          name={user.fullName}
          role={user.roleName}
          className="rounded-none"
        />
        <div className="min-w-0">
          <h2 className="font-heading text-foreground text-base font-semibold">
            {user.fullName}
          </h2>
          <p className="text-muted-foreground truncate text-xs">{user.email}</p>
          <p className="mt-1 flex flex-wrap items-center gap-1.5">
            <RoleDot role={user.roleName} />
            <span className="text-xs">{user.roleName}</span>
            <span className="text-muted-foreground text-xs">·</span>
            <span className="text-xs" data-testid="user-totp-status">
              {enrolled ? "Authenticator on" : "Authenticator not set up"}
            </span>
          </p>
        </div>
      </div>

      <OrgMfaSwitch initialEnabled={orgMfaEnabled} />

      <div className="border-border space-y-3 border-t pt-4" data-testid="user-totp">
        <div className="space-y-1">
          <h3 className="text-sm font-medium">Authenticator (TOTP)</h3>
          <p className="text-muted-foreground text-xs leading-snug">
            Per-account app codes. Sign-in only asks for them when the org switch
            above is on.
          </p>
        </div>

        {enrolled && !disabling ? (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            data-testid="totp-disable-start"
            onClick={() => {
              resetForm();
              setDisabling(true);
            }}
          >
            Turn off authenticator
          </Button>
        ) : null}

        {!enrolled && !setup ? (
          <Button
            type="button"
            disabled={pending}
            data-testid="totp-setup-start"
            onClick={() => {
              resetForm();
              start(async () => {
                const res = await beginTotpEnrollmentAction();
                if (!res.ok) {
                  setError(res.error ?? "Could not start authenticator setup.");
                  return;
                }
                setSetup({
                  secret: res.secret,
                  formatted: res.formatted,
                  otpauth: res.otpauth,
                });
              });
            }}
          >
            {pending ? "Preparing…" : "Set up authenticator"}
          </Button>
        ) : null}

        {setup ? (
          <div className="space-y-3">
            <div className={formFieldClass}>
              <Label htmlFor="totp-secret">Secret</Label>
              <p
                id="totp-secret"
                data-testid="totp-secret"
                className="border-border bg-muted/40 rounded-none border px-2.5 py-2 font-mono text-sm tracking-wide"
              >
                {setup.formatted}
              </p>
              <p className="text-muted-foreground text-xs">
                Add this key in your authenticator app, then enter the 6-digit
                code it shows.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="totp-copy-secret"
                onClick={() => {
                  void navigator.clipboard.writeText(
                    setup.formatted.replace(/\s/g, "")
                  );
                  setCopied("secret");
                }}
              >
                {copied === "secret" ? "Copied secret" : "Copy secret"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="totp-copy-otpauth"
                onClick={() => {
                  void navigator.clipboard.writeText(setup.otpauth);
                  setCopied("uri");
                }}
              >
                {copied === "uri" ? "Copied otpauth" : "Copy otpauth URI"}
              </Button>
            </div>
            <div className={formFieldClass}>
              <Label htmlFor="totp-setup-code">Authenticator code</Label>
              <Input
                id="totp-setup-code"
                data-testid="totp-setup-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="000000"
                value={code}
                className="max-w-40 rounded-none"
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                disabled={pending || code.replace(/\s/g, "").length !== 6}
                data-testid="totp-setup-confirm"
                onClick={() => {
                  setError(null);
                  start(async () => {
                    const res = await confirmTotpEnrollmentAction(
                      code,
                      setup.secret
                    );
                    if (!res.ok) {
                      setError(res.error ?? "Could not confirm authenticator.");
                      return;
                    }
                    setEnrolled(true);
                    setSetup(null);
                    resetForm();
                  });
                }}
              >
                {pending ? "Confirming…" : "Confirm"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                data-testid="totp-setup-cancel"
                onClick={() => {
                  start(async () => {
                    await cancelTotpEnrollmentAction();
                    setSetup(null);
                    resetForm();
                  });
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : null}

        {disabling ? (
          <div className="space-y-3">
            <div className={formFieldClass}>
              <Label htmlFor="totp-disable-code">Authenticator code</Label>
              <Input
                id="totp-disable-code"
                data-testid="totp-disable-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="000000"
                value={code}
                className="max-w-40 rounded-none"
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="destructive"
                disabled={pending || code.replace(/\s/g, "").length !== 6}
                data-testid="totp-disable-confirm"
                onClick={() => {
                  setError(null);
                  start(async () => {
                    const res = await disableTotpAction(code);
                    if (!res.ok) {
                      setError(res.error ?? "Could not turn off authenticator.");
                      return;
                    }
                    setEnrolled(false);
                    setDisabling(false);
                    resetForm();
                  });
                }}
              >
                {pending ? "Turning off…" : "Turn off"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  setDisabling(false);
                  resetForm();
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : null}

        {error ? (
          <p className="text-destructive text-sm" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </section>
  );
}
