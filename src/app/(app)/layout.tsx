import { AppShell } from "@/components/layout/app-shell";
import { getLocalUser } from "@/lib/auth/local-users";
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
  // Prefer live local-user store over session cookie so admin renames show in the
  // profile badge even if the cookie was signed before the rename (or soft-nav
  // left a sticky shell briefly). Session remains the auth source of truth.
  const liveName =
    session?.email != null
      ? getLocalUser(session.email)?.full_name?.trim()
      : undefined;
  const user = {
    fullName: liveName || session?.full_name?.trim() || "User",
    email: session?.email ?? "",
  };

  return (
    <AppShell user={user}>
      <IdleTimeout />
      {children}
    </AppShell>
  );
}
