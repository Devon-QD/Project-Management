"use client";

import { UserPlus } from "lucide-react";
import {
  useEffect,
  useId,
  useMemo,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { formFieldClass } from "@/lib/control-styles";
import { addMemberAction } from "@/modules/projects/actions";
import {
  PROJECT_ROLE_LABELS,
  PROJECT_TEAM_ROLES,
  type ProjectTeamRole,
} from "@/modules/projects/team-roles";

export type TeamOrgUser = {
  id: string;
  full_name: string;
  role_name: string;
  email?: string;
};

type AddMemberFormProps = {
  projectId: string;
  users: TeamOrgUser[];
  memberUserIds: string[];
};

export function AddMemberButton({
  projectId,
  users,
  memberUserIds,
}: AddMemberFormProps) {
  const [open, setOpen] = useState(false);
  const available = useMemo(
    () => users.filter((u) => !memberUserIds.includes(u.id)),
    [users, memberUserIds]
  );

  return (
    <>
      <Button
        type="button"
        size="sm"
        onClick={() => setOpen(true)}
        disabled={available.length === 0}
        data-testid="add-member"
      >
        <UserPlus />
        Add member
      </Button>
      <AddMemberDialog
        open={open}
        onOpenChange={setOpen}
        projectId={projectId}
        users={available}
      />
    </>
  );
}

function AddMemberDialog({
  open,
  onOpenChange,
  projectId,
  users,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  users: TeamOrgUser[];
}) {
  const router = useRouter();
  const formId = useId();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [userId, setUserId] = useState(users[0]?.id ?? "");
  const [role, setRole] = useState<ProjectTeamRole>("member");

  useEffect(() => {
    if (!open) return;
    if (!users.some((u) => u.id === userId)) {
      setUserId(users[0]?.id ?? "");
    }
  }, [open, users, userId]);

  function reset() {
    setError(null);
    setUserId(users[0]?.id ?? "");
    setRole("member");
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const fd = new FormData();
    fd.set("project_id", projectId);
    fd.set("user_id", userId);
    fd.set("project_role", role);
    start(async () => {
      const res = await addMemberAction(fd);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      reset();
      onOpenChange(false);
      router.refresh();
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent
        className="gap-4 rounded-none p-4 sm:max-w-md"
        showCloseButton
        data-testid="add-member-dialog"
      >
        <DialogHeader>
          <DialogTitle>Add member</DialogTitle>
          <DialogDescription>
            People already on this project are hidden. PM can manage the team.
          </DialogDescription>
        </DialogHeader>
        {users.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Everyone in the organisation is already on this team.
          </p>
        ) : (
          <form id={formId} className="flex flex-col gap-4" onSubmit={submit}>
            {error ? (
              <div
                className="border-destructive/40 bg-destructive/5 text-destructive border px-3 py-2.5 text-sm"
                role="alert"
              >
                {error}
              </div>
            ) : null}
            <div className={formFieldClass}>
              <Label htmlFor={`${formId}-user`}>Person</Label>
              <Select
                id={`${formId}-user`}
                name="user_id"
                required
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                disabled={pending}
                className="rounded-none"
              >
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.full_name} ({u.role_name})
                  </option>
                ))}
              </Select>
            </div>
            <div className={formFieldClass}>
              <Label htmlFor={`${formId}-role`}>Project role</Label>
              <Select
                id={`${formId}-role`}
                name="project_role"
                value={role}
                onChange={(e) => setRole(e.target.value as ProjectTeamRole)}
                disabled={pending}
                className="rounded-none"
              >
                {PROJECT_TEAM_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {PROJECT_ROLE_LABELS[r]}
                  </option>
                ))}
              </Select>
            </div>
          </form>
        )}
        <DialogFooter className="rounded-none">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={pending}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            disabled={pending || users.length === 0}
            data-testid="add-member-submit"
          >
            {pending ? "Adding…" : "Add"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
