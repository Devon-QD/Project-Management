"use client";

import {
  useEffect,
  useId,
  useMemo,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import { useRouter } from "next/navigation";
import {
  Copy,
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
  changeRolesAction,
  createUserAction,
  deleteUserAction,
  inviteUserAction,
  sendResetLinkAction,
  setStatusAction,
  setUserPasswordAction,
  updateUserNameAction,
} from "@/modules/users/actions";
import { formatRoleNames } from "@/lib/permissions/session-roles";

/** Keep in sync with DEFAULT_AUTH_POLICY.password_min_length (server). */
const PASSWORD_MIN_LENGTH = 12;

type UserRow = {
  id: string;
  email: string;
  full_name: string;
  role_name: string;
  role_names: string[];
  status: string;
  mfa_required: boolean;
};

function rolesOf(user: {
  role_name: string;
  role_names?: string[] | null;
}): string[] {
  if (user.role_names?.length) return [...user.role_names];
  return user.role_name ? [user.role_name] : [];
}

function sameRoles(a: string[], b: string[]) {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((v, i) => v === right[i]);
}

function toggleRole(list: string[], role: string, on: boolean) {
  if (on) return list.includes(role) ? list : [...list, role];
  return list.filter((r) => r !== role);
}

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

type LinkEmailStatus = "sent" | "queued" | "not_set_up" | "failed";

/** A just-issued invite / reset link, shown once so an Admin can pass it on. */
type IssuedLink = {
  kind: "invite" | "reset";
  email: string;
  url: string;
  expiresAt: string;
  emailStatus: LinkEmailStatus;
};

function linkSummary(link: IssuedLink) {
  const what = link.kind === "invite" ? "Invite link" : "Password reset link";
  switch (link.emailStatus) {
    case "sent":
      return `${what} emailed to ${link.email}. It works once and expires in 72 hours.`;
    case "queued":
      return `${what} for ${link.email} is queued to email. It works once and expires in 72 hours.`;
    case "failed":
      return `${what} for ${link.email}: the email could not be sent (see Settings → Email). Copy the link below and send it to them yourself. It works once and expires in 72 hours.`;
    default:
      return `${what} for ${link.email}: email is not set up (Settings → Email), so nothing was sent. Copy the link below and send it to them yourself. It works once and expires in 72 hours.`;
  }
}

function IssuedLinkBox({ link }: { link: IssuedLink }) {
  const [copied, setCopied] = useState(false);
  const expires = new Date(link.expiresAt).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (
    <div
      className="border-border bg-muted/40 mb-4 flex flex-col gap-2 border px-3 py-2.5 text-sm"
      data-testid="issued-link"
      role="status"
    >
      <p>{linkSummary(link)}</p>
      <div className="flex items-center gap-2">
        <Input
          readOnly
          value={link.url}
          aria-label={`${link.kind === "invite" ? "Invite" : "Reset"} link for ${link.email}`}
          data-testid="issued-link-url"
          className="rounded-md font-mono text-xs"
          onFocus={(e) => e.currentTarget.select()}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            void navigator.clipboard?.writeText(link.url).then(
              () => setCopied(true),
              () => setCopied(false)
            );
          }}
        >
          <Copy />
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <p className="text-muted-foreground text-xs">
        Expires {expires}. Only share it with {link.email}: whoever opens it
        chooses the password.
      </p>
    </div>
  );
}

function toRow(user: {
  id: string;
  email: string;
  full_name: string;
  role_name: string;
  role_names?: string[] | null;
  status: string;
  mfa_required: boolean;
}): UserRow {
  const role_names = rolesOf(user);
  return {
    id: user.id,
    email: user.email,
    full_name: user.full_name,
    role_name: user.role_name,
    role_names,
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
  const [users, setUsers] = useState(() => initialUsers.map(toRow));
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [issuedLink, setIssuedLink] = useState<IssuedLink | null>(null);
  const [csv, setCsv] = useState("email,full_name,role_name\n");
  const [pending, start] = useTransition();
  const [mode, setMode] = useState<PanelMode>(canInvite ? "create" : "edit");
  const [selectedId, setSelectedId] = useState<string | null>(
    canInvite ? null : (initialUsers[0]?.id ?? null)
  );
  const [editName, setEditName] = useState("");
  const [editRoles, setEditRoles] = useState<string[]>([]);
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
  const [createRoles, setCreateRoles] = useState<string[]>(["Project Manager"]);
  const [createPassword, setCreatePassword] = useState("");
  const [createConfirm, setCreateConfirm] = useState("");
  const [sendInvite, setSendInvite] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("Viewer");

  // Soft-nav / router.refresh must pick up SQL SoT names (not a stale mount snapshot).
  const usersSoTKey = initialUsers
    .map((u) => `${u.id}:${u.full_name}:${u.role_names?.join(",") ?? u.role_name}`)
    .join("|");
  useEffect(() => {
    setUsers(initialUsers.map(toRow));
    // intentionally keyed by usersSoTKey only — ignore new array identity on soft refresh
    // eslint-disable-next-line react-hooks/exhaustive-deps -- SoT signature
  }, [usersSoTKey]);

  const selected = users.find((u) => u.id === selectedId) ?? null;
  const showActions = canEdit || canManage;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? users.filter(
          (u) =>
            u.full_name.toLowerCase().includes(q) ||
            u.email.toLowerCase().includes(q) ||
            u.role_name.toLowerCase().includes(q) ||
            u.role_names.some((r) => r.toLowerCase().includes(q))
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
    setIssuedLink(null);
  }

  function openEdit(user: UserRow) {
    setMode("edit");
    setSelectedId(user.id);
    setEditName(user.full_name);
    setEditRoles(rolesOf(user));
    setMessage(null);
    setIssuedLink(null);
  }

  function saveEditProfile(userId: string) {
    const current = users.find((u) => u.id === userId);
    if (!current) return;
    const nextName = editName.trim();
    const nameDirty = nextName.length > 0 && nextName !== current.full_name;
    const nextRoles = editRoles.length ? editRoles : rolesOf(current);
    const roleDirty = !sameRoles(nextRoles, rolesOf(current));
    if (!nameDirty && !roleDirty) return;
    start(async () => {
      const notes: string[] = [];
      let full_name = current.full_name;
      let role_name = current.role_name;
      let role_names = rolesOf(current);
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
        const res = await changeRolesAction(userId, nextRoles);
        if (!res.ok) {
          setUsers((list) =>
            list.map((x) => (x.id === userId ? { ...x, full_name } : x))
          );
          setMessage(
            notes.length
              ? `${notes.join(". ")}. ${res.error ?? "Could not update roles."}`
              : (res.error ?? "Could not update roles.")
          );
          return;
        }
        role_name = res.role_name;
        role_names = res.role_names;
        setEditRoles(role_names);
        notes.push(`Roles updated to ${formatRoleNames(role_names)}`);
      }
      setUsers((list) =>
        list.map((x) =>
          x.id === userId ? { ...x, full_name, role_name, role_names } : x
        )
      );
      setMessage(`${notes.join(". ")}.`);
      router.refresh();
      queueMicrotask(() => router.refresh());
    });
  }

  function submitCreate(e: FormEvent) {
    e.preventDefault();
    setCreateError(null);
    if (createRoles.length === 0) {
      setCreateError("Select at least one role.");
      return;
    }
    start(async () => {
      const res = await createUserAction({
        email: createEmail,
        full_name: createName,
        role_name: createRoles[0]!,
        role_names: createRoles,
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
      setCreateRoles(["Project Manager"]);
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
      setIssuedLink({
        kind: "invite",
        email: res.user.email,
        url: res.inviteUrl,
        expiresAt: res.expiresAt,
        emailStatus: res.emailStatus,
      });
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
            className="rounded-md pl-8"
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
                      className="rounded-md"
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
                          {formatRoleNames(rolesOf(u))}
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
        {issuedLink ? <IssuedLinkBox link={issuedLink} /> : null}

        {mode === "create" && canInvite ? (
          <CreatePanel
            formId={createFormId}
            roles={roles}
            pending={pending}
            createName={createName}
            createEmail={createEmail}
            createRoles={createRoles}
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
            onCreateRoles={setCreateRoles}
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
                const invited = res.results.filter((r) => "inviteUrl" in r).length;
                setMessage(
                  `Bulk invite processed ${res.results.length} rows: ${invited} invited, each with a one-time link to choose their password.`
                );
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
            editRoles={editRoles}
            onEditName={setEditName}
            onEditRoles={setEditRoles}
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
              rolesOf(selected).includes("Admin") &&
              !users.some(
                (u) => u.id !== selected.id && rolesOf(u).includes("Admin")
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
        <DialogContent className="gap-4 rounded-md p-4 sm:max-w-md" showCloseButton>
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
                  className="rounded-md"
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
                  className="rounded-md"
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
        title="Send a password reset link?"
        description={
          resetUser
            ? `${resetUser.full_name} (${resetUser.email}) gets a link to choose a new password. It works once and expires in 72 hours. Their current password keeps working until they use it.`
            : undefined
        }
        confirmLabel="Send reset link"
        loading={pending}
        onConfirm={() => {
          if (!resetUser) return;
          const userId = resetUser.id;
          start(async () => {
            const res = await sendResetLinkAction(userId);
            setResetUser(null);
            if (!res.ok) {
              setMessage(res.error ?? "Could not send a reset link.");
              return;
            }
            setMessage(null);
            setIssuedLink({
              kind: "reset",
              email: res.email,
              url: res.resetUrl,
              expiresAt: res.expiresAt,
              emailStatus: res.emailStatus,
            });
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

function RoleChecklist({
  id,
  roles,
  selected,
  disabled,
  onChange,
}: {
  id: string;
  roles: string[];
  selected: string[];
  disabled?: boolean;
  onChange: (next: string[]) => void;
}) {
  return (
    <fieldset
      className="border-border space-y-2 border p-3"
      data-testid={id}
      disabled={disabled}
    >
      <legend className="px-1 text-xs font-medium">Roles</legend>
      <p className="text-muted-foreground text-xs">
        Select one or more. Permissions are combined (OR). Admin stays special.
      </p>
      <ul className="grid gap-1.5">
        {roles.map((r) => {
          const checked = selected.includes(r);
          return (
            <li key={r}>
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="border-input size-4 shrink-0 rounded-md border"
                  checked={checked}
                  disabled={disabled}
                  data-testid={`role-check-${r}`}
                  onChange={(e) =>
                    onChange(toggleRole(selected, r, e.target.checked))
                  }
                />
                <RoleDot role={r} />
                <span>{r}</span>
              </label>
            </li>
          );
        })}
      </ul>
      {selected.length === 0 ? (
        <p className="text-destructive text-xs">Select at least one role.</p>
      ) : (
        <p className="text-muted-foreground text-xs">
          Assigned: {formatRoleNames(selected)}
        </p>
      )}
    </fieldset>
  );
}

function CreatePanel({
  formId,
  roles,
  pending,
  createName,
  createEmail,
  createRoles,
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
  onCreateRoles,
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
  createRoles: string[];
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
  onCreateRoles: (v: string[]) => void;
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
            className="rounded-md"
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
            className="rounded-md"
          />
        </div>
        <RoleChecklist
          id="create-user-roles"
          roles={roles}
          selected={createRoles}
          disabled={pending}
          onChange={onCreateRoles}
        />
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
            className="rounded-md"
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
            className="rounded-md"
          />
        </div>
        <label className="flex items-start gap-2.5 text-sm">
          <input
            type="checkbox"
            className="border-input mt-0.5 size-4 shrink-0 rounded-md border"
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
            Creates the account and emails a one-time link (72 hours) for them
            to choose their own password. You also get the link to copy.
          </p>
          <div className={formFieldClass}>
            <Label htmlFor={`${formId}-invite-name`}>Name</Label>
            <Input
              id={`${formId}-invite-name`}
              name="full_name"
              required
              value={inviteName}
              onChange={(e) => onInviteName(e.target.value)}
              className="rounded-md"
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
              className="rounded-md"
            />
          </div>
          <div className={formFieldClass}>
            <Label htmlFor={`${formId}-invite-role`}>Role</Label>
            <Select
              id={`${formId}-invite-role`}
              name="role_name"
              value={inviteRole}
              onChange={(e) => onInviteRole(e.target.value)}
              className="rounded-md"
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
            className="min-h-28 rounded-md font-mono text-xs"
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
  editRoles,
  isSelf,
  isLastAdmin,
  onEditName,
  onEditRoles,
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
  editRoles: string[];
  isSelf: boolean;
  isLastAdmin: boolean;
  onEditName: (v: string) => void;
  onEditRoles: (v: string[]) => void;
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
  const roleDirty = !sameRoles(editRoles, rolesOf(user));
  const lastAdminBlocked =
    isLastAdmin && roleDirty && !editRoles.includes("Admin");
  const saveDisabled =
    pending ||
    (!nameDirty && !roleDirty) ||
    lastAdminBlocked ||
    editRoles.length === 0;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start gap-3">
        <RoleAvatar
          name={user.full_name}
          role={user.role_name}
          className="rounded-md"
        />
        <div className="min-w-0">
          <h2 className="font-heading text-foreground text-base font-semibold">
            {user.full_name}
          </h2>
          <p className="text-muted-foreground truncate text-xs">{user.email}</p>
          <p className="mt-1 flex items-center gap-1.5">
            <RoleDot role={user.role_name} />
            <span className="text-xs">{formatRoleNames(rolesOf(user))}</span>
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
              className="min-w-48 flex-1 rounded-md"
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
          <RoleChecklist
            id="user-role-select"
            roles={roles}
            selected={editRoles}
            disabled={pending}
            onChange={onEditRoles}
          />
          {isLastAdmin && !editRoles.includes("Admin") ? (
            <p className="text-muted-foreground text-xs">
              Cannot remove the last admin role.
            </p>
          ) : null}
        </div>
      ) : (
        <p className="flex items-center gap-1.5 text-sm">
          <RoleDot role={user.role_name} />
          {formatRoleNames(rolesOf(user))}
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
                  <Mail />
                  Send reset link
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
