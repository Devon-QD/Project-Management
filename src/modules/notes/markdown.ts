/**
 * Just enough Markdown for meeting notes (1.14.0), parsed to plain data the
 * pane renders as React elements: no HTML strings, so nothing in a note can
 * inject markup. Headings, paragraphs, bullet / numbered lists, task lines
 * (`- [ ]`), quotes, rules, fenced code, **bold**, *italic*, `code`,
 * ~~strike~~, links, bare URLs, @mentions and links to tasks.
 */
import { lineTaskIds, splitNoteLines } from "@/modules/notes/action-items";

export type Inline =
  | { t: "text"; v: string }
  | { t: "strong"; c: Inline[] }
  | { t: "em"; c: Inline[] }
  | { t: "del"; c: Inline[] }
  | { t: "code"; v: string }
  | { t: "link"; href: string; c: Inline[] }
  | { t: "task"; projectId: string; taskId: string }
  | { t: "mention"; name: string; userId: string | null };

export type Block =
  | { t: "heading"; line: number; level: 1 | 2 | 3; c: Inline[] }
  | { t: "para"; line: number; lines: Inline[][] }
  | { t: "item"; line: number; indent: number; ordered: string | null; c: Inline[] }
  | {
      t: "action";
      line: number;
      indent: number;
      checked: boolean;
      c: Inline[];
      raw: string;
      taskIds: string[];
    }
  | { t: "quote"; line: number; c: Inline[] }
  | { t: "hr"; line: number }
  | { t: "code"; line: number; v: string };

/** http(s), mailto and same-site paths only; anything else stays text. */
export function safeHref(url: string): string | null {
  const u = url.trim();
  if (/^https?:\/\/[^\s]+$/i.test(u)) return u;
  if (/^mailto:[^\s]+$/i.test(u)) return u;
  if (/^\/(?!\/)[^\s]*$/.test(u) && !u.includes("\\")) return u;
  return null;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

const INLINE_RE = new RegExp(
  [
    "(?<code>`[^`\\n]+`)",
    `(?<task>\\[[^\\]\\n]{0,80}\\]\\(/projects/(?<tp>${UUID})/tasks\\?task=(?<tt>${UUID})\\))`,
    "(?<mention>@\\[(?<mn>[^\\]\\n]{1,120})\\]\\((?<mi>[^)\\s]{1,80})\\))",
    "(?<link>\\[(?<lt>[^\\]\\n]+)\\]\\((?<lu>[^)\\s]+)\\))",
    "(?<strong>(?<sd>\\*\\*|__)(?<st>(?:(?!\\k<sd>).)+?)\\k<sd>)",
    "(?<del>~~(?<dt>[^~\\n]+)~~)",
    "(?<em>(?<![\\w*])\\*(?<et>[^*\\s][^*\\n]*?)\\*(?![\\w*])|(?<![\\w_])_(?<eu>[^_\\s][^_\\n]*?)_(?![\\w_]))",
    "(?<url>https?:\\/\\/[^\\s<>()]+[^\\s<>().,;:!?'\"])",
  ].join("|"),
  "gi"
);

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  const push = (v: string) => {
    if (!v) return;
    const prev = out[out.length - 1];
    if (prev?.t === "text") prev.v += v;
    else out.push({ t: "text", v });
  };
  for (const m of text.matchAll(INLINE_RE)) {
    const at = m.index ?? 0;
    push(text.slice(last, at));
    const g = m.groups!;
    if (g.code) out.push({ t: "code", v: g.code.slice(1, -1) });
    else if (g.task) out.push({ t: "task", projectId: g.tp!.toLowerCase(), taskId: g.tt!.toLowerCase() });
    else if (g.mention) out.push({ t: "mention", name: g.mn!, userId: g.mi! });
    else if (g.link) {
      const href = safeHref(g.lu!);
      if (href) out.push({ t: "link", href, c: parseInline(g.lt!) });
      else push(m[0]);
    } else if (g.strong) out.push({ t: "strong", c: parseInline(g.st!) });
    else if (g.del) out.push({ t: "del", c: parseInline(g.dt!) });
    else if (g.em) out.push({ t: "em", c: parseInline(g.et ?? g.eu ?? "") });
    else if (g.url) out.push({ t: "link", href: g.url, c: [{ t: "text", v: g.url }] });
    else push(m[0]);
    last = at + m[0].length;
  }
  push(text.slice(last));
  return out;
}

const HEADING_RE = /^(#{1,3})\s+(.*)$/;
const ACTION_RE = /^(\s*)(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s?(.*)$/;
const ITEM_RE = /^(\s*)(?:([-*+])|(\d+[.)]))\s+(.*)$/;
const QUOTE_RE = /^\s*>\s?(.*)$/;
const HR_RE = /^\s*(?:-\s*){3,}$|^\s*(?:\*\s*){3,}$|^\s*(?:_\s*){3,}$/;
const FENCE_RE = /^\s*```/;

export function parseNote(body: string): Block[] {
  const lines = splitNoteLines(body);
  const blocks: Block[] = [];
  let para: { line: number; lines: Inline[][] } | null = null;
  const flush = () => {
    if (para) blocks.push({ t: "para", ...para });
    para = null;
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (FENCE_RE.test(line)) {
      flush();
      const start = i;
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !FENCE_RE.test(lines[i]!)) {
        code.push(lines[i]!);
        i += 1;
      }
      blocks.push({ t: "code", line: start, v: code.join("\n") });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    if (HR_RE.test(line)) {
      flush();
      blocks.push({ t: "hr", line: i });
      continue;
    }
    const h = HEADING_RE.exec(line);
    if (h) {
      flush();
      blocks.push({
        t: "heading",
        line: i,
        level: h[1]!.length as 1 | 2 | 3,
        c: parseInline(h[2]!),
      });
      continue;
    }
    const a = ACTION_RE.exec(line);
    if (a) {
      flush();
      blocks.push({
        t: "action",
        line: i,
        indent: indentOf(a[1]!),
        checked: a[2] !== " ",
        c: parseInline(a[3] ?? ""),
        raw: line,
        taskIds: lineTaskIds(line),
      });
      continue;
    }
    const it = ITEM_RE.exec(line);
    if (it) {
      flush();
      blocks.push({
        t: "item",
        line: i,
        indent: indentOf(it[1]!),
        ordered: it[3] ?? null,
        c: parseInline(it[4]!),
      });
      continue;
    }
    const q = QUOTE_RE.exec(line);
    if (q) {
      flush();
      blocks.push({ t: "quote", line: i, c: parseInline(q[1]!) });
      continue;
    }
    if (!para) para = { line: i, lines: [] };
    para.lines.push(parseInline(line));
  }
  flush();
  return blocks;
}

function indentOf(ws: string) {
  return Math.min(6, Math.floor(ws.replace(/\t/g, "  ").length / 2));
}

/** Plain words of a note, for previews in the list. */
export function noteExcerpt(body: string, max = 140): string {
  const text = body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]\n]*)\]\(\/projects\/[^)]+\/tasks\?task=[^)]+\)/g, "")
    .replace(/@\[([^\]\n]+)\]\([^)]+\)/g, "@$1")
    .replace(/\[([^\]\n]*)\]\([^)]+\)/g, "$1")
    .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s*)?/gm, "")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}
