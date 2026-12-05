import { redirect } from "next/navigation";

import { SIGNED_OUT_PATH } from "@/lib/auth/constants";
import { ensureSqlSotHydrated } from "@/lib/persistence/request";
import { getSession } from "@/modules/auth/actions";

/** Printed schedule: no AppShell, so the sheets are the whole page. */
export default async function SchedulePrintLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await ensureSqlSotHydrated();
  const session = await getSession();
  if (!session) redirect(SIGNED_OUT_PATH);
  return <div data-schedule-print-shell>{children}</div>;
}
