import type { Metadata } from "next";

import { requireProjectOrNotFound } from "@/lib/live/resolve-project";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireSession } from "@/modules/auth/actions";
import { NotesPopout } from "@/modules/notes/notes-popout";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ note?: string }>;
};

export const metadata: Metadata = { title: "Meeting notes" };

/** Second-window meeting notes: no app shell, just the pane. */
export default async function ProjectNotesPopoutPage({ params, searchParams }: Props) {
  const session = await requireSession();
  const { id } = await params;
  const { note } = await searchParams;
  await requireProjectOrNotFound(id, session);
  await requirePermissionOrRedirect(session, "meetings.view");
  return <NotesPopout projectId={id} noteId={note ?? null} />;
}
