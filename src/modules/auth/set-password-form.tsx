"use client";

import { Eye, EyeOff, KeyRound } from "lucide-react";
import { useState, useTransition } from "react";

import { acceptAccountLinkAction } from "@/modules/auth/account-link-actions";

/** Keep in sync with DEFAULT_AUTH_POLICY.password_min_length (server). */
const PASSWORD_MIN_LENGTH = 12;

type Props = {
  token: string;
  email: string;
  purpose: "invite" | "reset" | "setup";
};

/** Choose your own password from a single-use invite / reset link. */
export function SetPasswordForm({ token, email, purpose }: Props) {
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [spent, setSpent] = useState(false);
  const [pending, start] = useTransition();

  if (spent) {
    return (
      <div className="pm-auth-form">
        <p className="pm-auth-error" role="alert" data-testid="set-password-error">
          {error}
        </p>
        <a className="pm-auth-submit" href="/login">
          Go to sign in
        </a>
      </div>
    );
  }

  return (
    <form
      className="pm-auth-form"
      data-testid="set-password-form"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        setError(null);
        start(async () => {
          const res = await acceptAccountLinkAction({
            token,
            password: String(data.get("password") ?? ""),
            confirmPassword: String(data.get("confirmPassword") ?? ""),
          });
          if (!res.ok) {
            setError(res.error);
            setSpent(Boolean(res.spent));
            return;
          }
          window.location.assign("/login?password_set=1");
        });
      }}
    >
      <div className="pm-auth-field">
        <label htmlFor="email" className="pm-auth-label">
          Email
        </label>
        <input
          id="email"
          name="username"
          type="email"
          autoComplete="username"
          readOnly
          value={email}
          className="pm-auth-input"
          data-testid="set-password-email"
        />
      </div>
      <div className="pm-auth-field">
        <label htmlFor="password" className="pm-auth-label">
          {purpose === "reset" ? "New password" : "Choose a password"}
        </label>
        <div className="pm-auth-input-wrap">
          <input
            id="password"
            name="password"
            type={show ? "text" : "password"}
            autoComplete="new-password"
            required
            minLength={PASSWORD_MIN_LENGTH}
            autoFocus
            className="pm-auth-input pm-auth-input--icon"
          />
          <button
            type="button"
            className="pm-auth-eye"
            aria-label={show ? "Hide characters" : "Show characters"}
            aria-pressed={show}
            onClick={() => setShow((v) => !v)}
          >
            {show ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
          </button>
        </div>
        <p className="pm-auth-help">At least {PASSWORD_MIN_LENGTH} characters.</p>
      </div>
      <div className="pm-auth-field">
        <label htmlFor="confirmPassword" className="pm-auth-label">
          Confirm password
        </label>
        <input
          id="confirmPassword"
          name="confirmPassword"
          type={show ? "text" : "password"}
          autoComplete="new-password"
          required
          minLength={PASSWORD_MIN_LENGTH}
          className="pm-auth-input"
        />
      </div>
      {error ? (
        <p className="pm-auth-error" role="alert" data-testid="set-password-error">
          {error}
        </p>
      ) : null}
      <button type="submit" className="pm-auth-submit" disabled={pending}>
        <KeyRound className="size-4" aria-hidden />
        {pending ? "Saving…" : "Save password"}
      </button>
    </form>
  );
}
