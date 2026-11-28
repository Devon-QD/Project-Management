"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { ConfirmDialog } from "@/components/confirm-dialog";
import {
  dataListEmptyClass,
  dataListRowClass,
} from "@/components/data-table-styles";
import { LineItemMenu } from "@/components/line-item-menu";
import { RoleAvatar, RoleDot } from "@/components/role-avatar";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { AddMemberButton, type TeamOrgUser } from "@/modules/projects/add-member-form";
import { removeMemberAction } from "@/modules/projects/actions";
import {
  memberRemovalBlock,
  projectRoleLabel,
} from "@/modules/projects/team-roles";

export type TeamMemberRow = {
  id: string;
  org_id?: string | null;
  project_id: string;
  user_id: string;
  user_name: string;
  project_role: string;
  org_role?: string | null;
  email?: string | null;
};

type Props = {
  projectId: string;
  members: TeamMemberRow[];
  users: TeamOrgUser[];
  canEdit: boolean;
  currentUserId: string;
};

export function ProjectTeamClient({
  projectId,
  members,
  users,
  canEdit,
  currentUserId,
}: Props) {
  const router = useRouter();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [target, setTarget] = useState<TeamMemberRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const memberUserIds = useMemo(
    () => members.map((m) => m.user_id),
    [members]
  );

  const isSelf = target?.user_id === currentUserId;
  const lastPm = target ? memberRemovalBlock(target, members) === "last_pm" : false;

  const confirmTitle = lastPm
    ? "Cannot remove last PM"
    : isSelf
      ? "Remove yourself from this team?"
      : `Remove ${target?.user_name ?? "member"}?`;

  const confirmDescription = lastPm
    ? "This is the last remaining project manager. Assign another PM before removing them."
    : isSelf
      ? "You will stay signed in and can still open this project if your organisation role allows it, but you will stop receiving team notifications, report emails, and @-mention suggestions for this job."
      : `“${target?.user_name ?? "This person"}” will leave the project team. Their team notifications for this project are cleared.`;

  function openRemove(member: TeamMemberRow) {
    setError(null);
    setTarget(member);
    setConfirmOpen(true);
  }

  function onConfirm() {
    if (!target || lastPm) {
      setConfirmOpen(false);
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await removeMemberAction(projectId, target.id);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setConfirmOpen(false);
      setTarget(null);
      router.refresh();
    });
  }

  return (
    <>
      <Card dense className="overflow-hidden p-0 sm:p-0" data-testid="project-team-card">
        <div className="border-border flex items-center justify-between gap-3 border-b px-4 py-3">
          <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
            {members.length === 1 ? "1 person" : `${members.length} people`}
          </p>
          {canEdit ? (
            <AddMemberButton
              projectId={projectId}
              users={users}
              memberUserIds={memberUserIds}
            />
          ) : null}
        </div>
        <ul data-testid="project-team-list">
          {members.length === 0 ? (
            <li className={dataListEmptyClass} data-testid="project-team-empty">
              No team members yet.
            </li>
          ) : (
            members.map((m) => {
              const blocked = memberRemovalBlock(m, members);
              const orgRole = m.org_role || users.find((u) => u.id === m.user_id)?.role_name;
              const email = m.email || users.find((u) => u.id === m.user_id)?.email;
              const self = m.user_id === currentUserId;
              return (
                <li
                  key={m.id}
                  data-testid="project-team-row"
                  data-member-id={m.id}
                  data-user-id={m.user_id}
                  className={cn(
                    dataListRowClass,
                    "flex items-center justify-between gap-3 last:border-b-0"
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <RoleAvatar
                      name={m.user_name}
                      role={orgRole}
                      size="sm"
                      className="rounded-none"
                    />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">
                        {m.user_name}
                        {self ? (
                          <span className="text-muted-foreground font-normal">
                            {" "}
                            · you
                          </span>
                        ) : null}
                      </div>
                      <div className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs">
                        <RoleDot role={orgRole} />
                        <span className="truncate">
                          {projectRoleLabel(m.project_role)}
                          {orgRole ? ` · ${orgRole}` : ""}
                          {email ? ` · ${email}` : ""}
                        </span>
                      </div>
                    </div>
                  </div>
                  {canEdit && blocked !== "last_pm" ? (
                    <span data-row-action>
                      <LineItemMenu
                        label={m.user_name}
                        testId={`team-member-menu-${m.id}`}
                        canDelete
                        onDelete={() => openRemove(m)}
                      />
                    </span>
                  ) : canEdit && blocked === "last_pm" ? (
                    <span
                      className="text-muted-foreground shrink-0 text-xs"
                      data-testid="team-last-pm"
                    >
                      Last PM
                    </span>
                  ) : null}
                </li>
              );
            })
          )}
        </ul>
      </Card>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={(next) => {
          setConfirmOpen(next);
          if (!next) {
            setTarget(null);
            setError(null);
          }
        }}
        title={confirmTitle}
        description={confirmDescription}
        confirmLabel={
          lastPm ? "OK" : pending ? "Removing…" : isSelf ? "Remove me" : "Delete"
        }
        destructive={!lastPm}
        loading={pending}
        onConfirm={onConfirm}
      >
        {error ? (
          <p className="text-destructive text-sm" role="alert">
            {error}
          </p>
        ) : null}
      </ConfirmDialog>
    </>
  );
}
