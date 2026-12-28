import { redirect } from "next/navigation";

import { LivePermissionsHydrator } from "@/components/live-permissions-hydrator";
import { SIGNED_OUT_PATH } from "@/lib/auth/constants";
import { ensureSqlSotHydrated } from "@/lib/persistence/request";
import { getSession } from "@/modules/auth/actions";
import { serializeLivePermissionMatrix } from "@/modules/users/roles-store";

/** Site pages for a phone in one hand: no sidebar, no tabs (1.56.0). */
export default async function SiteLayout({ children }: { children: React.ReactNode }) {
  await ensureSqlSotHydrated();
  if (!(await getSession())) redirect(SIGNED_OUT_PATH);
  return (
    <div className="bg-canvas text-foreground min-h-dvh">
      <LivePermissionsHydrator entries={serializeLivePermissionMatrix()} />
      {children}
    </div>
  );
}
