import {
  formatMentionToken,
  splitMentionSegments,
} from "@/lib/mentions/tokens";

/** A mention chip inside the editor's visible text: `[start, end)` covers `@Name`. */
export type MentionRange = {
  start: number;
  end: number;
  userId: string;
  name: string;
};

export type EditorState = { display: string; ranges: MentionRange[] };

export function fromTokens(
  value: string,
  nameOf?: (userId: string) => string | null | undefined
): EditorState {
  let display = "";
  const ranges: MentionRange[] = [];
  for (const seg of splitMentionSegments(value)) {
    if (seg.type === "text") {
      display += seg.text;
      continue;
    }
    const name = nameOf?.(seg.userId) || seg.name;
    const label = `@${name}`;
    ranges.push({
      start: display.length,
      end: display.length + label.length,
      userId: seg.userId,
      name,
    });
    display += label;
  }
  return { display, ranges };
}

export function toTokens({ display, ranges }: EditorState) {
  let out = "";
  let last = 0;
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    out += display.slice(last, r.start) + formatMentionToken(r.name, r.userId);
    last = r.end;
  }
  return out + display.slice(last);
}

/**
 * Re-map chips after a free edit (typing, paste, cut). The changed span is the
 * text between the common prefix and suffix; chips it touches turn back into
 * plain text, chips after it shift.
 */
export function applyEdit(prev: EditorState, next: string): EditorState {
  const a = prev.display;
  if (a === next) return prev;
  let pre = 0;
  const maxPre = Math.min(a.length, next.length);
  while (pre < maxPre && a[pre] === next[pre]) pre++;
  let suf = 0;
  const maxSuf = Math.min(a.length, next.length) - pre;
  while (
    suf < maxSuf &&
    a[a.length - 1 - suf] === next[next.length - 1 - suf]
  ) {
    suf++;
  }
  const oldEnd = a.length - suf;
  const delta = next.length - a.length;
  const ranges: MentionRange[] = [];
  for (const r of prev.ranges) {
    if (r.end <= pre) ranges.push(r);
    else if (r.start >= oldEnd) {
      ranges.push({ ...r, start: r.start + delta, end: r.end + delta });
    }
  }
  return { display: next, ranges };
}

/** Insert a chip for `userId` replacing `[from, to)` (the `@query`). */
export function insertMention(
  state: EditorState,
  from: number,
  to: number,
  user: { id: string; name: string }
): { state: EditorState; caret: number } {
  const label = `@${user.name}`;
  const after = state.display.slice(to);
  const spacer = after.startsWith(" ") ? "" : " ";
  const display = state.display.slice(0, from) + label + spacer + after;
  const delta = label.length + spacer.length - (to - from);
  const ranges = state.ranges
    .filter((r) => r.end <= from || r.start >= to)
    .map((r) =>
      r.start >= to ? { ...r, start: r.start + delta, end: r.end + delta } : r
    );
  ranges.push({
    start: from,
    end: from + label.length,
    userId: user.id,
    name: user.name,
  });
  ranges.sort((x, y) => x.start - y.start);
  return {
    state: { display, ranges },
    caret: from + label.length + 1,
  };
}

/** Remove a whole chip (Backspace at its end / Delete at its start). */
export function removeRange(
  state: EditorState,
  range: MentionRange
): { state: EditorState; caret: number } {
  const len = range.end - range.start;
  const display =
    state.display.slice(0, range.start) + state.display.slice(range.end);
  const ranges = state.ranges
    .filter((r) => r !== range)
    .map((r) =>
      r.start >= range.end
        ? { ...r, start: r.start - len, end: r.end - len }
        : r
    );
  return { state: { display, ranges }, caret: range.start };
}

/**
 * The active `@query` before the caret, or null. The `@` must start a word
 * and the caret must not sit inside an existing chip.
 */
export function activeQuery(
  state: EditorState,
  caret: number
): { from: number; query: string } | null {
  if (state.ranges.some((r) => caret > r.start && caret <= r.end)) return null;
  const before = state.display.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0) return null;
  if (state.ranges.some((r) => at >= r.start && at < r.end)) return null;
  const prevChar = at > 0 ? before[at - 1]! : "";
  if (prevChar && !/[\s([{"'“‘,;:]/.test(prevChar)) return null;
  const query = before.slice(at + 1);
  if (query.length > 40 || /\n/.test(query)) return null;
  if (/\s{2}/.test(query) || (query.match(/\s/g)?.length ?? 0) > 2) return null;
  return { from: at, query };
}

export type MentionCandidate = {
  id: string;
  name: string;
  email: string;
  role: string | null;
  member?: boolean;
};

export function filterCandidates(
  all: MentionCandidate[],
  query: string,
  limit = 8
): MentionCandidate[] {
  const q = query.trim().toLowerCase();
  const scored = all
    .map((c) => {
      const name = c.name.toLowerCase();
      const email = c.email.toLowerCase();
      let score = -1;
      if (!q) score = 1;
      else if (name.startsWith(q)) score = 4;
      else if (name.split(/\s+/).some((w) => w.startsWith(q))) score = 3;
      else if (email.startsWith(q)) score = 2;
      else if (name.includes(q) || email.includes(q)) score = 1;
      return { c, score: score < 0 ? -1 : score + (c.member ? 10 : 0) };
    })
    .filter((x) => x.score >= 0);
  scored.sort((a, b) => b.score - a.score || a.c.name.localeCompare(b.c.name));
  return scored.slice(0, limit).map((x) => x.c);
}
