import { HardHat } from "lucide-react";
import { redirect } from "next/navigation";

import { APP_NAME } from "@/lib/constants";
import { getSession } from "@/modules/auth/actions";
import { LoginForm } from "@/modules/auth/login-form";

export default async function LoginPage() {
  const session = await getSession();
  if (session?.mfa_required && !session.mfa_ok) redirect("/login/mfa");
  if (session?.mfa_ok || (session && !session.mfa_required)) redirect("/");

  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-canvas px-6 py-12">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,_rgba(242,107,29,0.16),_transparent_55%)]"
      />
      <div className="relative z-10 w-full max-w-md rounded-xl border border-border bg-card p-8 shadow-sm">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex size-11 items-center justify-center rounded-xl bg-secondary text-primary">
            <HardHat className="size-6" aria-hidden />
          </div>
          <div>
            <p className="font-heading text-2xl font-bold text-foreground">
              {APP_NAME}
            </p>
            <p className="text-sm text-muted-foreground">Sign in to continue</p>
          </div>
        </div>
        <LoginForm />
        <p className="mt-6 text-xs text-muted-foreground">
          Local demo: <code>d3serv@outlook.com</code> / <code>Password1</code>{" "}
          then MFA <code>123456</code>. Account lockout is disabled in local
          mode.
        </p>
      </div>
    </main>
  );
}
