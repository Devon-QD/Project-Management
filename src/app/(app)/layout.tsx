import { AppShell } from "@/components/layout/app-shell";
import { requireSession } from "@/modules/auth/actions";
import { IdleTimeout } from "@/modules/auth/idle-timeout";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireSession();

  return (
    <AppShell>
      <IdleTimeout />
      {children}
    </AppShell>
  );
}
