import { redirect } from "next/navigation";

import { APP_NAME } from "@/lib/constants";
import { loginBrandName } from "@/lib/org/settings-store";
import { getSession } from "@/modules/auth/actions";
import { AuthCard } from "@/modules/auth/auth-card";
import { MfaForm } from "@/modules/auth/mfa-form";

export default async function MfaPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!session.mfa_required || session.mfa_ok) redirect("/projects");

  return (
    <AuthCard
      brandName={loginBrandName(APP_NAME)}
      subtitle="Two-factor authentication"
    >
      <MfaForm />
    </AuthCard>
  );
}
