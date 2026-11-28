"use client";

import { createContext, useContext } from "react";

type Chrome = { section: string };

const ProjectWorkspaceChromeContext = createContext<Chrome | null>(null);

export function ProjectWorkspaceChromeProvider({
  section,
  children,
}: {
  section: string;
  children: React.ReactNode;
}) {
  return (
    <ProjectWorkspaceChromeContext.Provider value={{ section }}>
      {children}
    </ProjectWorkspaceChromeContext.Provider>
  );
}

export function useProjectWorkspaceChrome() {
  return useContext(ProjectWorkspaceChromeContext);
}
