"use client";

import { Fragment, useMemo, type MouseEvent, type ReactNode } from "react";

import { formatDayMonth } from "@/lib/format";
import type { NoteMember } from "@/modules/notes/action-items";
import type { NoteTaskChip } from "@/modules/notes/actions";
import { parseNote, type Block, type Inline } from "@/modules/notes/markdown";
import styles from "@/modules/notes/notes.module.css";

const STATUS_LABEL: Record<string, string> = {
  todo: "To do",
  in_progress: "In progress",
  blocked: "Blocked",
  done: "Done",
  cancelled: "Cancelled",
  na: "N/A",
};

/**
 * In the pop-out notes window, links to tasks open in the main window (the
 * one that popped the notes out), so the notes stay where they are.
 */
function openInMainWindow(e: MouseEvent<HTMLAnchorElement>, href: string) {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (!document.querySelector("[data-notes-popout-shell]")) return;
  try {
    const main = window.opener as Window | null;
    if (!main || main.closed || main.location.origin !== window.location.origin) return;
    e.preventDefault();
    main.location.assign(href);
    main.focus();
  } catch {
    /* another origin or no access: follow the link here */
  }
}

/** The chip on a note line that became a task. */
export function TaskChip({
  projectId,
  taskId,
  chip,
  fresh,
}: {
  projectId: string;
  taskId: string;
  chip: NoteTaskChip | undefined;
  fresh?: boolean;
}) {
  const task = chip?.task ?? null;
  const gone = chip ? !task || task.deleted : false;
  const status = task?.status ?? "todo";
  const title = task?.title ?? "Task";
  const bits = [
    gone ? "Deleted" : STATUS_LABEL[status] ?? status,
    task?.assignee_name ?? null,
    task?.end_date ? `due ${formatDayMonth(task.end_date, false)}` : null,
  ].filter(Boolean);
  const href = `/projects/${projectId}/tasks?task=${taskId}`;
  return (
    <a
      href={href}
      onClick={(e) => openInMainWindow(e, href)}
      className={styles.taskChip}
      data-status={status}
      data-gone={gone ? "true" : undefined}
      data-fresh={fresh ? "true" : undefined}
      data-testid="note-task-chip"
      title={`${title} · ${bits.join(" · ")}`}
    >
      <span aria-hidden>↗</span>
      <span className={styles.taskChipTitle}>{title}</span>
      <span className="sr-only">({bits.join(", ")})</span>
    </a>
  );
}

function InlineView({
  nodes,
  ctx,
}: {
  nodes: Inline[];
  ctx: PreviewCtx;
}): ReactNode {
  return nodes.map((n, i) => {
    switch (n.t) {
      case "text":
        return <Fragment key={i}>{highlightHandles(n.v, ctx, i)}</Fragment>;
      case "strong":
        return (
          <strong key={i} className="font-semibold">
            <InlineView nodes={n.c} ctx={ctx} />
          </strong>
        );
      case "em":
        return (
          <em key={i}>
            <InlineView nodes={n.c} ctx={ctx} />
          </em>
        );
      case "del":
        return (
          <del key={i}>
            <InlineView nodes={n.c} ctx={ctx} />
          </del>
        );
      case "code":
        return <code key={i}>{n.v}</code>;
      case "link": {
        const external = /^https?:/i.test(n.href);
        return (
          <a
            key={i}
            href={n.href}
            {...(external ? { target: "_blank", rel: "noreferrer noopener" } : {})}
          >
            <InlineView nodes={n.c} ctx={ctx} />
          </a>
        );
      }
      case "task":
        return (
          <TaskChip
            key={i}
            projectId={n.projectId}
            taskId={n.taskId}
            chip={ctx.chips.get(n.taskId)}
            fresh={ctx.fresh.has(n.taskId)}
          />
        );
      case "mention": {
        const m = ctx.members.find((x) => x.id === n.userId);
        return (
          <span key={i} className="mention-chip px-0.5">
            @{m?.name ?? n.name}
          </span>
        );
      }
    }
  });
}

/** Plain `@Sam` that names someone on the team reads as a mention. */
function highlightHandles(text: string, ctx: PreviewCtx, key: number): ReactNode {
  if (!text.includes("@") || !ctx.members.length) return text;
  const parts: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(/(^|[\s(])@([\p{L}\p{N}][\p{L}\p{N}._'’-]*)/gu)) {
    const at = (m.index ?? 0) + m[1]!.length;
    const handle = m[2]!.replace(/[._'’-]+$/, "");
    const h = handle.toLowerCase();
    const hit = ctx.members.some((p) => {
      const first = p.name.split(/\s+/)[0]!.toLowerCase();
      return (
        first === h ||
        p.name.toLowerCase().replace(/\s+/g, "") === h ||
        (p.email ? p.email.split("@")[0]!.toLowerCase() === h : false)
      );
    });
    if (!hit) continue;
    parts.push(text.slice(last, at));
    parts.push(
      <span key={`${key}-${at}`} className="mention-chip px-0.5">
        @{handle}
      </span>
    );
    last = at + 1 + handle.length;
  }
  if (!parts.length) return text;
  parts.push(text.slice(last));
  return parts;
}

type PreviewCtx = {
  members: NoteMember[];
  chips: Map<string, NoteTaskChip>;
  fresh: Set<string>;
};

export function NotePreview({
  body,
  projectId,
  members,
  chips,
  fresh,
  selectable,
  selected,
  onToggle,
}: {
  body: string;
  projectId: string;
  members: NoteMember[];
  chips: Map<string, NoteTaskChip>;
  /** Task ids converted in this session (chips pop in). */
  fresh: Set<string>;
  /** Action items can be ticked for Convert to task. */
  selectable: boolean;
  selected: Set<number>;
  onToggle: (line: number) => void;
}) {
  const blocks = useMemo(() => parseNote(body), [body]);
  const ctx: PreviewCtx = { members, chips, fresh };
  void projectId;
  if (!body.trim()) {
    return (
      <p className="text-muted-foreground text-sm">
        Nothing here yet. Action items start with <code>- [ ]</code>, for example{" "}
        <code>- [ ] Send the pour plan @Sam by Friday</code>.
      </p>
    );
  }
  return (
    <div className={styles.preview} data-testid="note-preview">
      {blocks.map((b) => (
        <BlockView
          key={`${b.t}-${b.line}`}
          block={b}
          ctx={ctx}
          selectable={selectable}
          selected={selected}
          onToggle={onToggle}
        />
      ))}
    </div>
  );
}

function BlockView({
  block: b,
  ctx,
  selectable,
  selected,
  onToggle,
}: {
  block: Block;
  ctx: PreviewCtx;
  selectable: boolean;
  selected: Set<number>;
  onToggle: (line: number) => void;
}) {
  switch (b.t) {
    case "heading": {
      const H = (`h${b.level}` as "h1" | "h2" | "h3");
      return (
        <H>
          <InlineView nodes={b.c} ctx={ctx} />
        </H>
      );
    }
    case "para":
      return (
        <p>
          {b.lines.map((l, i) => (
            <Fragment key={i}>
              {i ? <br /> : null}
              <InlineView nodes={l} ctx={ctx} />
            </Fragment>
          ))}
        </p>
      );
    case "item":
      return (
        <div className={styles.listRow} style={{ paddingLeft: `${b.indent * 1.25}rem` }}>
          <span className={styles.bullet} aria-hidden>
            {b.ordered ?? "•"}
          </span>
          <span className="min-w-0 flex-1">
            <InlineView nodes={b.c} ctx={ctx} />
          </span>
        </div>
      );
    case "action": {
      const converted = b.taskIds.length > 0;
      const linkedDone =
        converted &&
        b.taskIds.every((id) => {
          const t = ctx.chips.get(id)?.task;
          return t?.status === "done";
        });
      const done = b.checked || linkedDone;
      const canTick = selectable && !converted && !b.checked;
      const isSelected = selected.has(b.line);
      const label = plainText(b.c).slice(0, 80) || "this action item";
      return (
        <div
          className={styles.action}
          style={{ paddingLeft: `calc(${b.indent * 1.25}rem + 0.375rem)` }}
          data-selected={isSelected ? "true" : undefined}
          data-done={done ? "true" : undefined}
          data-line={b.line}
          data-testid="note-action-item"
        >
          <input
            type="checkbox"
            className={styles.tick}
            checked={canTick ? isSelected : done}
            disabled={!canTick}
            onChange={() => onToggle(b.line)}
            aria-label={
              canTick
                ? `Select “${label}” to convert to a task`
                : converted
                  ? `“${label}” is already a task`
                  : `“${label}” is done`
            }
          />
          <span className={styles.actionText}>
            <InlineView nodes={b.c} ctx={ctx} />
          </span>
        </div>
      );
    }
    case "quote":
      return (
        <blockquote>
          <InlineView nodes={b.c} ctx={ctx} />
        </blockquote>
      );
    case "hr":
      return <hr />;
    case "code":
      return (
        <pre>
          <code>{b.v}</code>
        </pre>
      );
  }
}

function plainText(nodes: Inline[]): string {
  return nodes
    .map((n) => {
      switch (n.t) {
        case "text":
        case "code":
          return n.v;
        case "mention":
          return `@${n.name}`;
        case "task":
          return "";
        default:
          return plainText(n.c);
      }
    })
    .join("")
    .trim();
}
