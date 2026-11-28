"use client";

import { useLayoutEffect } from "react";

import {
  hydrateLivePermissionMatrix,
  type LiveMatrixEntry,
} from "@/lib/permissions/matrix";

export function LivePermissionsHydrator({
  entries,
}: {
  entries: LiveMatrixEntry[];
}) {
  useLayoutEffect(() => {
    hydrateLivePermissionMatrix(entries);
  }, [entries]);
  hydrateLivePermissionMatrix(entries);
  return null;
}
