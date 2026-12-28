"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  KeyRound,
  LogOut,
  Monitor,
  Moon,
  ScrollText,
  Sparkles,
  Sun,
} from "lucide-react";

import { RoleAvatar, RoleDot } from "@/components/role-avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useMotionPreference } from "@/hooks/use-motion-preference";
import { useThemeToggle, type ThemePreference } from "@/hooks/use-theme-toggle";
import { useUnseenRelease } from "@/hooks/use-unseen-release";
import type { MotionPreference } from "@/lib/layout/motion-pref";
import { cn } from "@/lib/utils";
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
  /** Name beside the avatar (the expanded sidebar). */
  showName?: boolean;
};

export function ProfileMenu({ user, controlClass, showName = false }: ProfileMenuProps) {
  const themeChoice = useThemeToggle();
  const [menuOpen, setMenuOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const { mounted } = themeChoice;
  const isDark = mounted && themeChoice.theme === "dark";
  const themeLabel = !mounted
    ? ""
    : themeChoice.preference === "system"
      ? `System (${themeChoice.systemTheme === "dark" ? "dark" : "light"})`
      : themeChoice.preference === "dark"
        ? "Dark"
        : "Light";
  const router = useRouter();
  const unseenRelease = useUnseenRelease();
  const motion = useMotionPreference();
  const motionLabel =
    motion.preference === "on"
      ? "On"
      : motion.preference === "off"
        ? "Off"
        : motion.deviceReduces
          ? "Device (off)"
          : "Device (on)";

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
              className={cn(
                controlClass,
                "relative",
                showName && "h-10 w-full min-w-0 justify-start gap-2.5 px-1.5"
              )}
              aria-label={`Account menu, ${user.fullName}${user.roleName ? `, ${user.roleName}` : ""}${unseenRelease ? ", new version available" : ""}`}
            />
          }
        >
          <RoleAvatar
            name={user.fullName}
            role={user.roleName}
            className="rounded-md"
          />
          {showName ? (
            <span className="min-w-0 truncate text-sm font-medium">{user.fullName}</span>
          ) : null}
          {unseenRelease ? (
            <span
              className={cn(
                "bg-primary ring-background pointer-events-none absolute size-2.5 rounded-full ring-2",
                showName ? "top-0.5 left-7" : "-top-0.5 -right-0.5"
              )}
              data-testid="whats-new-dot"
              aria-hidden
            />
          ) : null}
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
          <DropdownMenuSub>
            <DropdownMenuSubTrigger data-testid="theme-menu">
              {isDark ? (
                <Moon className="size-4" aria-hidden />
              ) : (
                <Sun className="size-4" aria-hidden />
              )}
              Theme
              <span className="text-muted-foreground ml-auto text-xs">
                {themeLabel}
              </span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="min-w-48">
              <DropdownMenuRadioGroup
                value={themeChoice.preference}
                onValueChange={(value) =>
                  themeChoice.setTheme(value as ThemePreference)
                }
              >
                <DropdownMenuRadioItem value="light" closeOnClick={false}>
                  <Sun className="size-4" aria-hidden />
                  Light
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="dark" closeOnClick={false}>
                  <Moon className="size-4" aria-hidden />
                  Dark
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="system" closeOnClick={false}>
                  <Monitor className="size-4" aria-hidden />
                  System
                  <span className="text-muted-foreground ml-auto text-xs">
                    {mounted
                      ? themeChoice.systemTheme === "dark"
                        ? "Dark"
                        : "Light"
                      : ""}
                  </span>
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger data-testid="motion-menu">
              <Sparkles className="size-4" aria-hidden />
              Animations
              <span className="text-muted-foreground ml-auto text-xs">
                {motionLabel}
              </span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="min-w-48">
              <DropdownMenuRadioGroup
                value={motion.preference}
                onValueChange={(value) =>
                  motion.setPreference(value as MotionPreference)
                }
              >
                <DropdownMenuRadioItem value="system" closeOnClick={false}>
                  Match device
                  <span className="text-muted-foreground ml-auto text-xs">
                    {motion.deviceReduces ? "Off" : "On"}
                  </span>
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="on" closeOnClick={false}>
                  On
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="off" closeOnClick={false}>
                  Off
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuItem
            onClick={() => {
              setMenuOpen(false);
              setPasswordOpen(true);
            }}
          >
            <KeyRound className="size-4" aria-hidden />
            Change password
          </DropdownMenuItem>
          <DropdownMenuItem
            data-testid="whats-new-menu"
            onClick={() => {
              setMenuOpen(false);
              router.push("/changelog");
            }}
          >
            <ScrollText className="size-4" aria-hidden />
            What&apos;s new
            {unseenRelease ? (
              <span className="text-primary ml-auto flex items-center gap-1.5 text-xs font-medium">
                <span className="bg-primary size-2 rounded-full" aria-hidden />
                New
              </span>
            ) : null}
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
