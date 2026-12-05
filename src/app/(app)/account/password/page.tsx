import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { requireSession } from "@/modules/auth/actions";
import { ForcedPasswordChange } from "@/modules/auth/forced-password-change";

export const dynamic = "force-dynamic";

export default async function AccountPasswordPage() {
  const session = await requireSession();
  return (
    <PageShell>
      <PageHeader
        title="Change your password"
        description={
          session.pwd_change
            ? "Your password was set by an administrator. Choose your own before continuing."
            : "Update the password you use to sign in."
        }
      />
      <div className="max-w-md">
        <ForcedPasswordChange />
      </div>
    </PageShell>
  );
}
