import { redirect } from "next/navigation";

type Props = { params: Promise<{ id: string }> };

/** Canonical forecast URL is /projects/[id]/insights — keep this alias. */
export default async function TasksForecastRedirect({ params }: Props) {
  const { id } = await params;
  redirect(`/projects/${id}/insights`);
}
