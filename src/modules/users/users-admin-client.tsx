"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  bulkInviteAction,
  changeRoleAction,
  inviteUserAction,
  setStatusAction,
} from "@/modules/users/actions";

type UserRow = {
  id: string;
  email: string;
  full_name: string;
  role_name: string;
  status: string;
  mfa_required: boolean;
};

type Props = {
  initialUsers: UserRow[];
  roles: string[];
  canManage: boolean;
};

export function UsersAdminClient({ initialUsers, roles, canManage }: Props) {
  const [users, setUsers] = useState(initialUsers);
  const [message, setMessage] = useState<string | null>(null);
  const [csv, setCsv] = useState("email,full_name,role_name\n");
  const [pending, start] = useTransition();

  function refreshFromInvite(formData: FormData) {
    start(async () => {
      const res = await inviteUserAction(formData);
      if (!res.ok) {
        setMessage(res.error);
        return;
      }
      setUsers((u) => [
        {
          id: res.user.id,
          email: res.user.email,
          full_name: res.user.full_name,
          role_name: res.user.role_name,
          status: res.user.status,
          mfa_required: res.user.mfa_required,
        },
        ...u,
      ]);
      setMessage(`Invited ${res.user.email} (email queued).`);
    });
  }

  return (
    <div className="flex flex-col gap-8">
      {canManage ? (
        <form action={refreshFromInvite} className="grid max-w-xl gap-3">
          <h2 className="text-lg font-semibold">Invite user</h2>
          <div className="grid gap-2">
            <Label htmlFor="full_name">Name</Label>
            <Input id="full_name" name="full_name" required />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="email">Email</Label>
            <Input id="email" name="email" type="email" required />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="role_name">Role</Label>
            <select
              id="role_name"
              name="role_name"
              className="border-input bg-background h-9 rounded-md border px-3 text-sm"
              defaultValue="Project Manager"
            >
              {roles.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
          <Button type="submit" disabled={pending}>
            Send invite
          </Button>
        </form>
      ) : null}

      {canManage ? (
        <div className="grid max-w-xl gap-3">
          <h2 className="text-lg font-semibold">Bulk invite (CSV)</h2>
          <textarea
            className="border-input bg-background min-h-28 rounded-md border p-3 font-mono text-xs"
            value={csv}
            onChange={(e) => setCsv(e.target.value)}
          />
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const res = await bulkInviteAction(csv);
                setMessage(`Bulk invite processed ${res.results.length} rows.`);
              })
            }
          >
            Import CSV
          </Button>
        </div>
      ) : null}

      {message ? <p className="text-muted-foreground text-sm">{message}</p> : null}

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b">
              <th className="py-2 pr-3">Name</th>
              <th className="py-2 pr-3">Email</th>
              <th className="py-2 pr-3">Role</th>
              <th className="py-2 pr-3">Status</th>
              <th className="py-2 pr-3">2FA</th>
              {canManage ? <th className="py-2">Actions</th> : null}
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className="border-b">
                <td className="py-2 pr-3">{u.full_name}</td>
                <td className="py-2 pr-3">{u.email}</td>
                <td className="py-2 pr-3">
                  {canManage ? (
                    <select
                      className="border-input bg-background h-8 rounded-md border px-2 text-xs"
                      defaultValue={u.role_name}
                      onChange={(e) =>
                        start(async () => {
                          await changeRoleAction(u.id, e.target.value);
                          setUsers((list) =>
                            list.map((x) =>
                              x.id === u.id
                                ? { ...x, role_name: e.target.value }
                                : x
                            )
                          );
                        })
                      }
                    >
                      {roles.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  ) : (
                    u.role_name
                  )}
                </td>
                <td className="py-2 pr-3">{u.status}</td>
                <td className="py-2 pr-3">{u.mfa_required ? "Required" : "—"}</td>
                {canManage ? (
                  <td className="py-2">
                    <div className="flex flex-wrap gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          start(async () => {
                            await setStatusAction(u.id, "active");
                            setUsers((list) =>
                              list.map((x) =>
                                x.id === u.id ? { ...x, status: "active" } : x
                              )
                            );
                          })
                        }
                      >
                        Unlock
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          start(async () => {
                            await setStatusAction(u.id, "deactivated");
                            setUsers((list) =>
                              list.map((x) =>
                                x.id === u.id
                                  ? { ...x, status: "deactivated" }
                                  : x
                              )
                            );
                          })
                        }
                      >
                        Deactivate
                      </Button>
                    </div>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
