import { listLocalUsers } from "@/lib/auth/local-users";
import { mentionsToPlain } from "@/lib/mentions/tokens";

/** `@[Name](id)` → `@Current Name` for print, PDF, e-mail and exports. */
export function plainMentions(text: string | null | undefined) {
  const users = listLocalUsers();
  return mentionsToPlain(
    text,
    (id) => users.find((u) => u.id === id)?.full_name
  );
}
