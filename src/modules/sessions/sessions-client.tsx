"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import type { UserSession } from "@/lib/auth/user-sessions";
import { cn } from "@/lib/utils";
import { revokeSessionAction } from "@/modules/sessions/actions";

const fmt = new Intl.DateTimeFormat("en-TT", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/Port_of_Spain",
});

function device(ua: string | null) {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Chrome\//.test(ua)
      ? "Chrome"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Safari\//.test(ua)
          ? "Safari"
          : "Browser";
  const os = /Windows/.test(ua)
    ? "Windows"
    : /iPhone|iPad/.test(ua)
      ? "iOS"
      : /Android/.test(ua)
        ? "Android"
        : /Mac OS X/.test(ua)
          ? "macOS"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  return os ? `${browser} on ${os}` : browser;
}

export function SessionsClient({
  rows,
  currentSid,
  showUser,
  focusSid,
}: {
  rows: UserSession[];
  currentSid: string;
  showUser: boolean;
  focusSid?: string | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="space-y-3">
      {error ? <p className="text-destructive text-sm">{error}</p> : null}
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b">
            {showUser ? <th className="py-2 pr-3">User</th> : null}
            <th className="py-2 pr-3">Device</th>
            <th className="py-2 pr-3">IP</th>
            <th className="py-2 pr-3">Signed in</th>
            <th className="py-2 pr-3">Last active</th>
            <th className="py-2 pr-3">Expires</th>
            <th className="py-2 pr-3" />
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr
              key={s.sid}
              id={`session-${s.sid}`}
              className={cn(
                "border-b",
                focusSid === s.sid && "bg-primary/10 ring-primary ring-1 ring-inset"
              )}
            >
              {showUser ? <td className="py-2 pr-3">{s.email}</td> : null}
              <td className="py-2 pr-3" title={s.user_agent ?? undefined}>
                {device(s.user_agent)}
                {s.remember ? (
                  <span className="text-muted-foreground ml-2 text-xs">remembered</span>
                ) : null}
              </td>
              <td className="py-2 pr-3 font-mono text-xs">{s.ip ?? "—"}</td>
              <td className="py-2 pr-3">{fmt.format(new Date(s.created_at))}</td>
              <td className="py-2 pr-3">{fmt.format(new Date(s.last_seen_at))}</td>
              <td className="py-2 pr-3">{fmt.format(new Date(s.expires_at))}</td>
              <td className="py-2 pr-3 text-right">
                {s.sid === currentSid ? (
                  <span className="text-muted-foreground text-xs">This session</span>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        const res = await revokeSessionAction(s.sid);
                        setError(res.ok ? null : res.error);
                        if (res.ok) router.refresh();
                      })
                    }
                  >
                    Sign out
                  </Button>
                )}
              </td>
            </tr>
          ))}
          {rows.length === 0 ? (
            <tr>
              <td colSpan={showUser ? 7 : 6} className="text-muted-foreground py-4">
                No active sessions.
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}
