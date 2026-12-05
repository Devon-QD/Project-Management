/**
 * Boot guard (1.26.0): refuse to start an internet-facing install that is
 * set up unsafely. "Internet-facing" means its public URL is https or it is a
 * hosted customer install (`PM_TU_PROVISION=customer`). A plain-http LAN
 * install, like the office one at http://10.1.1.40:3001, is never refused.
 */

import {
  isCustomerProvision,
  publicUrlIsHttps,
  runtimePublicUrl,
} from "@/lib/install/config";

type Env = Record<string, string | undefined>;

export const MIN_AUTH_SECRET_LENGTH = 32;
/** `EX_CONFIG`: scripts/pm-tu-serve.mjs stops the whole cluster on it. */
export const BOOT_GUARD_EXIT_CODE = 78;

const SAMPLE_EMAIL_RE = /@pm-tu\.local$/i;

function truthy(raw: string | undefined) {
  const v = (raw ?? "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "on" || v === "yes";
}

/**
 * The fixed MFA code 123456 is accepted: `PM_TU_LOCAL_MFA_BYPASS` is on, or
 * `PM_TU_REQUIRE_PG` is not 1 (dev benches accept it for anyone without an
 * authenticator). Mirrors `mfaFallbackAllowed` in modules/auth/actions.ts.
 */
export function mfaBypassOn(e: Env) {
  return truthy(e.PM_TU_LOCAL_MFA_BYPASS) || e.PM_TU_REQUIRE_PG !== "1";
}

export type BootGuardInput = {
  /** Defaults to process.env (and the build-time NEXT_PUBLIC_APP_URL). */
  env?: Env;
  /** Accounts in the database; the sample-account check runs when given. */
  users?: { email: string; status?: string }[] | null;
};

/** Why this install must not start; empty when it may. */
export function bootGuardProblems(input: BootGuardInput = {}): string[] {
  const e = input.env ?? (process.env as Env);
  const https = input.env ? publicUrlIsHttps(e) : publicUrlIsHttps();
  const customer = isCustomerProvision(e);
  const exposed = https || customer;
  const problems: string[] = [];

  if (https && mfaBypassOn(e)) {
    problems.push(
      "The public URL is https but the MFA bypass is on: the fixed code 123456 would be accepted. " +
        "Unset PM_TU_LOCAL_MFA_BYPASS and set PM_TU_REQUIRE_PG=1."
    );
  }
  if (exposed) {
    const secret = (e.AUTH_SECRET ?? "").trim();
    if (secret.length < MIN_AUTH_SECRET_LENGTH) {
      problems.push(
        `AUTH_SECRET must be at least ${MIN_AUTH_SECRET_LENGTH} characters on an internet-facing install ` +
          `(it is ${secret.length}). Generate one with: openssl rand -base64 48`
      );
    }
  }
  if (customer && !runtimePublicUrl(e)) {
    problems.push(
      "PM_TU_PROVISION=customer needs PM_TU_PUBLIC_URL (for example https://acme.example.com), " +
        "so invite links and emails point at the customer's address."
    );
  }
  if (exposed && input.users) {
    const samples = input.users
      .filter((u) => SAMPLE_EMAIL_RE.test(u.email) && u.status !== "deactivated")
      .map((u) => u.email);
    if (samples.length) {
      problems.push(
        `Sample accounts with known passwords exist: ${samples.join(", ")}. ` +
          "Delete or deactivate them before exposing the app, or start from an empty database with PM_TU_PROVISION=customer."
      );
    }
  }
  return problems;
}

export class BootGuardError extends Error {
  readonly bootGuard = true;
  readonly problems: string[];
  constructor(problems: string[]) {
    super(
      `[boot-guard] refusing to start:\n${problems.map((p) => `  - ${p}`).join("\n")}`
    );
    this.name = "BootGuardError";
    this.problems = problems;
  }
}

/** Throw BootGuardError (after logging it) when the install is unsafe. */
export function enforceBootGuard(input: BootGuardInput = {}) {
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const problems = bootGuardProblems(input);
  if (!problems.length) return;
  const err = new BootGuardError(problems);
  console.error(err.message);
  throw err;
}
