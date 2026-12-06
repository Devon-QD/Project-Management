import { redirect } from "next/navigation";

import { oidcProviders } from "@/lib/auth/oidc";
import { safeNextPath } from "@/lib/auth/request-url";
import { APP_NAME } from "@/lib/constants";
import { loginBrandName } from "@/lib/org/settings-store";
import { getSession } from "@/modules/auth/actions";
import { AuthCard } from "@/modules/auth/auth-card";
import { LoginForm } from "@/modules/auth/login-form";
import { SsoButtons } from "@/modules/auth/sso-buttons";

type Props = {
  searchParams: Promise<{
    signed_out?: string;
    error?: string;
    next?: string;
    password_set?: string;
  }>;
};

export default async function LoginPage({ searchParams }: Props) {
  const { signed_out, error, next, password_set } = await searchParams;
  const session = await getSession();
  if (session?.mfa_required && !session.mfa_ok) redirect("/login/mfa");
  if (session?.mfa_ok || (session && !session.mfa_required)) redirect("/projects");
  const nextPath = safeNextPath(next);
  const errorText = error?.trim().slice(0, 200) || undefined;
  const brandName = loginBrandName(APP_NAME);
  const providers = oidcProviders().map((p) => ({ id: p.id, label: p.label }));

  return (
    <AuthCard brandName={brandName}>
      {signed_out === "revoked" ? (
        <p className="mb-4 rounded-md border border-border bg-muted px-3 py-2 text-sm text-foreground">
          That session was signed out. Sign in again to continue.
        </p>
      ) : null}
      {password_set === "1" ? (
        <p
          className="mb-4 rounded-md border border-border bg-muted px-3 py-2 text-sm text-foreground"
          role="status"
          data-testid="password-set-notice"
        >
          Your password is set. Sign in with it below.
        </p>
      ) : null}
      <SsoButtons providers={providers} nextPath={nextPath} />
      <LoginForm error={errorText} nextPath={nextPath} autoFocus={!providers.length} />
    </AuthCard>
  );
}
