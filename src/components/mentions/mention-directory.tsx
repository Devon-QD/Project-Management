"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";

import type { MentionCandidate } from "@/lib/mentions/editor-model";
import { mentionDirectoryAction } from "@/modules/mentions/actions";

export type DirectoryUser = MentionCandidate & { active: boolean };

type Directory = {
  users: DirectoryUser[];
  byId: Map<string, DirectoryUser>;
  viewerId: string | null;
};

const MentionDirectoryContext = createContext<Directory>({
  users: [],
  byId: new Map(),
  viewerId: null,
});

/** Org users with live names; the layout persists across navigations, so refresh on focus. */
export function MentionDirectoryProvider({
  users: initial,
  viewerId,
  children,
}: {
  users: DirectoryUser[];
  viewerId: string | null;
  children: React.ReactNode;
}) {
  const [users, setUsers] = useState(initial);

  useEffect(() => {
    if (!viewerId) return;
    const refresh = () => {
      mentionDirectoryAction()
        .then(setUsers)
        .catch(() => {});
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [viewerId]);

  const value = useMemo(
    () => ({ users, byId: new Map(users.map((u) => [u.id, u])), viewerId }),
    [users, viewerId]
  );
  return (
    <MentionDirectoryContext.Provider value={value}>
      {children}
    </MentionDirectoryContext.Provider>
  );
}

export function useMentionDirectory() {
  return useContext(MentionDirectoryContext);
}
