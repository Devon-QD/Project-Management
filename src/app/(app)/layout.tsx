import { AppShell } from "@/components/layout/app-shell";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { getSession } from "@/modules/auth/actions";
import { IdleTimeout } from "@/modules/auth/idle-timeout";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Auth gate lives in middleware; session here feeds the profile menu.
  ensureDemoSeed();
  const session = await getSession();
  const user = {
    fullName: session?.full_name?.trim() || "User",
    email: session?.email ?? "",
  };

  return (
    <AppShell user={user}>
      <IdleTimeout />
      {children}
    </AppShell>
  );
}
