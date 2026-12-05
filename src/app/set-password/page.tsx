import type { Metadata } from "next";

import {
  accountLinkFailureMessage,
  checkAccountLink,
} from "@/lib/auth/account-links";
import { APP_NAME } from "@/lib/constants";
import { loginBrandName } from "@/lib/org/settings-store";
import { reloadSqlCollections } from "@/lib/persistence/sync";
import { AuthCard } from "@/modules/auth/auth-card";
import { SetPasswordForm } from "@/modules/auth/set-password-form";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Set your password",
  // The token is in this page's URL: never send it on as a Referer.
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

type Props = { searchParams: Promise<{ token?: string }> };

/** Single-use invite / reset link: choose your own password. Public route. */
export default async function SetPasswordPage({ searchParams }: Props) {
  const { token } = await searchParams;
  await reloadSqlCollections(new Set(["users", "account_link_tokens"]), {
    force: true,
  });
  const check = checkAccountLink(token);
  const brandName = loginBrandName(APP_NAME);

  if (!check.ok) {
    return (
      <AuthCard brandName={brandName} subtitle="Set your password">
        <div className="pm-auth-form">
          <p className="pm-auth-error" role="alert" data-testid="set-password-invalid">
            {accountLinkFailureMessage(check.reason)}
          </p>
          <a className="pm-auth-submit" href="/login">
            Go to sign in
          </a>
        </div>
      </AuthCard>
    );
  }

  const purpose = check.link.purpose;
  return (
    <AuthCard
      brandName={brandName}
      subtitle={
        purpose === "reset"
          ? "Choose a new password"
          : `Welcome, ${check.user.full_name}. Choose your password.`
      }
    >
      <SetPasswordForm
        token={String(token)}
        email={check.user.email}
        purpose={purpose}
      />
    </AuthCard>
  );
}
