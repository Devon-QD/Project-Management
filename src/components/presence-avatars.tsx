import { AvatarStack, type AvatarPerson } from "@/components/avatar-stack";
import { cn } from "@/lib/utils";

type PresenceAvatarsProps = {
  viewers: AvatarPerson[];
  className?: string;
};

/** Who else is viewing this record (SPEC §7.3). */
export function PresenceAvatars({ viewers, className }: PresenceAvatarsProps) {
  if (viewers.length === 0) return null;

  const label =
    viewers.length === 1
      ? `${viewers[0]?.name ?? "Someone"} is viewing`
      : `${viewers.length} people viewing`;

  return (
    <div className={cn("flex items-center gap-2", className)}>
      <AvatarStack people={viewers} max={3} size="sm" />
      <span className="text-muted-foreground text-xs">{label}</span>
    </div>
  );
}
