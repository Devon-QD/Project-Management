"use client";

import { useState } from "react";
import { KeyRound, LogOut, Moon, Sun } from "lucide-react";

import { RoleAvatar, RoleDot } from "@/components/role-avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useThemeToggle } from "@/hooks/use-theme-toggle";
import { ChangePasswordDialog } from "@/modules/auth/change-password-dialog";
import { logoutAction } from "@/modules/auth/actions";

export type ProfileMenuUser = {
  fullName: string;
  email: string;
  roleName?: string | null;
};

type ProfileMenuProps = {
  user: ProfileMenuUser;
  controlClass?: string;
};

export function ProfileMenu({ user, controlClass }: ProfileMenuProps) {
  const { mounted, theme, toggle } = useThemeToggle();
  const [menuOpen, setMenuOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const isDark = mounted && theme === "dark";

  return (
    <>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon"
              data-testid="profile-badge"
              className={controlClass}
              aria-label={`Account menu, ${user.fullName}${user.roleName ? `, ${user.roleName}` : ""}`}
            />
          }
        >
          <RoleAvatar
            name={user.fullName}
            role={user.roleName}
            className="rounded-none"
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-60">
          {/* GroupLabel requires Menu.Group — Base UI error #31 without it */}
          <DropdownMenuGroup>
            <DropdownMenuLabel className="font-normal">
              <div className="flex items-center gap-2.5">
                <RoleAvatar name={user.fullName} role={user.roleName} />
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-foreground truncate text-sm font-medium">
                    {user.fullName}
                  </span>
                  <span className="text-muted-foreground truncate text-xs">
                    {user.email}
                  </span>
                  {user.roleName ? (
                    <span className="text-foreground/80 flex items-center gap-1.5 text-xs">
                      <RoleDot role={user.roleName} />
                      {user.roleName}
                    </span>
                  ) : null}
                </div>
              </div>
            </DropdownMenuLabel>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => {
              toggle();
            }}
          >
            {isDark ? (
              <Sun className="size-4" aria-hidden />
            ) : (
              <Moon className="size-4" aria-hidden />
            )}
            Theme
            <span className="text-muted-foreground ml-auto text-xs">
              {isDark ? "Dark" : "Light"}
            </span>
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => {
              setMenuOpen(false);
              setPasswordOpen(true);
            }}
          >
            <KeyRound className="size-4" aria-hidden />
            Change password
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onClick={() => {
              void logoutAction();
            }}
          >
            <LogOut className="size-4" aria-hidden />
            Log out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <ChangePasswordDialog
        open={passwordOpen}
        onOpenChange={setPasswordOpen}
      />
    </>
  );
}
