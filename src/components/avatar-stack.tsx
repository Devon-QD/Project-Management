import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { roleColor } from "@/lib/roles/colors";
import { cn } from "@/lib/utils";

export type AvatarPerson = {
  id: string;
  name: string;
  imageUrl?: string | null;
  role?: string | null;
};

type AvatarStackProps = {
  people: AvatarPerson[];
  max?: number;
  size?: "sm" | "md";
  className?: string;
};

function initials(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

export function AvatarStack({
  people,
  max = 4,
  size = "md",
  className,
}: AvatarStackProps) {
  const visible = people.slice(0, max);
  const overflow = people.length - visible.length;
  const dim = size === "sm" ? "size-7 text-[10px]" : "size-8 text-xs";

  return (
    <div className={cn("flex items-center -space-x-2", className)} role="list">
      {visible.map((person) => (
        <Avatar
          key={person.id}
          className={cn(dim, "ring-card ring-2")}
          title={person.name}
        >
          {person.imageUrl ? (
            <AvatarImage src={person.imageUrl} alt="" />
          ) : null}
          <AvatarFallback
            className={
              person.role ? undefined : "bg-secondary text-secondary-foreground"
            }
            style={
              person.role
                ? {
                    backgroundColor: roleColor(person.role).bg,
                    color: roleColor(person.role).fg,
                  }
                : undefined
            }
          >
            {initials(person.name)}
          </AvatarFallback>
        </Avatar>
      ))}
      {overflow > 0 && (
        <span
          className={cn(
            dim,
            "bg-muted text-muted-foreground ring-card inline-flex items-center justify-center rounded-full font-medium ring-2"
          )}
          aria-label={`${overflow} more`}
        >
          +{overflow}
        </span>
      )}
    </div>
  );
}
