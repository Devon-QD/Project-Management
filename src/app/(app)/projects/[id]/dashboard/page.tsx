import { redirect } from "next/navigation";

type Props = { params: Promise<{ id: string }> };

/** The dashboard is the project's Overview page now; old links still work. */
export default async function ProjectDashboardPage({ params }: Props) {
  const { id } = await params;
  redirect(`/projects/${id}`);
}
