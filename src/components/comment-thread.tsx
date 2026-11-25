import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { DateText } from "@/components/date-text";
import { cn } from "@/lib/utils";

export type CommentItem = {
  id: string;
  author: string;
  body: string;
  at: string | Date;
  replies?: CommentItem[];
};

type CommentThreadProps = {
  comments: CommentItem[];
  className?: string;
};

function CommentNode({
  comment,
  depth = 0,
}: {
  comment: CommentItem;
  depth?: number;
}) {
  const initials = comment.author
    .split(" ")
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");

  return (
    <li className={cn(depth > 0 && "border-border ml-8 border-l pl-4")}>
      <div className="flex gap-3">
        <Avatar className="size-8">
          <AvatarFallback className="bg-secondary text-secondary-foreground text-xs">
            {initials}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-sm font-semibold">{comment.author}</span>
            <DateText
              value={comment.at}
              withTime
              className="text-muted-foreground text-xs"
            />
          </div>
          <p className="text-foreground mt-1 text-sm whitespace-pre-wrap">
            {comment.body}
          </p>
        </div>
      </div>
      {comment.replies && comment.replies.length > 0 ? (
        <ul className="mt-3 space-y-3">
          {comment.replies.map((reply) => (
            <CommentNode key={reply.id} comment={reply} depth={depth + 1} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function CommentThread({ comments, className }: CommentThreadProps) {
  if (comments.length === 0) {
    return <p className="text-muted-foreground text-sm">No comments yet.</p>;
  }

  return (
    <ul className={cn("space-y-4", className)}>
      {comments.map((c) => (
        <CommentNode key={c.id} comment={c} />
      ))}
    </ul>
  );
}
