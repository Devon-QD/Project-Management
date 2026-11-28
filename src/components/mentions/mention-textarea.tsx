"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useMentionDirectory } from "@/components/mentions/mention-directory";
import { RoleAvatar } from "@/components/role-avatar";
import {
  activeQuery,
  applyEdit,
  filterCandidates,
  fromTokens,
  insertMention,
  removeRange,
  toTokens,
  type EditorState,
  type MentionCandidate,
} from "@/lib/mentions/editor-model";
import { roleHasPermission } from "@/lib/permissions/matrix";
import { cn } from "@/lib/utils";
import { mentionScopeAction } from "@/modules/mentions/actions";

type Props = {
  /** Form field name; the hidden input carries the token text (`@[Name](id)`). */
  name?: string;
  value?: string;
  defaultValue?: string;
  onValueChange?: (tokens: string) => void;
  /** Limit @ suggestions to this project's team plus org Admins. */
  projectId?: string | null;
  /** Only suggest people whose role has this permission (they can open the item). */
  permission?: string;
  id?: string;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  rows?: number;
  maxLength?: number;
  className?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  onBlur?: () => void;
};

/** Shared box metrics so the chip backdrop lines up with the textarea text. */
const BOX =
  "w-full border px-2.5 py-2 text-sm leading-5 whitespace-pre-wrap break-words [overflow-wrap:anywhere] font-sans";

const scopeCache = new Map<string, Promise<string[]>>();

function loadScope(projectId: string) {
  let p = scopeCache.get(projectId);
  if (!p) {
    p = mentionScopeAction(projectId).catch(() => []);
    scopeCache.set(projectId, p);
  }
  return p;
}

export function MentionTextarea({
  name,
  value,
  defaultValue,
  onValueChange,
  projectId,
  permission,
  id,
  placeholder,
  required,
  disabled,
  rows = 3,
  maxLength,
  className,
  onBlur,
  ...aria
}: Props) {
  const { users, byId, viewerId } = useMentionDirectory();
  const liveName = useCallback(
    (uid: string) => byId.get(uid)?.name ?? null,
    [byId]
  );
  const [state, setState] = useState<EditorState>(() =>
    fromTokens(value ?? defaultValue ?? "", liveName)
  );
  const tokens = useMemo(() => toTokens(state), [state]);
  const lastTokens = useRef(tokens);
  const stateRef = useRef(state);
  stateRef.current = state;
  const taRef = useRef<HTMLTextAreaElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const pendingCaret = useRef<number | null>(null);
  const [query, setQuery] = useState<{ from: number; query: string } | null>(
    null
  );
  const queryRef = useRef(query);
  // Esc hides the list for this exact query; typing more reopens it.
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  const [members, setMembers] = useState<Set<string>>(new Set());
  const [pos, setPos] = useState<{ top: number; left: number; up: boolean }>({
    top: 0,
    left: 0,
    up: false,
  });
  const baseId = useId();
  const listId = `${baseId}-listbox`;

  useEffect(() => {
    if (value === undefined || value === lastTokens.current) return;
    lastTokens.current = value;
    setState(fromTokens(value, liveName));
    setQuery(null);
  }, [value, liveName]);

  useEffect(() => {
    if (!projectId || !focused) return;
    let alive = true;
    void loadScope(projectId).then((ids) => {
      if (alive) setMembers(new Set(ids));
    });
    return () => {
      alive = false;
    };
  }, [projectId, focused]);

  const commit = useCallback(
    (next: EditorState, caret?: number) => {
      stateRef.current = next;
      setState(next);
      const t = toTokens(next);
      lastTokens.current = t;
      onValueChange?.(t);
      if (caret != null) pendingCaret.current = caret;
    },
    [onValueChange]
  );

  useEffect(() => {
    const form = taRef.current?.form;
    if (!form) return;
    const onReset = () => commit(fromTokens(defaultValue ?? "", liveName));
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, [commit, defaultValue, liveName]);

  useLayoutEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${ta.scrollHeight}px`;
    if (pendingCaret.current != null) {
      ta.setSelectionRange(pendingCaret.current, pendingCaret.current);
      pendingCaret.current = null;
    }
  }, [state]);

  const candidates: MentionCandidate[] = useMemo(
    () =>
      users
        .filter(
          (u) =>
            u.active &&
            u.id !== viewerId &&
            (!permission || roleHasPermission(u.role ?? "", permission)) &&
            (!projectId || members.has(u.id))
        )
        .map((u) => ({ ...u, member: members.has(u.id) })),
    [users, viewerId, members, permission, projectId]
  );
  const options = useMemo(
    () => (query ? filterCandidates(candidates, query.query) : []),
    [candidates, query]
  );
  const open =
    focused &&
    !disabled &&
    query !== null &&
    `${query.from}:${query.query}` !== dismissed;

  useLayoutEffect(() => {
    if (!open) return;
    const a = anchorRef.current;
    const ta = taRef.current;
    if (!a || !ta) return;
    const top = a.offsetTop - ta.scrollTop;
    const width = ta.clientWidth;
    const left = Math.max(0, Math.min(a.offsetLeft, width - 288));
    const rect = ta.getBoundingClientRect();
    const up =
      rect.top + top + 20 + 280 > window.innerHeight && rect.top + top > 300;
    setPos({ top, left, up });
  }, [open, query, state]);

  function syncQuery() {
    const ta = taRef.current;
    if (!ta || ta.selectionStart !== ta.selectionEnd) {
      setQuery(null);
      return;
    }
    const q = activeQuery(
      { display: ta.value, ranges: stateRef.current.ranges },
      ta.selectionStart
    );
    if (q?.query !== queryRef.current?.query) setActive(0);
    queryRef.current = q;
    setQuery(q);
    if (!q || `${q.from}:${q.query}` !== dismissed) setDismissed(null);
  }

  function choose(user: MentionCandidate) {
    if (!query || !taRef.current) return;
    const res = insertMention(
      state,
      query.from,
      taRef.current.selectionStart,
      user
    );
    commit(res.state, res.caret);
    queryRef.current = null;
    setQuery(null);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (open && options.length > 0) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const d = e.key === "ArrowDown" ? 1 : -1;
        setActive((i) => (i + d + options.length) % options.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        choose(options[active] ?? options[0]!);
        return;
      }
    }
    if (open && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setDismissed(`${query!.from}:${query!.query}`);
      return;
    }
    const ta = e.currentTarget;
    if (
      (e.key === "Backspace" || e.key === "Delete") &&
      ta.selectionStart === ta.selectionEnd
    ) {
      const caret = ta.selectionStart;
      const hit = state.ranges.find((r) =>
        e.key === "Backspace" ? r.end === caret : r.start === caret
      );
      if (hit) {
        e.preventDefault();
        const res = removeRange(state, hit);
        commit(res.state, res.caret);
        return;
      }
    }
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      ta.form?.requestSubmit();
    }
  }

  const backdrop = useMemo(() => {
    const parts: React.ReactNode[] = [];
    const anchorAt = open ? query!.from : -1;
    let last = 0;
    const pushText = (from: number, to: number) => {
      if (anchorAt >= from && anchorAt < to) {
        parts.push(state.display.slice(from, anchorAt));
        parts.push(<span key="anchor" ref={anchorRef} />);
        parts.push(state.display.slice(anchorAt, to));
      } else if (to > from) {
        parts.push(state.display.slice(from, to));
      }
    };
    for (const r of state.ranges) {
      pushText(last, r.start);
      parts.push(
        <span
          key={`${r.start}-${r.userId}`}
          className="mention-chip"
          data-self={r.userId === viewerId ? "" : undefined}
        >
          {state.display.slice(r.start, r.end)}
        </span>
      );
      last = r.end;
    }
    pushText(last, state.display.length);
    if (anchorAt === state.display.length) {
      parts.push(<span key="anchor" ref={anchorRef} />);
    }
    parts.push("\u200b");
    return parts;
  }, [state, open, query, viewerId]);

  const activeOption = open ? options[active] : undefined;

  return (
    <div
      className={cn(
        "dark:bg-input/30 relative",
        disabled && "opacity-50",
        className
      )}
      data-slot="mention-textarea"
    >
      <div
        ref={backdropRef}
        aria-hidden
        className={cn(
          BOX,
          "text-foreground pointer-events-none absolute inset-0 overflow-hidden border-transparent"
        )}
      >
        {backdrop}
      </div>
      <textarea
        ref={taRef}
        id={id}
        rows={rows}
        value={state.display}
        placeholder={placeholder}
        required={required}
        disabled={disabled}
        maxLength={maxLength}
        spellCheck
        role="combobox"
        aria-autocomplete="list"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={
          activeOption ? `${listId}-${activeOption.id}` : undefined
        }
        aria-label={aria["aria-label"]}
        aria-describedby={aria["aria-describedby"]}
        className={cn(
          BOX,
          "border-input focus-visible:border-ring focus-visible:ring-ring/50 caret-foreground placeholder:text-muted-foreground selection:bg-primary/25 relative block resize-none overflow-hidden rounded-none bg-transparent text-transparent outline-none focus-visible:ring-3 disabled:cursor-not-allowed"
        )}
        style={{ minHeight: `${rows * 20 + 18}px` }}
        onChange={(e) => {
          commit(applyEdit(state, e.target.value));
          requestAnimationFrame(syncQuery);
        }}
        onSelect={syncQuery}
        onClick={syncQuery}
        onKeyDown={onKeyDown}
        onKeyUp={(e) => {
          if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) {
            syncQuery();
          }
        }}
        onScroll={(e) => {
          if (backdropRef.current) {
            backdropRef.current.scrollTop = e.currentTarget.scrollTop;
          }
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          onBlur?.();
        }}
      />
      {name ? <input type="hidden" name={name} value={tokens} /> : null}

      <ul
        id={listId}
        role="listbox"
        aria-label="Mention a person"
        hidden={!open}
        className={cn(
          "bg-popover text-popover-foreground border-border panel-float absolute z-50 max-h-64 w-72 overflow-y-auto border py-1 text-sm",
          pos.up && "-translate-y-full"
        )}
        style={{
          top: pos.up ? pos.top - 4 : pos.top + 24,
          left: pos.left,
        }}
        onMouseDown={(e) => e.preventDefault()}
      >
        {open && options.length === 0 ? (
          <li className="text-muted-foreground px-3 py-2" role="presentation">
            No active people match “{query?.query}”
          </li>
        ) : null}
        {open
          ? options.map((u, i) => (
              <li
                key={u.id}
                id={`${listId}-${u.id}`}
                role="option"
                aria-selected={i === active}
                className={cn(
                  "flex cursor-pointer items-center gap-2.5 px-2.5 py-1.5",
                  i === active
                    ? "bg-primary/10 text-foreground"
                    : "hover:bg-muted/70"
                )}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(u)}
              >
                <RoleAvatar name={u.name} role={u.role} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{u.name}</span>
                  <span className="text-muted-foreground block truncate text-xs">
                    {u.email}
                    {u.role ? ` · ${u.role}` : ""}
                  </span>
                </span>
                {u.member ? (
                  <span className="text-primary shrink-0 text-[10px] font-semibold tracking-wide uppercase">
                    Team
                  </span>
                ) : null}
              </li>
            ))
          : null}
      </ul>
      <span className="sr-only" aria-live="polite">
        {open
          ? options.length
            ? `${options.length} ${options.length === 1 ? "person" : "people"} found. Use up and down arrows, Enter to mention.`
            : "No matching people."
          : ""}
      </span>
    </div>
  );
}
