"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDate } from "@/lib/format";
import { invitePortalUserAction } from "@/modules/extend/actions";

type Bundle = Awaited<
  ReturnType<typeof import("@/modules/extend/actions").extendBundleAction>
>;

type ProjectOption = { id: string; name: string; code: string };

export function ExtendClient({
  initial,
  canInvite,
  projects,
}: {
  initial: Bundle;
  canInvite: boolean;
  projects: ProjectOption[];
}) {
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState(initial);
  const [pending, start] = useTransition();

  function refresh(next: Partial<Bundle>) {
    setData((d) => ({ ...d, ...next }));
  }

  return (
    <div className="space-y-4">
      <Section title="Who can sign in to a portal">
          <p className="text-muted-foreground text-sm">
            A portal account sees only what is shared from its own projects.{" "}
            <a className="underline" href="/portal/client">
              Open client portal
            </a>{" "}
            ·{" "}
            <a className="underline" href="/portal/sub">
              Open subcontractor portal
            </a>
          </p>
          {error ? (
            <p className="text-destructive mt-2 text-sm" role="alert">
              {error}
            </p>
          ) : null}
          {canInvite ? (
            <form
              className="mt-3 grid max-w-lg gap-2"
              action={(fd) =>
                start(async () => {
                  const res = await invitePortalUserAction(fd);
                  if (res.ok) {
                    refresh({ portals: [res.row, ...data.portals.filter((p) => p.id !== res.row.id)] });
                    setError(null);
                  } else setError(res.error);
                })
              }
            >
              <Input name="email" type="email" required placeholder="invitee@client.tt" />
              <Input name="display_name" required placeholder="Display name" />
              <select name="portal" className="border-input bg-background h-9 border px-2 text-sm">
                <option value="client">Client</option>
                <option value="subcontractor">Subcontractor</option>
              </select>
              <select name="project_id" className="border-input bg-background h-9 border px-2 text-sm" required>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.name}
                  </option>
                ))}
              </select>
              <Input name="password" type="password" required minLength={8} placeholder="Temporary password" />
              <Button type="submit" size="sm" disabled={pending}>
                Invite portal user
              </Button>
            </form>
          ) : null}
          <ul className="mt-3 space-y-2 text-sm">
            {data.portals.map((p) => (
              <li
                key={p.id}
                className="flex flex-wrap items-center gap-2 border-b py-2"
              >
                <span>
                  {p.display_name} · {p.portal === "client" ? "Client" : "Subcontractor"} ·{" "}
                  {p.email} ·{" "}
                  {p.last_login_at
                    ? `last signed in ${formatDate(p.last_login_at, { withTime: true })}`
                    : "has not signed in yet"}
                </span>
              </li>
            ))}
          </ul>
      </Section>
    </div>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}
