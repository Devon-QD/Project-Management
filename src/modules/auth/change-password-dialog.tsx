"use client";

import { useActionState, useEffect, useId, useRef } from "react";
import { KeyRound } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DEFAULT_AUTH_POLICY } from "@/lib/auth/constants";
import { formFieldClass } from "@/lib/control-styles";
import {
  changePasswordAction,
  type ChangePasswordFormState,
} from "@/modules/auth/actions";

const initialState: ChangePasswordFormState = {
  status: "idle",
  message: "",
};

const minLen = DEFAULT_AUTH_POLICY.password_min_length;

export function ChangePasswordDialogForm({
  onSuccess,
  inPage = false,
}: {
  onSuccess: () => void;
  /** Standalone page (forced change): no dialog footer / cancel button. */
  inPage?: boolean;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const formId = useId();
  const [state, action, pending] = useActionState(
    changePasswordAction,
    initialState
  );

  useEffect(() => {
    if (state.status === "success") {
      toast.success(state.message || "Your password has been updated.");
      formRef.current?.reset();
      onSuccess();
    }
  }, [state, onSuccess]);

  return (
    <form
      ref={formRef}
      id={formId}
      action={action}
      className="flex flex-col gap-4"
    >
      {state.status === "error" && state.message ? (
        <div
          className="border-destructive/40 bg-destructive/5 text-destructive rounded-md border px-3 py-2.5 text-sm"
          role="alert"
        >
          {state.message}
        </div>
      ) : null}

      <div className={formFieldClass}>
        <Label htmlFor={`${formId}-current`}>Current password</Label>
        <Input
          id={`${formId}-current`}
          name="currentPassword"
          type="password"
          autoComplete="current-password"
          required
        />
        {state.fieldErrors?.currentPassword ? (
          <p className="text-destructive text-xs">
            {state.fieldErrors.currentPassword}
          </p>
        ) : null}
      </div>

      <div className={formFieldClass}>
        <Label htmlFor={`${formId}-new`}>New password</Label>
        <Input
          id={`${formId}-new`}
          name="newPassword"
          type="password"
          autoComplete="new-password"
          required
          minLength={minLen}
        />
        {state.fieldErrors?.newPassword ? (
          <p className="text-destructive text-xs">
            {state.fieldErrors.newPassword}
          </p>
        ) : (
          <p className="text-muted-foreground text-xs">
            At least {minLen} characters.
          </p>
        )}
      </div>

      <div className={formFieldClass}>
        <Label htmlFor={`${formId}-confirm`}>Confirm new password</Label>
        <Input
          id={`${formId}-confirm`}
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          required
          minLength={minLen}
        />
        {state.fieldErrors?.confirmPassword ? (
          <p className="text-destructive text-xs">
            {state.fieldErrors.confirmPassword}
          </p>
        ) : null}
      </div>

      {inPage ? (
        <div className="flex justify-end">
          <Button type="submit" form={formId} disabled={pending}>
            <KeyRound />
            {pending ? "Saving…" : "Save new password"}
          </Button>
        </div>
      ) : (
        <DialogFooter className="-mx-4 -mb-4 mt-1">
          <DialogClose render={<Button type="button" variant="outline" />}>
            Cancel
          </DialogClose>
          <Button type="submit" form={formId} disabled={pending}>
            <KeyRound />
            {pending ? "Saving…" : "Save new password"}
          </Button>
        </DialogFooter>
      )}
    </form>
  );
}

export function ChangePasswordDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-4 rounded-none p-4 sm:max-w-md" showCloseButton>
        <DialogHeader>
          <DialogTitle>Change password</DialogTitle>
          <DialogDescription>
            Update the password used to sign in to EdgeProjects.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <ChangePasswordDialogForm onSuccess={() => onOpenChange(false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
