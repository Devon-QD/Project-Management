import { describe, expect, it } from "vitest";

import { taskMarker } from "@/modules/notes/action-items";
import {
  clampDockWidth,
  dockWidthFromPointer,
  missingLines,
  NOTES_DOCK_HANDLE_PX,
  NOTES_DOCK_MAX_PX,
  NOTES_DOCK_MIN_PX,
  notesDockAvailable,
  notesPopoutUrl,
} from "@/modules/notes/dock-layout";
import { noteExcerpt, parseInline, parseNote, safeHref } from "@/modules/notes/markdown";

const P = "11111111-1111-4111-8111-111111111111";
const T = "22222222-2222-4222-8222-222222222222";

describe("note Markdown", () => {
  it("only links to web pages, email and this site", () => {
    expect(safeHref("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(safeHref("mailto:site@example.com")).toBe("mailto:site@example.com");
    expect(safeHref("/projects/x/tasks")).toBe("/projects/x/tasks");
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("JaVaScRiPt:alert(1)")).toBeNull();
    expect(safeHref("data:text/html,<b>x</b>")).toBeNull();
    expect(safeHref("//evil.example/x")).toBeNull();
    expect(safeHref("/\\evil.example")).toBeNull();
  });

  it("keeps unsafe links as plain text", () => {
    expect(parseInline("[click](javascript:alert(1))")).toEqual([
      { t: "text", v: "[click](javascript:alert(1))" },
    ]);
    expect(parseInline("<img src=x onerror=alert(1)>")).toEqual([
      { t: "text", v: "<img src=x onerror=alert(1)>" },
    ]);
  });

  it("reads bold, italic, code, strike, links, mentions and task links", () => {
    expect(
      parseInline(
        `**Pour** _today_ \`C32\` ~~Fri~~ [spec](https://x.test/s) @[Anya Admin](u-anya) ${taskMarker(P, T)}`
      )
    ).toEqual([
      { t: "strong", c: [{ t: "text", v: "Pour" }] },
      { t: "text", v: " " },
      { t: "em", c: [{ t: "text", v: "today" }] },
      { t: "text", v: " " },
      { t: "code", v: "C32" },
      { t: "text", v: " " },
      { t: "del", c: [{ t: "text", v: "Fri" }] },
      { t: "text", v: " " },
      { t: "link", href: "https://x.test/s", c: [{ t: "text", v: "spec" }] },
      { t: "text", v: " " },
      { t: "mention", name: "Anya Admin", userId: "u-anya" },
      { t: "text", v: " " },
      { t: "task", projectId: P, taskId: T },
    ]);
    // snake_case words are not italic.
    expect(parseInline("site_meeting_notes")).toEqual([{ t: "text", v: "site_meeting_notes" }]);
  });

  it("splits a note into blocks with their line numbers", () => {
    const body = [
      "# Site meeting 4",
      "Present: Kevin, Anya",
      "carried on",
      "",
      "- Weather fine",
      "- [ ] Book the crane",
      "  - [x] Call the engineer",
      "> Client wants a walk-through",
      "---",
      "```",
      "**not bold**",
      "```",
    ].join("\n");
    const blocks = parseNote(body);
    expect(blocks.map((b) => [b.t, b.line])).toEqual([
      ["heading", 0],
      ["para", 1],
      ["item", 4],
      ["action", 5],
      ["action", 6],
      ["quote", 7],
      ["hr", 8],
      ["code", 9],
    ]);
    const para = blocks[1];
    expect(para?.t === "para" && para.lines.length).toBe(2);
    const nested = blocks[4];
    expect(nested?.t === "action" && nested.checked && nested.indent).toBe(1);
    const code = blocks[7];
    expect(code?.t === "code" && code.v).toBe("**not bold**");
  });

  it("gives a plain excerpt for the list", () => {
    expect(
      noteExcerpt(`## Agenda\n- [ ] **Book** the crane @[Kevin Ramdial](u1) ${taskMarker(P, T)}`)
    ).toBe("Agenda Book the crane @Kevin Ramdial");
    expect(noteExcerpt("word ".repeat(60), 20)).toHaveLength(20);
  });
});

describe("notes pane layout", () => {
  it("is offered on Schedule, Tasks and Documents only", () => {
    expect(notesDockAvailable("/projects/p1/schedule")).toBe(true);
    expect(notesDockAvailable("/projects/p1/schedule/gantt")).toBe(true);
    expect(notesDockAvailable("/projects/p1/tasks")).toBe(true);
    expect(notesDockAvailable("/projects/p1/documents")).toBe(true);
    expect(notesDockAvailable("/projects/p1/budget")).toBe(false);
    expect(notesDockAvailable("/projects/p1")).toBe(false);
    expect(notesDockAvailable("/projects/p1/tasksheet")).toBe(false);
    expect(notesDockAvailable(null)).toBe(false);
  });

  it("keeps the width between its minimum and 60% of the window", () => {
    expect(clampDockWidth(100, 1600)).toBe(NOTES_DOCK_MIN_PX);
    expect(clampDockWidth(2000, 1600)).toBe(NOTES_DOCK_MAX_PX);
    expect(clampDockWidth(700, 1000)).toBe(600);
    expect(clampDockWidth(500, 400)).toBe(NOTES_DOCK_MIN_PX);
    expect(clampDockWidth(Number.NaN, 1600)).toBe(420);
    expect(dockWidthFromPointer(1000, 1500, 1600)).toBe(500 - NOTES_DOCK_HANDLE_PX / 2);
  });

  it("pops out to its own page", () => {
    expect(notesPopoutUrl("p1")).toBe("/projects/p1/notes");
    expect(notesPopoutUrl("p1", "n 1")).toBe("/projects/p1/notes?note=n%201");
  });

  it("after a conflict, finds the lines only I typed", () => {
    expect(missingLines("a\nb\nmine\nb\n\n", "a\nb\ntheirs")).toEqual(["mine", "b"]);
    expect(missingLines("same", "same  ")).toEqual([]);
  });
});
