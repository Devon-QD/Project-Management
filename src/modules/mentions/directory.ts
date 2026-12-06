import "server-only";

import { listLocalUsers } from "@/lib/auth/local-users";
import type { MentionCandidate } from "@/lib/mentions/editor-model";

export type MentionDirectoryUser = MentionCandidate & { active: boolean };

/** Every org user (live names) so chips resolve renames; only active ones are suggested. */
export function mentionDirectory(orgId: string): MentionDirectoryUser[] {
  return listLocalUsers()
    .filter((u) => u.org_id === orgId)
    .map((u) => ({
      id: u.id,
      name: u.full_name,
      email: u.email,
      role: u.role_name,
      active: u.status === "active",
    }))
    // Same order every time, even for two people with one name, so the
    // browser keeps its list when a refresh brings the same one (1.39.0).
    .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
