import type { LocalUser } from "@/lib/auth/local-users";
import { oidcProviders } from "@/lib/auth/oidc";
import { isAdminRole } from "@/modules/users/roles-store";

type Env = Record<string, string | undefined>;

/**
 * `OIDC_PASSWORD_LOGIN=admins` (1.43): with Microsoft or Google sign-in set
 * up, only administrators may still use a password (to get back in if the
 * provider is down or misconfigured). Everyone else signs in with the
 * provider, so a leaver disabled there is locked out here too.
 */
export function passwordLoginAllowed(
  user: Pick<LocalUser, "role_id" | "role_name" | "role_ids" | "role_names">,
  env: Env = process.env
): boolean {
  if ((env.OIDC_PASSWORD_LOGIN ?? "").trim().toLowerCase() !== "admins") return true;
  const providers = oidcProviders(env);
  if (!providers.length) return true;
  const ids = user.role_ids?.length ? user.role_ids : [user.role_id];
  const names = user.role_names?.length ? user.role_names : [user.role_name];
  return isAdminRole(user.role_name, user.role_id) || ids.some((id, i) => isAdminRole(names[i] ?? null, id)) || names.some((n) => isAdminRole(n));
}

/** What to tell someone who must use the provider instead. */
export function passwordLoginRefusal(env: Env = process.env): string {
  const labels = oidcProviders(env).map((p) => p.label);
  return `Sign in with ${labels.join(" or ")} instead: this organisation does not use passwords here.`;
}
