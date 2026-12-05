import { redirect } from "next/navigation";

import { SIGNED_OUT_PATH } from "@/lib/auth/constants";
import { ensureSqlSotHydrated } from "@/lib/persistence/request";
import { getSession } from "@/modules/auth/actions";

/** Pop-out meeting notes (1.14.0): the notes pane alone in its own window. */
export default async function NotesPopoutLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await ensureSqlSotHydrated();
  const session = await getSession();
  if (!session) redirect(SIGNED_OUT_PATH);
  return (
    <div className="bg-elevated text-foreground h-dvh overflow-hidden" data-notes-popout-shell>
      {children}
    </div>
  );
}
