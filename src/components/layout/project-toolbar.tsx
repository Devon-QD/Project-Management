"use client";

import { createContext, useContext } from "react";
import { createPortal } from "react-dom";

/**
 * The project header's one toolbar row (1.56.0). The view switcher sits at
 * its left; a page puts its own controls beside it with <ProjectToolbar>.
 * `undefined` = not under a project header (masters, second screen): the
 * controls render in place. `null` = the row is not on the page yet.
 */
export const ProjectToolbarSlot = createContext<HTMLElement | null | undefined>(undefined);

export function ProjectToolbar({ children }: { children: React.ReactNode }) {
  const slot = useContext(ProjectToolbarSlot);
  if (slot === undefined) {
    return <div className="flex flex-wrap items-center gap-2">{children}</div>;
  }
  return slot ? createPortal(children, slot) : null;
}
