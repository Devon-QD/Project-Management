"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { addMemberAction } from "@/modules/projects/actions";

type Props = {
  projectId: string;
  users: { id: string; full_name: string; role_name: string }[];
};

export function AddMemberForm({ projectId, users }: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();

  return (
    <form
      className="grid max-w-md gap-2"
      action={(fd) =>
        start(async () => {
          await addMemberAction(fd);
          router.refresh();
        })
      }
    >
      <input type="hidden" name="project_id" value={projectId} />
      <Label htmlFor="user_id">Add member</Label>
      <select
        id="user_id"
        name="user_id"
        required
        className="border-input bg-background h-9 rounded-md border px-3 text-sm"
      >
        {users.map((u) => (
          <option key={u.id} value={u.id}>
            {u.full_name} ({u.role_name})
          </option>
        ))}
      </select>
      <select
        name="project_role"
        defaultValue="member"
        className="border-input bg-background h-9 rounded-md border px-3 text-sm"
      >
        <option value="pm">PM</option>
        <option value="member">Member</option>
        <option value="viewer">Viewer</option>
      </select>
      <Button type="submit" size="sm" disabled={pending}>
        Add
      </Button>
    </form>
  );
}
