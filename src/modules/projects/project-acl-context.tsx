"use client";

import { createContext, useContext, type ReactNode } from "react";

import type { ProjectTeamRole } from "@/modules/projects/team-roles";

export type ProjectAclValue = {
  canWrite: boolean;
  teamRole: ProjectTeamRole | null;
};

const ProjectAclContext = createContext<ProjectAclValue | null>(null);

export function ProjectAclProvider({
  canWrite,
  teamRole,
  children,
}: ProjectAclValue & { children: ReactNode }) {
  return (
    <ProjectAclContext.Provider value={{ canWrite, teamRole }}>
      {children}
    </ProjectAclContext.Provider>
  );
}

/** Inside a project workspace: team ACL. Outside: treat as writable (org keys still apply). */
export function useProjectAcl(): ProjectAclValue {
  return useContext(ProjectAclContext) ?? { canWrite: true, teamRole: null };
}
