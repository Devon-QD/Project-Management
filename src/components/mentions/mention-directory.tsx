"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";

import type { MentionCandidate } from "@/lib/mentions/editor-model";
import { sameData } from "@/lib/same-data";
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
        // Keep the same list when nobody changed (1.39.0). This provider wraps
        // every page, and React treats a new context value as an update to
        // every part of the page still waiting to be shown: right after a
        // reload it drew the Gantt a second time on the client while the
        // server's copy stayed hidden, waiting to be revealed.
        .then((next) => setUsers((prev) => (sameData(prev, next) ? prev : next)))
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
