import { redirect } from "next/navigation";

import { LiveRefresh } from "@/components/live/live-refresh";
import { LivePermissionsHydrator } from "@/components/live-permissions-hydrator";
import { SIGNED_OUT_PATH } from "@/lib/auth/constants";
import { ensureSqlSotHydrated } from "@/lib/persistence/request";
import { getSession } from "@/modules/auth/actions";
import { serializeLivePermissionMatrix } from "@/modules/users/roles-store";

export default async function GanttPopoutLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await ensureSqlSotHydrated();
  const session = await getSession();
  if (!session) redirect(SIGNED_OUT_PATH);
  return (
    <div
      className="bg-canvas text-foreground h-dvh overflow-hidden"
      data-gantt-popout-shell
    >
      <LivePermissionsHydrator entries={serializeLivePermissionMatrix()} />
      <LiveRefresh actorId={session.sub} />
      {children}
    </div>
  );
}
