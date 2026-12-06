import { densePadClass, floatSurfaceClass } from "@/components/ui/card";
import { oidcConfigProblems, oidcProviders, oidcRedirectUri } from "@/lib/auth/oidc";
import { allowedDomains, groupRoleMap } from "@/lib/auth/oidc-login";
import { cn } from "@/lib/utils";

type Env = Record<string, string | undefined>;

/**
 * Settings → Security: Microsoft / Google sign-in as this install has it
 * (1.43). Read-only: the keys live in the install's environment, not here.
 */
export function SsoStatusCard({ origin, env = process.env }: { origin: string; env?: Env }) {
  const providers = oidcProviders(env);
  const problems = oidcConfigProblems(env);
  const domains = allowedDomains(env);
  const groups = groupRoleMap(env);
  const autoCreate = env.OIDC_AUTO_CREATE === "1";
  const passwords = (env.OIDC_PASSWORD_LOGIN ?? "").trim().toLowerCase() === "admins" ? "Administrators only" : "Everyone";
  return (
    <section className={cn(floatSurfaceClass, densePadClass, "max-w-2xl space-y-4")} data-testid="sso-status-card">
      <div>
        <h2 className="text-base font-semibold">Sign in with Microsoft or Google</h2>
        <p className="text-sm text-muted-foreground">
          {providers.length
            ? `On: people can sign in with ${providers.map((p) => p.label).join(" and ")}.`
            : "Off. Your IT administrator turns it on in the install's settings (see docs/sso-entra.md)."}
        </p>
      </div>
      {problems.length ? (
        <ul className="list-disc space-y-1 pl-5 text-sm text-destructive" data-testid="sso-problems">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      ) : null}
      {providers.length ? (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2 text-sm">
          {providers.map((p) => (
            <div key={p.id} className="contents">
              <dt className="text-muted-foreground">{p.label} redirect URI</dt>
              <dd className="break-all font-mono text-xs" data-testid={`sso-redirect-${p.id}`}>
                {oidcRedirectUri(origin, p.id)}
              </dd>
            </div>
          ))}
          <dt className="text-muted-foreground">Email domains</dt>
          <dd>{domains.length ? domains.join(", ") : "Any in your tenant"}</dd>
          <dt className="text-muted-foreground">New people</dt>
          <dd>
            {autoCreate
              ? `Get an account on first sign-in${env.OIDC_DEFAULT_ROLE ? ` (${env.OIDC_DEFAULT_ROLE} unless a group says otherwise)` : " when a group gives them a role"}`
              : "Need an account first (Settings → Users, by email)"}
          </dd>
          <dt className="text-muted-foreground">Roles from groups</dt>
          <dd>
            {groups.size
              ? `${groups.size} group${groups.size === 1 ? "" : "s"} mapped${env.OIDC_REQUIRE_GROUP === "1" ? "; only their members may sign in" : ""}`
              : "None: roles are set here"}
          </dd>
          <dt className="text-muted-foreground">Passwords</dt>
          <dd>{passwords}</dd>
        </dl>
      ) : null}
    </section>
  );
}
