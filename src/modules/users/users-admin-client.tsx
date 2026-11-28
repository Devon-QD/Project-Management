"use client";

import { useId, useMemo, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  KeyRound,
  Lock,
  Mail,
  Search,
  ShieldAlert,
  Trash2,
  UserPlus,
  UserX,
} from "lucide-react";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { RoleAvatar, RoleDot } from "@/components/role-avatar";
import { Button } from "@/components/ui/button";
import {
  CardFooter,
  densePadClass,
  floatSurfaceClass,
} from "@/components/ui/card";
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
import { cn } from "@/lib/utils";
import {
  bulkInviteAction,
  changeRoleAction,
  createUserAction,
  deleteUserAction,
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
  canDelete: boolean;
  currentUserId: string;
};

type PanelMode = "create" | "edit";

function toRow(user: {
  id: string;
  email: string;
  full_name: string;
  role_name: string;
  status: string;
  mfa_required: boolean;
}): UserRow {
  return {
    id: user.id,
    email: user.email,
    full_name: user.full_name,
    role_name: user.role_name,
    status: user.status,
    mfa_required: user.mfa_required,
  };
}

function StatusText({ status }: { status: string }) {
  const tone =
    status === "deactivated" || status === "locked"
      ? "text-destructive"
      : "text-muted-foreground";
  const label =
    status === "deactivated"
      ? "Deactivated"
      : status === "locked"
        ? "Locked"
        : status === "invited"
          ? "Invited"
          : "Active";
  return <span className={cn("text-xs capitalize", tone)}>{label}</span>;
}

export function UsersAdminClient({
  initialUsers,
  roles,
  canInvite,
  canEdit,
  canManage,
  canDelete,
  currentUserId,
}: Props) {
  const router = useRouter();
  const [users, setUsers] = useState(initialUsers);
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [csv, setCsv] = useState("email,full_name,role_name\n");
  const [pending, start] = useTransition();
  const [mode, setMode] = useState<PanelMode>(canInvite ? "create" : "edit");
  const [selectedId, setSelectedId] = useState<string | null>(
    canInvite ? null : (initialUsers[0]?.id ?? null)
  );
  const [editName, setEditName] = useState("");
  const [editRole, setEditRole] = useState("");
  const [passwordUser, setPasswordUser] = useState<UserRow | null>(null);
  const [resetUser, setResetUser] = useState<UserRow | null>(null);
  const [deactivateUser, setDeactivateUser] = useState<UserRow | null>(null);
  const [deleteUser, setDeleteUser] = useState<UserRow | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const passwordFormId = useId();
  const createFormId = useId();

  const [createName, setCreateName] = useState("");
  const [createEmail, setCreateEmail] = useState("");
  const [createRole, setCreateRole] = useState("Project Manager");
  const [createPassword, setCreatePassword] = useState("");
  const [createConfirm, setCreateConfirm] = useState("");
  const [sendInvite, setSendInvite] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("Viewer");

  const selected = users.find((u) => u.id === selectedId) ?? null;
  const showActions = canEdit || canManage;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? users.filter(
          (u) =>
            u.full_name.toLowerCase().includes(q) ||
            u.email.toLowerCase().includes(q) ||
            u.role_name.toLowerCase().includes(q)
        )
      : users;
    return [...list].sort((a, b) => {
      const statusRank = (s: string) =>
        s === "active" ? 0 : s === "invited" ? 1 : s === "locked" ? 2 : 3;
      const byStatus = statusRank(a.status) - statusRank(b.status);
      if (byStatus !== 0) return byStatus;
      return a.full_name.localeCompare(b.full_name);
    });
  }, [users, query]);

  function openCreate() {
    setMode("create");
    setSelectedId(null);
    setCreateError(null);
    setMessage(null);
  }

  function openEdit(user: UserRow) {
    setMode("edit");
    setSelectedId(user.id);
    setEditName(user.full_name);
    setEditRole(user.role_name);
    setMessage(null);
  }

  function saveEditProfile(userId: string) {
    const current = users.find((u) => u.id === userId);
    if (!current) return;
    const nextName = editName.trim();
    const nameDirty = nextName.length > 0 && nextName !== current.full_name;
    const roleDirty = Boolean(editRole) && editRole !== current.role_name;
    if (!nameDirty && !roleDirty) return;
    start(async () => {
      const notes: string[] = [];
      let full_name = current.full_name;
      let role_name = current.role_name;
      if (nameDirty) {
        const res = await updateUserNameAction(userId, nextName);
        if (!res.ok) {
          setMessage(res.error ?? "Could not update name.");
          return;
        }
        full_name = res.full_name;
        notes.push(
          res.sessionSynced
            ? "Name updated — profile badge refreshed"
            : "Name updated"
        );
      }
      if (roleDirty) {
        const res = await changeRoleAction(userId, editRole);
        if (!res.ok) {
          setUsers((list) =>
            list.map((x) => (x.id === userId ? { ...x, full_name } : x))
          );
          setMessage(
            notes.length
              ? `${notes.join(". ")}. ${res.error ?? "Could not update role."}`
              : (res.error ?? "Could not update role.")
          );
          return;
        }
        role_name = res.role_name;
        setEditRole(role_name);
        notes.push(`Role updated to ${role_name}`);
      }
      setUsers((list) =>
        list.map((x) => (x.id === userId ? { ...x, full_name, role_name } : x))
      );
      setMessage(`${notes.join(". ")}.`);
      router.refresh();
      queueMicrotask(() => router.refresh());
    });
  }

  function submitCreate(e: FormEvent) {
    e.preventDefault();
    setCreateError(null);
    start(async () => {
      const res = await createUserAction({
        email: createEmail,
        full_name: createName,
        role_name: createRole,
        password: createPassword,
        confirmPassword: createConfirm,
        sendInvite,
      });
      if (!res.ok) {
        setCreateError(res.error);
        return;
      }
      const row = toRow(res.user);
      setUsers((u) => [row, ...u.filter((x) => x.id !== row.id)]);
      setCreateName("");
      setCreateEmail("");
      setCreatePassword("");
      setCreateConfirm("");
      setSendInvite(false);
      openEdit(row);
      setMessage(
        res.inviteQueued
          ? `Created ${res.user.email} and queued an invite email. They can sign in with the password you set.`
          : `Created ${res.user.email}. They can sign in with the password you set, then change it from their profile menu.`
      );
    });
  }

  function submitInvite(formData: FormData) {
    start(async () => {
      const res = await inviteUserAction(formData);
      if (!res.ok) {
        setMessage(res.error);
        return;
      }
      const row = toRow(res.user);
      setUsers((u) => [row, ...u.filter((x) => x.id !== row.id)]);
      setInviteName("");
      setInviteEmail("");
      openEdit(row);
      setMessage(`Invited ${res.user.email} (email queued).`);
    });
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(18rem,22rem)_minmax(0,1fr)] lg:items-start">
      <section
        data-testid="users-list"
        className={cn(floatSurfaceClass, densePadClass, "flex min-w-0 flex-col")}
        aria-labelledby="users-list-heading"
      >
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            <h2
              id="users-list-heading"
              className="font-heading text-foreground text-base font-semibold"
            >
              People
            </h2>
            <p className="text-muted-foreground text-xs">
              {filtered.length} of {users.length}
            </p>
          </div>
          {canInvite ? (
            <Button
              type="button"
              size="sm"
              onClick={openCreate}
              aria-pressed={mode === "create"}
            >
              <UserPlus />
              New user
            </Button>
          ) : null}
        </div>
        <div className="relative mb-3">
          <Search
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name or email"
            aria-label="Search people"
            className="rounded-none pl-8"
          />
        </div>
        <ul
          className="max-h-[min(70vh,42rem)] overflow-y-auto"
          role="listbox"
          aria-label="People"
        >
          {filtered.length === 0 ? (
            <li className="text-muted-foreground px-1 py-6 text-center text-sm">
              No people match that search.
            </li>
          ) : (
            filtered.map((u) => {
              const selectedRow = mode === "edit" && u.id === selectedId;
              return (
                <li key={u.id} className="border-border border-b last:border-0">
                  <button
                    type="button"
                    role="option"
                    aria-selected={selectedRow}
                    data-email={u.email}
                    data-testid={`user-row-${u.email}`}
                    className={cn(
                      "flex w-full items-start gap-2.5 px-1.5 py-2.5 text-left transition-colors",
                      "hover:bg-muted/50 focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none",
                      selectedRow && "bg-muted/70"
                    )}
                    onClick={() => openEdit(u)}
                  >
                    <RoleAvatar
                      name={u.full_name}
                      role={u.role_name}
                      size="sm"
                      className="rounded-none"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="text-foreground block truncate text-sm font-medium">
                        {u.full_name}
                      </span>
                      <span className="text-muted-foreground block truncate text-xs">
                        {u.email}
                      </span>
                      <span className="mt-0.5 flex items-center gap-1.5">
                        <RoleDot role={u.role_name} />
                        <span className="text-muted-foreground truncate text-xs">
                          {u.role_name}
                        </span>
                        <span className="text-muted-foreground text-xs">·</span>
                        <StatusText status={u.status} />
                      </span>
                    </span>
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </section>

      <section
        data-testid={mode === "create" ? "users-create-panel" : "users-edit-panel"}
        className={cn(
          floatSurfaceClass,
          densePadClass,
          "flex min-w-0 flex-col lg:sticky lg:top-5"
        )}
      >
        {message ? (
          <p
            className="border-border bg-muted/40 mb-4 border px-3 py-2 text-sm"
            role="status"
          >
            {message}
          </p>
        ) : null}

        {mode === "create" && canInvite ? (
          <CreatePanel
            formId={createFormId}
            roles={roles}
            pending={pending}
            createName={createName}
            createEmail={createEmail}
            createRole={createRole}
            createPassword={createPassword}
            createConfirm={createConfirm}
            sendInvite={sendInvite}
            createError={createError}
            inviteName={inviteName}
            inviteEmail={inviteEmail}
            inviteRole={inviteRole}
            csv={csv}
            onCreateName={setCreateName}
            onCreateEmail={setCreateEmail}
            onCreateRole={setCreateRole}
            onCreatePassword={setCreatePassword}
            onCreateConfirm={setCreateConfirm}
            onSendInvite={setSendInvite}
            onInviteName={setInviteName}
            onInviteEmail={setInviteEmail}
            onInviteRole={setInviteRole}
            onCsv={setCsv}
            onSubmitCreate={submitCreate}
            onSubmitInvite={submitInvite}
            onBulk={() =>
              start(async () => {
                const res = await bulkInviteAction(csv);
                setMessage(`Bulk invite processed ${res.results.length} rows.`);
                router.refresh();
              })
            }
          />
        ) : selected ? (
          <EditPanel
            user={selected}
            roles={roles}
            canEdit={canEdit}
            canManage={canManage}
            showActions={showActions}
            pending={pending}
            editName={editName}
            editRole={editRole}
            onEditName={setEditName}
            onEditRole={setEditRole}
            onSaveProfile={() => saveEditProfile(selected.id)}
            onUnlock={() =>
              start(async () => {
                await setStatusAction(selected.id, "active");
                setUsers((list) =>
                  list.map((x) =>
                    x.id === selected.id ? { ...x, status: "active" } : x
                  )
                );
                setMessage(`${selected.email} is active.`);
              })
            }
            onDeactivate={() => setDeactivateUser(selected)}
            onDelete={() => setDeleteUser(selected)}
            canDelete={canDelete}
            isSelf={selected.id === currentUserId}
            isLastAdmin={
              selected.role_name === "Admin" &&
              !users.some(
                (u) =>
                  u.id !== selected.id && u.role_name === "Admin"
              )
            }
            onSetPassword={() => {
              setPasswordUser(selected);
              setNewPassword("");
              setConfirmPassword("");
              setPasswordError(null);
            }}
            onResetPassword={() => setResetUser(selected)}
          />
        ) : (
          <div className="text-muted-foreground flex flex-col items-start gap-3 py-8">
            <p className="text-sm">Select a person from the list to view or edit.</p>
            {canInvite ? (
              <Button type="button" onClick={openCreate}>
                <UserPlus />
                New user
              </Button>
            ) : null}
          </div>
        )}
      </section>

      <Dialog
        open={passwordUser != null}
        onOpenChange={(open) => {
          if (!open) {
            setPasswordUser(null);
            setPasswordError(null);
          }
        }}
      >
        <DialogContent className="gap-4 rounded-none p-4 sm:max-w-md" showCloseButton>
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
                  className="rounded-none"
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
                  className="rounded-none"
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

      <ConfirmDialog
        open={deactivateUser != null}
        onOpenChange={(open) => {
          if (!open) setDeactivateUser(null);
        }}
        title="Deactivate this account?"
        description={
          deactivateUser
            ? `${deactivateUser.full_name} (${deactivateUser.email}) will not be able to sign in until you unlock them.`
            : undefined
        }
        confirmLabel="Deactivate"
        destructive
        loading={pending}
        onConfirm={() => {
          if (!deactivateUser) return;
          const userId = deactivateUser.id;
          start(async () => {
            await setStatusAction(userId, "deactivated");
            setUsers((list) =>
              list.map((x) =>
                x.id === userId ? { ...x, status: "deactivated" } : x
              )
            );
            setDeactivateUser(null);
            setMessage("Account deactivated.");
          });
        }}
      />

      <ConfirmDialog
        open={deleteUser != null}
        onOpenChange={(open) => {
          if (!open) setDeleteUser(null);
        }}
        title="Delete this account?"
        description={
          deleteUser
            ? `${deleteUser.full_name} (${deleteUser.email}) will be removed. If other records still reference them, the account is deactivated instead. This cannot be undone from the UI.`
            : undefined
        }
        confirmLabel={pending ? "Deleting…" : "Delete user"}
        destructive
        loading={pending}
        onConfirm={() => {
          if (!deleteUser) return;
          const userId = deleteUser.id;
          const email = deleteUser.email;
          start(async () => {
            const res = await deleteUserAction(userId);
            if (!res.ok) {
              setMessage(res.error ?? "Could not delete this account.");
              setDeleteUser(null);
              return;
            }
            setDeleteUser(null);
            if (res.mode === "deleted") {
              setUsers((list) => list.filter((x) => x.id !== userId));
              setSelectedId(null);
              setMode(canInvite ? "create" : "edit");
              setMessage(`Deleted ${res.email}.`);
            } else {
              setUsers((list) =>
                list.map((x) =>
                  x.id === userId ? { ...x, status: "deactivated" } : x
                )
              );
              setMessage(
                `Could not remove ${email} because other records still reference them. Account deactivated instead.`
              );
            }
            router.refresh();
          });
        }}
      />
    </div>
  );
}

function CreatePanel({
  formId,
  roles,
  pending,
  createName,
  createEmail,
  createRole,
  createPassword,
  createConfirm,
  sendInvite,
  createError,
  inviteName,
  inviteEmail,
  inviteRole,
  csv,
  onCreateName,
  onCreateEmail,
  onCreateRole,
  onCreatePassword,
  onCreateConfirm,
  onSendInvite,
  onInviteName,
  onInviteEmail,
  onInviteRole,
  onCsv,
  onSubmitCreate,
  onSubmitInvite,
  onBulk,
}: {
  formId: string;
  roles: string[];
  pending: boolean;
  createName: string;
  createEmail: string;
  createRole: string;
  createPassword: string;
  createConfirm: string;
  sendInvite: boolean;
  createError: string | null;
  inviteName: string;
  inviteEmail: string;
  inviteRole: string;
  csv: string;
  onCreateName: (v: string) => void;
  onCreateEmail: (v: string) => void;
  onCreateRole: (v: string) => void;
  onCreatePassword: (v: string) => void;
  onCreateConfirm: (v: string) => void;
  onSendInvite: (v: boolean) => void;
  onInviteName: (v: string) => void;
  onInviteEmail: (v: string) => void;
  onInviteRole: (v: string) => void;
  onCsv: (v: string) => void;
  onSubmitCreate: (e: FormEvent) => void;
  onSubmitInvite: (formData: FormData) => void;
  onBulk: () => void;
}) {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h2 className="font-heading text-foreground text-base font-semibold">
          New user
        </h2>
        <p className="text-muted-foreground mt-0.5 text-xs">
          Create with email and password. They can sign in immediately and change
          the password from the profile menu. Invite email is optional.
        </p>
      </div>

      <form
        id={formId}
        data-testid="create-user-form"
        className="flex flex-col gap-4"
        autoComplete="off"
        onSubmit={onSubmitCreate}
      >
        {createError ? (
          <div
            className="border-destructive/40 bg-destructive/5 text-destructive border px-3 py-2.5 text-sm"
            role="alert"
          >
            {createError}
          </div>
        ) : null}
        <div className={formFieldClass}>
          <Label htmlFor={`${formId}-name`}>Name</Label>
          <Input
            id={`${formId}-name`}
            name="full_name"
            required
            value={createName}
            onChange={(e) => onCreateName(e.target.value)}
            disabled={pending}
            className="rounded-none"
          />
        </div>
        <div className={formFieldClass}>
          <Label htmlFor={`${formId}-email`}>Email</Label>
          <Input
            id={`${formId}-email`}
            name="email"
            type="email"
            required
            value={createEmail}
            onChange={(e) => onCreateEmail(e.target.value)}
            disabled={pending}
            className="rounded-none"
          />
        </div>
        <div className={formFieldClass}>
          <Label htmlFor={`${formId}-role`}>Role</Label>
          <Select
            id={`${formId}-role`}
            name="role_name"
            value={createRole}
            onChange={(e) => onCreateRole(e.target.value)}
            disabled={pending}
            className="rounded-none"
          >
            {roles.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </Select>
        </div>
        <div className={formFieldClass}>
          <Label htmlFor={`${formId}-password`}>Password</Label>
          <Input
            id={`${formId}-password`}
            name="password"
            type="password"
            autoComplete="new-password"
            required
            minLength={PASSWORD_MIN_LENGTH}
            value={createPassword}
            onChange={(e) => onCreatePassword(e.target.value)}
            disabled={pending}
            className="rounded-none"
          />
          <p className="text-muted-foreground text-xs">
            At least {PASSWORD_MIN_LENGTH} characters. They can change this later.
          </p>
        </div>
        <div className={formFieldClass}>
          <Label htmlFor={`${formId}-confirm`}>Confirm password</Label>
          <Input
            id={`${formId}-confirm`}
            name="confirmPassword"
            type="password"
            autoComplete="new-password"
            required
            minLength={PASSWORD_MIN_LENGTH}
            value={createConfirm}
            onChange={(e) => onCreateConfirm(e.target.value)}
            disabled={pending}
            className="rounded-none"
          />
        </div>
        <label className="flex items-start gap-2.5 text-sm">
          <input
            type="checkbox"
            className="border-input mt-0.5 size-4 shrink-0 rounded-none border"
            checked={sendInvite}
            onChange={(e) => onSendInvite(e.target.checked)}
            disabled={pending}
          />
          <span>
            <span className="font-medium">Also send invite email</span>
            <span className="text-muted-foreground mt-0.5 block text-xs">
              Optional. Not required — they can sign in with the password you set.
            </span>
          </span>
        </label>
        <CardFooter>
          <Button type="submit" disabled={pending} data-testid="create-user-submit">
            <UserPlus />
            {pending ? "Creating…" : "Create user"}
          </Button>
        </CardFooter>
      </form>

      <details className="border-border border-t pt-4">
        <summary className="text-foreground cursor-pointer text-sm font-medium">
          Email invite without a password
        </summary>
        <form action={onSubmitInvite} className="mt-3 grid gap-3">
          <p className="text-muted-foreground text-xs">
            Creates the account with the local default password and queues an
            invite email.
          </p>
          <div className={formFieldClass}>
            <Label htmlFor={`${formId}-invite-name`}>Name</Label>
            <Input
              id={`${formId}-invite-name`}
              name="full_name"
              required
              value={inviteName}
              onChange={(e) => onInviteName(e.target.value)}
              className="rounded-none"
            />
          </div>
          <div className={formFieldClass}>
            <Label htmlFor={`${formId}-invite-email`}>Email</Label>
            <Input
              id={`${formId}-invite-email`}
              name="email"
              type="email"
              required
              value={inviteEmail}
              onChange={(e) => onInviteEmail(e.target.value)}
              className="rounded-none"
            />
          </div>
          <div className={formFieldClass}>
            <Label htmlFor={`${formId}-invite-role`}>Role</Label>
            <Select
              id={`${formId}-invite-role`}
              name="role_name"
              value={inviteRole}
              onChange={(e) => onInviteRole(e.target.value)}
              className="rounded-none"
            >
              {roles.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </Select>
          </div>
          <Button type="submit" variant="outline" disabled={pending}>
            <Mail />
            Send invite
          </Button>
        </form>
      </details>

      <details className="border-border border-t pt-4">
        <summary className="text-foreground cursor-pointer text-sm font-medium">
          Bulk invite (CSV)
        </summary>
        <div className="mt-3 grid gap-3">
          <Textarea
            className="min-h-28 rounded-none font-mono text-xs"
            value={csv}
            onChange={(e) => onCsv(e.target.value)}
            aria-label="Bulk invite CSV"
          />
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={onBulk}
          >
            Import CSV
          </Button>
        </div>
      </details>
    </div>
  );
}

function EditPanel({
  user,
  roles,
  canEdit,
  canManage,
  canDelete,
  showActions,
  pending,
  editName,
  editRole,
  isSelf,
  isLastAdmin,
  onEditName,
  onEditRole,
  onSaveProfile,
  onUnlock,
  onDeactivate,
  onDelete,
  onSetPassword,
  onResetPassword,
}: {
  user: UserRow;
  roles: string[];
  canEdit: boolean;
  canManage: boolean;
  canDelete: boolean;
  showActions: boolean;
  pending: boolean;
  editName: string;
  editRole: string;
  isSelf: boolean;
  isLastAdmin: boolean;
  onEditName: (v: string) => void;
  onEditRole: (v: string) => void;
  onSaveProfile: () => void;
  onUnlock: () => void;
  onDeactivate: () => void;
  onDelete: () => void;
  onSetPassword: () => void;
  onResetPassword: () => void;
}) {
  const nameId = useId();
  const inactive = user.status !== "active";
  const nameDirty =
    Boolean(editName.trim()) && editName.trim() !== user.full_name;
  const roleDirty = Boolean(editRole) && editRole !== user.role_name;
  const lastAdminBlocked =
    isLastAdmin && roleDirty && editRole !== "Admin";
  const saveDisabled =
    pending || (!nameDirty && !roleDirty) || lastAdminBlocked;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start gap-3">
        <RoleAvatar
          name={user.full_name}
          role={user.role_name}
          className="rounded-none"
        />
        <div className="min-w-0">
          <h2 className="font-heading text-foreground text-base font-semibold">
            {user.full_name}
          </h2>
          <p className="text-muted-foreground truncate text-xs">{user.email}</p>
          <p className="mt-1 flex items-center gap-1.5">
            <RoleDot role={user.role_name} />
            <span className="text-xs">{user.role_name}</span>
            <span className="text-muted-foreground text-xs">·</span>
            <StatusText status={user.status} />
            {user.mfa_required ? (
              <>
                <span className="text-muted-foreground text-xs">·</span>
                <span className="text-muted-foreground text-xs">2FA flagged</span>
              </>
            ) : null}
          </p>
        </div>
      </div>

      {canEdit ? (
        <div className={formFieldClass}>
          <Label htmlFor={nameId}>Name</Label>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id={nameId}
              value={editName}
              onChange={(e) => onEditName(e.target.value)}
              disabled={pending}
              aria-label={`Edit name for ${user.email}`}
              className="min-w-48 flex-1 rounded-none"
            />
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => {
                const el = document.getElementById(nameId);
                if (el instanceof HTMLInputElement) el.focus();
              }}
            >
              Edit name
            </Button>
          </div>
        </div>
      ) : null}

      {canEdit ? (
        <div className={formFieldClass}>
          <Label htmlFor={`${nameId}-role`}>Role</Label>
          <Select
            id={`${nameId}-role`}
            data-testid="user-role-select"
            value={editRole}
            disabled={pending}
            className="rounded-none"
            aria-label={`Edit role for ${user.email}`}
            onChange={(e) => onEditRole(e.target.value)}
          >
            {roles.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </Select>
          {isLastAdmin && editRole !== "Admin" ? (
            <p className="text-muted-foreground text-xs">
              Cannot remove the last admin role.
            </p>
          ) : null}
        </div>
      ) : (
        <p className="flex items-center gap-1.5 text-sm">
          <RoleDot role={user.role_name} />
          {user.role_name}
        </p>
      )}

      {canEdit || (showActions && canManage) ? (
        <div className="flex flex-col gap-3">
          <h3 className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
            Password &amp; access
          </h3>
          <div className="flex flex-wrap gap-2">
            {canEdit ? (
              <Button
                type="button"
                data-testid="user-role-save"
                disabled={saveDisabled}
                onClick={onSaveProfile}
              >
                Save
              </Button>
            ) : null}
            {canManage ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending}
                  onClick={onSetPassword}
                >
                  <KeyRound />
                  Set password
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending}
                  onClick={onResetPassword}
                >
                  Reset password
                </Button>
                {inactive ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pending}
                    onClick={onUnlock}
                  >
                    <Lock />
                    {user.status === "deactivated" ? "Reactivate" : "Unlock"}
                  </Button>
                ) : null}
                {user.status !== "deactivated" ? (
                  <Button
                    type="button"
                    variant="destructive"
                    disabled={pending}
                    onClick={onDeactivate}
                  >
                    <UserX />
                    Deactivate
                  </Button>
                ) : null}
                {canDelete ? (
                  <Button
                    type="button"
                    variant="destructive"
                    disabled={pending || isSelf || isLastAdmin}
                    onClick={onDelete}
                    data-testid="delete-user"
                    title={
                      isSelf
                        ? "You cannot delete the signed-in account."
                        : isLastAdmin
                          ? "Cannot delete the last admin."
                          : "Delete this account"
                    }
                  >
                    <Trash2 />
                    Delete
                  </Button>
                ) : null}
              </>
            ) : null}
          </div>
          {canManage ? (
            <p className="text-muted-foreground flex items-start gap-1.5 text-xs">
              <ShieldAlert className="mt-px size-3.5 shrink-0" aria-hidden />
              {isSelf
                ? "You cannot delete the signed-in account."
                : isLastAdmin
                  ? "Cannot delete the last admin."
                  : "Deactivate stops sign-in. Delete removes the person (red confirm); if other records still reference them, they are deactivated instead."}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
