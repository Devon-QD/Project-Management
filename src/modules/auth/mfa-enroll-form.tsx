"use client";

import { useEffect, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  beginLoginMfaEnrollmentAction,
  confirmLoginMfaEnrollmentAction,
} from "@/modules/auth/actions";

type Setup = { secret: string; formatted: string; otpauth: string };

/** First sign-in on a live database: enrol an authenticator before continuing. */
export function MfaEnrollForm() {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    void beginLoginMfaEnrollmentAction().then((res) => {
      if (res.ok)
        setSetup({
          secret: res.secret,
          formatted: res.formatted,
          otpauth: res.otpauth,
        });
      else setError(res.error);
    });
  }, []);

  if (!setup) {
    return error ? (
      <p className="text-destructive text-sm" role="alert">
        {error}
      </p>
    ) : (
      <p className="text-muted-foreground text-sm">
        Preparing authenticator setup…
      </p>
    );
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const code = String(new FormData(e.currentTarget).get("code") ?? "");
        setError(null);
        startTransition(async () => {
          const result = await confirmLoginMfaEnrollmentAction(
            code,
            setup.secret
          );
          if (!result.ok) {
            setError(result.error);
            return;
          }
          // Full load so middleware reads the re-signed cookie.
          window.location.assign(result.next ?? "/projects");
        });
      }}
    >
      <div className="space-y-2 text-sm">
        <p>
          Your account needs two-factor sign-in. Add this key to an
          authenticator app (Microsoft Authenticator, Google Authenticator,
          1Password…), then enter the 6-digit code it shows.
        </p>
        <p
          className="bg-muted rounded-md border px-3 py-2 font-mono text-sm tracking-wider break-all"
          data-testid="login-totp-secret"
        >
          {setup.formatted}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            void navigator.clipboard?.writeText(
              setup.formatted.replace(/\s/g, "")
            );
            setCopied(true);
          }}
        >
          {copied ? "Copied" : "Copy key"}
        </Button>{" "}
        <a className="text-sm underline" href={setup.otpauth}>
          Open in authenticator app
        </a>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="code">Authenticator code</Label>
        <Input
          id="code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          required
          placeholder="000000"
          className="rounded-none"
        />
      </div>
      {error ? (
        <p className="text-destructive text-sm" role="alert">
          {error}
        </p>
      ) : null}
      <Button type="submit" className="w-full" disabled={pending} size="lg">
        {pending ? "Verifying…" : "Turn on two-factor and continue"}
      </Button>
    </form>
  );
}
