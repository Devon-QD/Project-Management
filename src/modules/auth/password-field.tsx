"use client";

import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";

/** Password input with show/hide and the "Forgot password?" hint. */
export function PasswordField() {
  const [show, setShow] = useState(false);
  const [help, setHelp] = useState(false);
  return (
    <div className="pm-auth-field">
      <div className="pm-auth-label-row">
        <label htmlFor="password" className="pm-auth-label">
          Password
        </label>
        <button
          type="button"
          className="pm-auth-link"
          aria-expanded={help}
          onClick={() => setHelp((v) => !v)}
        >
          Forgot password?
        </button>
      </div>
      <div className="pm-auth-input-wrap">
        <input
          id="password"
          name="password"
          type={show ? "text" : "password"}
          autoComplete="current-password"
          required
          placeholder="Enter your password"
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
      {help ? (
        <p className="pm-auth-help" role="note">
          Ask your administrator to send you a reset link from Settings → Users. The link lets
          you choose a new password; it works once and lasts 72 hours.
        </p>
      ) : null}
    </div>
  );
}
