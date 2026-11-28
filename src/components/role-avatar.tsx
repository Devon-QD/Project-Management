import { cn } from "@/lib/utils";
import { roleColor, userInitials } from "@/lib/roles/colors";

type RoleAvatarProps = {
  name: string | null | undefined;
  role: string | null | undefined;
  size?: "xs" | "sm" | "md";
  className?: string;
};

const SIZES = {
  xs: "size-6 rounded-md text-[10px]",
  sm: "size-7 rounded-md text-[11px]",
  md: "size-8 rounded-lg text-xs",
} as const;

export function RoleAvatar({
  name,
  role,
  size = "md",
  className,
}: RoleAvatarProps) {
  const color = roleColor(role);
  return (
    <span
      data-slot="role-avatar"
      data-role={role ?? undefined}
      aria-hidden
      className={cn(
        "inline-flex shrink-0 items-center justify-center font-semibold tracking-wide select-none ring-1 ring-black/10 ring-inset dark:ring-white/15",
        SIZES[size],
        className
      )}
      style={{ backgroundColor: color.bg, color: color.fg }}
    >
      {userInitials(name)}
    </span>
  );
}

export function RoleDot({
  role,
  className,
}: {
  role: string | null | undefined;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn("inline-block size-2 shrink-0 rounded-[3px]", className)}
      style={{ backgroundColor: roleColor(role).bg }}
    />
  );
}
