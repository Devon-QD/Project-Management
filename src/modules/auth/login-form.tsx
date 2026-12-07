import { LogIn } from "lucide-react";

import { PasswordField } from "@/modules/auth/password-field";

type Props = { error?: string; nextPath?: string; autoFocus?: boolean };

export function LoginForm({ error, nextPath, autoFocus = true }: Props) {
  return (
    <form className="pm-auth-form" method="post" action="/api/auth/login">
      {nextPath && nextPath !== "/" ? (
        <input type="hidden" name="next" value={nextPath} />
      ) : null}
      <div className="pm-auth-field">
        <label htmlFor="email" className="pm-auth-label">
          Email or username
        </label>
        <input
          id="email"
          name="email"
          type="text"
          inputMode="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          autoComplete="username"
          required
          autoFocus={autoFocus}
          placeholder="name@organization.org"
          className="pm-auth-input"
        />
      </div>
      <PasswordField />
      <label className="pm-auth-check">
        <input type="checkbox" name="remember" />
        Remember this device for 30 days
      </label>
      {error ? (
        <p className="pm-auth-error" role="alert">
          {error}
        </p>
      ) : null}
      <button type="submit" className="pm-auth-submit">
        <LogIn className="size-4" aria-hidden />
        Sign in
      </button>
    </form>
  );
}
