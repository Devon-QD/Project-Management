/** Recipients for a late PO: project PMs + linked-task assignees. Same people, no copies. */
export function lateDeliveryRecipientIds(input: {
  members: { user_id: string; project_role?: string | null }[];
  users: { id: string; role_name: string }[];
  assigneeIds: Array<string | null | undefined>;
}): string[] {
  const ids = new Set<string>();
  const byId = new Map(input.users.map((u) => [u.id, u]));
  for (const m of input.members) {
    if (m.project_role === "pm") ids.add(m.user_id);
    if (byId.get(m.user_id)?.role_name === "Project Manager") ids.add(m.user_id);
  }
  for (const id of input.assigneeIds) {
    if (id) ids.add(id);
  }
  return [...ids];
}
