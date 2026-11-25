"use client";

import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formFieldClass } from "@/lib/control-styles";
import {
  bulkInviteAction,
  changeRoleAction,
  inviteUserAction,
  resetUserPasswordAction,
  setStatusAction,
  setUserPasswordAction,
  updateUserNameAction,
} from "@/modules/users/actions";

/** Keep in sync with DEFAULT_AUTH_POLICY.password_min_length (server). */
const PASSWORD_MIN_LENGTH = 12;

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
  canInvite: boolean;
  canEdit: boolean;
  canManage: boolean;
};

export function UsersAdminClient({
  initialUsers,
  roles,
  canInvite,
  canEdit,
  canManage,
}: Props) {
  const router = useRouter();
  const [users, setUsers] = useState(initialUsers);
  const [message, setMessage] = useState<string | null>(null);
  const [csv, setCsv] = useState("email,full_name,role_name\n");
  const [pending, start] = useTransition();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [passwordUser, setPasswordUser] = useState<UserRow | null>(null);
  const [resetUser, setResetUser] = useState<UserRow | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const passwordFormId = useId();

  const showActions = canEdit || canManage;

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

  function beginEditName(user: UserRow) {
    setEditingId(user.id);
    setEditName(user.full_name);
    setMessage(null);
  }

  function saveEditName(userId: string) {
    start(async () => {
      const res = await updateUserNameAction(userId, editName);
      if (!res.ok) {
        setMessage(res.error ?? "Could not update name.");
        return;
      }
      setUsers((list) =>
        list.map((x) =>
          x.id === userId ? { ...x, full_name: res.full_name } : x
        )
      );
      setEditingId(null);
      setMessage(
        res.sessionSynced
          ? "Name updated — profile badge refreshed."
          : "Name updated."
      );
      // Refresh AppShell layout so profile initials / top bar pick up session.
      router.refresh();
      // Soft navigation can leave client shell props sticky — force a second tick.
      queueMicrotask(() => router.refresh());
    });
  }

  return (
    <div className="flex flex-col gap-8">
      {canInvite ? (
        <form action={refreshFromInvite} className="grid max-w-xl gap-3">
          <h2 className="text-lg font-semibold">Invite user</h2>
          <div className={formFieldClass}>
            <Label htmlFor="full_name">Name</Label>
            <Input id="full_name" name="full_name" required />
          </div>
          <div className={formFieldClass}>
            <Label htmlFor="email">Email</Label>
            <Input id="email" name="email" type="email" required />
          </div>
          <div className={formFieldClass}>
            <Label htmlFor="role_name">Role</Label>
            <Select
              id="role_name"
              name="role_name"
              defaultValue="Project Manager"
            >
              {roles.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </Select>
          </div>
          <Button type="submit" disabled={pending}>
            Send invite
          </Button>
        </form>
      ) : null}

      {canInvite ? (
        <div className="grid max-w-xl gap-3">
          <h2 className="text-lg font-semibold">Bulk invite (CSV)</h2>
          <Textarea
            className="min-h-28 font-mono text-xs"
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
              {showActions ? <th className="py-2">Actions</th> : null}
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className="border-b">
                <td className="py-2 pr-3">
                  {canEdit && editingId === u.id ? (
                    <div className="flex min-w-48 flex-wrap items-center gap-1">
                      <Input
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        aria-label={`Edit name for ${u.email}`}
                        className="h-8"
                        disabled={pending}
                      />
                      <Button
                        type="button"
                        size="sm"
                        disabled={pending || !editName.trim()}
                        onClick={() => saveEditName(u.id)}
                      >
                        Save
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={pending}
                        onClick={() => setEditingId(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    u.full_name
                  )}
                </td>
                <td className="py-2 pr-3">{u.email}</td>
                <td className="py-2 pr-3">
                  {canEdit ? (
                    <Select
                      size="sm"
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
                    </Select>
                  ) : (
                    u.role_name
                  )}
                </td>
                <td className="py-2 pr-3">{u.status}</td>
                <td className="py-2 pr-3">{u.mfa_required ? "Required" : "—"}</td>
                {showActions ? (
                  <td className="py-2">
                    <div className="flex flex-wrap gap-1">
                      {canEdit ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={pending || editingId === u.id}
                          onClick={() => beginEditName(u)}
                        >
                          Edit name
                        </Button>
                      ) : null}
                      {canManage ? (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={pending}
                            onClick={() => {
                              setPasswordUser(u);
                              setNewPassword("");
                              setConfirmPassword("");
                              setPasswordError(null);
                            }}
                          >
                            Set password
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={pending}
                            onClick={() => setResetUser(u)}
                          >
                            Reset password
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              start(async () => {
                                await setStatusAction(u.id, "active");
                                setUsers((list) =>
                                  list.map((x) =>
                                    x.id === u.id
                                      ? { ...x, status: "active" }
                                      : x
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
                        </>
                      ) : null}
                    </div>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Dialog
        open={passwordUser != null}
        onOpenChange={(open) => {
          if (!open) {
            setPasswordUser(null);
            setPasswordError(null);
          }
        }}
      >
        <DialogContent className="gap-4 p-4 sm:max-w-md" showCloseButton>
          <DialogHeader>
            <DialogTitle>Set password</DialogTitle>
            <DialogDescription>
              {passwordUser
                ? `Choose a new sign-in password for ${passwordUser.full_name} (${passwordUser.email}).`
                : null}
            </DialogDescription>
          </DialogHeader>
          {passwordUser ? (
            <form
              id={passwordFormId}
              className="flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                const userId = passwordUser.id;
                start(async () => {
                  const res = await setUserPasswordAction(
                    userId,
                    newPassword,
                    confirmPassword
                  );
                  if (!res.ok) {
                    setPasswordError(res.error ?? "Could not set password.");
                    return;
                  }
                  setPasswordUser(null);
                  setPasswordError(null);
                  setMessage(`Password updated for ${res.email}.`);
                });
              }}
            >
              {passwordError ? (
                <div
                  className="border-destructive/40 bg-destructive/5 text-destructive border px-3 py-2.5 text-sm"
                  role="alert"
                >
                  {passwordError}
                </div>
              ) : null}
              <div className="grid gap-1.5">
                <Label htmlFor={`${passwordFormId}-new`}>New password</Label>
                <Input
                  id={`${passwordFormId}-new`}
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={PASSWORD_MIN_LENGTH}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  disabled={pending}
                />
                <p className="text-muted-foreground text-xs">
                  At least {PASSWORD_MIN_LENGTH} characters.
                </p>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor={`${passwordFormId}-confirm`}>
                  Confirm password
                </Label>
                <Input
                  id={`${passwordFormId}-confirm`}
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={PASSWORD_MIN_LENGTH}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  disabled={pending}
                />
              </div>
              <DialogFooter className="-mx-4 -mb-4 mt-1">
                <DialogClose render={<Button type="button" variant="outline" />}>
                  Cancel
                </DialogClose>
                <Button type="submit" form={passwordFormId} disabled={pending}>
                  {pending ? "Saving…" : "Save password"}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={resetUser != null}
        onOpenChange={(open) => {
          if (!open) setResetUser(null);
        }}
        title="Reset to default password?"
        description={
          resetUser
            ? `Reset ${resetUser.full_name} (${resetUser.email}) to the local default password Password123!.`
            : undefined
        }
        confirmLabel="Reset password"
        loading={pending}
        onConfirm={() => {
          if (!resetUser) return;
          const userId = resetUser.id;
          start(async () => {
            const res = await resetUserPasswordAction(userId);
            if (!res.ok) {
              setMessage(res.error ?? "Could not reset password.");
              setResetUser(null);
              return;
            }
            setResetUser(null);
            setMessage(
              `Password for ${res.email} reset to default (${res.defaultPassword}).`
            );
          });
        }}
      />
    </div>
  );
}
