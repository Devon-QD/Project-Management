import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";
import { requireSession } from "@/modules/auth/actions";

export default async function SessionsPage() {
  const session = await requireSession();

  return (
    <div className="space-y-6 p-6">
      <PageHeader
        title="Sessions & devices"
        description="Active sessions for your account. Admins can force sign-out in Phase 1.7."
      />
      <div className="rounded-xl border border-border bg-card p-4 text-sm">
        <p>
          <span className="font-semibold">Current session</span> · {session.email} ·{" "}
          {session.role_name}
        </p>
        <p className="mt-1 text-muted-foreground">
          Session id <code className="text-xs">{session.sid}</code>
        </p>
      </div>
      <EmptyState
        title="Device history comes next"
        description="Known devices persist in Supabase (known_devices). Local mode shows the current session only."
      />
    </div>
  );
}
