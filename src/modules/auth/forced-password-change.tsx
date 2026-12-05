"use client";

import { useCallback } from "react";

import { ChangePasswordDialogForm } from "@/modules/auth/change-password-dialog";

/** Full navigation after success so middleware sees the re-signed cookie. */
export function ForcedPasswordChange() {
  const done = useCallback(() => {
    window.location.assign("/");
  }, []);
  return <ChangePasswordDialogForm onSuccess={done} inPage />;
}
