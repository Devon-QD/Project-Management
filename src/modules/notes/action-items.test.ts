import { describe, expect, it } from "vitest";

import {
  findDueDate,
  insertTaskMarker,
  lineTaskIds,
  listActionLines,
  parseActionItem,
  parseActionLine,
  remapTaskMarkers,
  selectionLine,
  taskMarker,
  type NoteMember,
} from "@/modules/notes/action-items";

// Wednesday 2 December 2026.
const TODAY = "2026-12-02";
const P = "11111111-1111-4111-8111-111111111111";
const T1 = "22222222-2222-4222-8222-222222222222";
const T2 = "33333333-3333-4333-8333-333333333333";

const SAM_LEE: NoteMember = { id: "u-sam-lee", name: "Sam Lee", email: "slee@site.test" };
const SAM_PATEL: NoteMember = { id: "u-sam-patel", name: "Sam Patel", email: "spatel@site.test" };
const KEVIN: NoteMember = { id: "u-kevin", name: "Kevin Ramdial", email: "kevin.r@site.test" };
const ANYA: NoteMember = { id: "u-anya", name: "Anya Admin", email: null };
const TEAM = [SAM_LEE, SAM_PATEL, KEVIN, ANYA];

function parse(text: string, context?: string) {
  return parseActionItem(text, { members: TEAM, today: TODAY, context });
}

describe("action item lines", () => {
  it("finds - [ ], * [x] and numbered task lines", () => {
    expect(parseActionLine("- [ ] Book the crane")).toMatchObject({
      checked: false,
      content: "Book the crane",
      indent: 0,
    });
    expect(parseActionLine("  * [x] Done already")).toMatchObject({ checked: true, indent: 2 });
    expect(parseActionLine("1. [ ] First thing")).toMatchObject({ content: "First thing" });
    expect(parseActionLine("- plain bullet")).toBeNull();
    expect(parseActionLine("[ ] no bullet")).toBeNull();
  });

  it("skips fenced code and reports tasks already made from a line", () => {
    const body = [
      "# Site meeting",
      "- [ ] Order rebar",
      "```",
      "- [ ] not an action",
      "```",
      `- [ ] Book pump ${taskMarker(P, T1)}`,
    ].join("\n");
    const lines = listActionLines(body);
    expect(lines.map((l) => l.index)).toEqual([1, 5]);
    expect(lines[1]!.taskIds).toEqual([T1]);
    expect(lineTaskIds(`x ${taskMarker(P, T1)} ${taskMarker(P, T2)} ${taskMarker(P, T1)}`)).toEqual([
      T1,
      T2,
    ]);
  });
});

describe("parseActionItem", () => {
  it("takes the title, the person and the date out of the line", () => {
    expect(parse("- [ ] Book the crane @Kevin by Friday")).toEqual({
      title: "Book the crane",
      assignee: KEVIN,
      ambiguous: [],
      unknown: [],
      due: "2026-12-04",
    });
  });

  it("matches full names, email names and mention tokens", () => {
    expect(parse("Send drawings @Sam Lee by 12/12")).toMatchObject({
      title: "Send drawings",
      assignee: SAM_LEE,
      due: "2026-12-12",
    });
    expect(parse("Chase the supplier @kevin.r")).toMatchObject({
      title: "Chase the supplier",
      assignee: KEVIN,
    });
    expect(parse(`Check levels @[Anya Admin](${ANYA.id}) tomorrow`)).toMatchObject({
      title: "Check levels",
      assignee: ANYA,
      due: "2026-12-03",
    });
  });

  it("leaves a name that fits two people, or nobody, in the title", () => {
    const two = parse("Call the engineer @Sam");
    expect(two.assignee).toBeNull();
    expect(two.ambiguous).toEqual(["Sam"]);
    expect(two.title).toBe("Call the engineer @Sam");
    const none = parse("Ask @Bob for the keys");
    expect(none.assignee).toBeNull();
    expect(none.unknown).toEqual(["Bob"]);
    expect(none.title).toBe("Ask @Bob for the keys");
  });

  it("assigns the first person and keeps later names as words", () => {
    const r = parse("Meet @Kevin and @Anya on site");
    expect(r.assignee).toBe(KEVIN);
    expect(r.title).toContain("Anya Admin");
  });

  it("reads dates day-first and in words", () => {
    expect(findDueDate("due 2026-12-20", TODAY)?.iso).toBe("2026-12-20");
    expect(findDueDate("by 15/12/26", TODAY)?.iso).toBe("2026-12-15");
    expect(findDueDate("before 3/1/2027", TODAY)?.iso).toBe("2027-01-03");
    expect(findDueDate("on 18 Dec", TODAY)?.iso).toBe("2026-12-18");
    expect(findDueDate("Dec 18th", TODAY)?.iso).toBe("2026-12-18");
    expect(findDueDate("by 3 Jan", TODAY)?.iso).toBe("2027-01-03");
    expect(findDueDate("today", TODAY)?.iso).toBe(TODAY);
    expect(findDueDate("next Wednesday", TODAY)?.iso).toBe("2026-12-09");
    expect(findDueDate("Mon", TODAY)?.iso).toBe("2026-12-07");
  });

  it("does not read ordinary words and fractions as dates", () => {
    expect(findDueDate("use 1/2 inch bolts", TODAY)).toBeNull();
    expect(findDueDate("we sat down with the client", TODAY)).toBeNull();
    expect(findDueDate("rebar for level 12", TODAY)).toBeNull();
    expect(findDueDate("by 31/02/2027", TODAY)).toBeNull();
  });

  it("drops Markdown and task links from the title", () => {
    expect(
      parse(`- [ ] **Order** rebar for \`Level 2\` @Kevin due 2026-12-20 ${taskMarker(P, T1)}`)
    ).toMatchObject({ title: "Order rebar for Level 2", assignee: KEVIN, due: "2026-12-20" });
  });

  it("uses the rest of the line for a selection with no name or date", () => {
    expect(parse("Order rebar", "- [ ] Order rebar @Kevin by Friday")).toMatchObject({
      title: "Order rebar",
      assignee: KEVIN,
      due: "2026-12-04",
    });
  });

  it("keeps titles to 200 characters", () => {
    const r = parse(`- [ ] ${"word ".repeat(80)}`);
    expect(r.title.length).toBeLessThanOrEqual(200);
    expect(r.title.endsWith("…")).toBe(true);
  });
});

describe("task links in the note body", () => {
  it("adds the link to the line it came from, even after lines moved", () => {
    const body = "Intro\n- [ ] Order rebar\nEnd";
    const marker = taskMarker(P, T1);
    expect(insertTaskMarker(body, 1, "- [ ] Order rebar", marker)).toEqual({
      body: `Intro\n- [ ] Order rebar ${marker}\nEnd`,
      line: 1,
      placed: true,
    });
    const moved = "Added a line\nIntro\n- [ ] Order rebar\nEnd";
    expect(insertTaskMarker(moved, 1, "- [ ] Order rebar", marker)).toMatchObject({
      line: 2,
      placed: true,
    });
    const gone = insertTaskMarker("Intro", 1, "- [ ] Order rebar", marker);
    expect(gone).toEqual({ body: `Intro\n${marker}`, line: 1, placed: false });
  });

  it("finds the line around a selection", () => {
    const body = "Intro\n- [ ] Order rebar @Kevin\nEnd";
    const start = body.indexOf("Order");
    expect(selectionLine(body, start, start + "Order rebar".length)).toEqual({
      index: 1,
      lineText: "- [ ] Order rebar @Kevin",
      selected: "Order rebar",
    });
  });

  it("re-points links to restored tasks and drops links to missing ones", () => {
    const P2 = "44444444-4444-4444-8444-444444444444";
    const NEW = "55555555-5555-4555-8555-555555555555";
    const body = `- [ ] A ${taskMarker(P, T1)}\n- [ ] B ${taskMarker(P, T2)}`;
    const map = new Map([[T1, NEW]]);
    expect(remapTaskMarkers(body, P2, map)).toBe(`- [ ] A ${taskMarker(P2, NEW)}\n- [ ] B`);
    expect(remapTaskMarkers(body, P2, map, { keepUnmapped: true })).toBe(
      `- [ ] A ${taskMarker(P2, NEW)}\n- [ ] B ${taskMarker(P, T2)}`
    );
  });
});
