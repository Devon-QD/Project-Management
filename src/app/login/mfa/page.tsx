import { HardHat } from "lucide-react";
import { redirect } from "next/navigation";

import { APP_NAME } from "@/lib/constants";
import { getSession } from "@/modules/auth/actions";
import { MfaForm } from "@/modules/auth/mfa-form";

export default async function MfaPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!session.mfa_required || session.mfa_ok) redirect("/");

  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-canvas px-6 py-12">
      <div className="relative z-10 w-full max-w-md rounded-xl border border-border bg-card p-8 shadow-sm">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex size-11 items-center justify-center rounded-xl bg-secondary text-primary">
            <HardHat className="size-6" aria-hidden />
          </div>
          <div>
            <p className="font-heading text-2xl font-bold">{APP_NAME}</p>
            <p className="text-sm text-muted-foreground">Two-factor authentication</p>
          </div>
        </div>
        <MfaForm />
      </div>
    </main>
  );
}
