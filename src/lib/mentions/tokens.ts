/**
 * Mention tokens are stored inline in free text as `@[Display Name](userId)`.
 * The id is the stable reference; the name is only a fallback for users the
 * viewer can no longer resolve (renders always prefer the live name).
 */

export const MENTION_TOKEN_RE =
  /@\[([^\]\n]{1,120})\]\(([A-Za-z0-9_-]{1,64})\)/g;

export type MentionSegment =
  | { type: "text"; text: string }
  | { type: "mention"; userId: string; name: string; raw: string };

export function sanitizeMentionName(name: string) {
  return (
    name
      .replace(/[[\]()\n]/g, " ")
      .replace(/\s+/g, " ")
      .trim() || "user"
  );
}

export function formatMentionToken(name: string, userId: string) {
  return `@[${sanitizeMentionName(name)}](${userId})`;
}

export function splitMentionSegments(text: string): MentionSegment[] {
  const out: MentionSegment[] = [];
  let last = 0;
  for (const m of text.matchAll(MENTION_TOKEN_RE)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ type: "text", text: text.slice(last, at) });
    out.push({ type: "mention", name: m[1]!, userId: m[2]!, raw: m[0] });
    last = at + m[0].length;
  }
  if (last < text.length) out.push({ type: "text", text: text.slice(last) });
  return out;
}

/** Unique mentioned user ids, in first-appearance order. */
export function parseMentionIds(text: string | null | undefined): string[] {
  if (!text) return [];
  const ids: string[] = [];
  for (const m of text.matchAll(MENTION_TOKEN_RE)) {
    if (!ids.includes(m[2]!)) ids.push(m[2]!);
  }
  return ids;
}

/** Plain text for emails, search, exports: `@[Name](id)` → `@Current Name`. */
export function mentionsToPlain(
  text: string | null | undefined,
  nameOf?: (userId: string) => string | null | undefined
) {
  if (!text) return "";
  return text.replace(
    MENTION_TOKEN_RE,
    (_raw, name: string, id: string) => `@${nameOf?.(id) || name}`
  );
}

/**
 * Truncate to roughly `max` visible characters without splitting a token, so
 * the stored snippet can still be rendered with live names.
 */
export function mentionSnippet(text: string, max = 140, aroundUserId?: string) {
  const segments = splitMentionSegments(text.replace(/\s+/g, " ").trim());
  let start = 0;
  if (aroundUserId) {
    let visible = 0;
    for (let i = 0; i < segments.length; i++) {
      const s = segments[i]!;
      if (s.type === "mention" && s.userId === aroundUserId) {
        if (visible > max / 2) start = i;
        break;
      }
      visible += s.type === "text" ? s.text.length : s.name.length + 1;
    }
  }
  let out = start > 0 ? "…" : "";
  let visible = 0;
  for (let i = start; i < segments.length; i++) {
    const s = segments[i]!;
    const len = s.type === "text" ? s.text.length : s.name.length + 1;
    if (visible + len > max) {
      if (s.type === "text") out += s.text.slice(0, Math.max(0, max - visible));
      return `${out.trimEnd()}…`;
    }
    out += s.type === "text" ? s.text : s.raw;
    visible += len;
  }
  return out;
}
