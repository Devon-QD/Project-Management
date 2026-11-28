import { describe, expect, it } from "vitest";

import {
  activeQuery,
  applyEdit,
  filterCandidates,
  fromTokens,
  insertMention,
  removeRange,
  toTokens,
} from "@/lib/mentions/editor-model";
import {
  formatMentionToken,
  mentionSnippet,
  mentionsToPlain,
  parseMentionIds,
  splitMentionSegments,
} from "@/lib/mentions/tokens";

const KEVIN = "00000000-0000-4000-8000-000000000102";
const SARA = "00000000-0000-4000-8000-000000000103";

describe("mention tokens", () => {
  it("parses unique ids in order and ignores plain @handles", () => {
    const text = `Hi @[Kevin Ramdial](${KEVIN}) and @[Sara Site](${SARA}), @[Kevin Ramdial](${KEVIN}) cc @bob`;
    expect(parseMentionIds(text)).toEqual([KEVIN, SARA]);
    expect(parseMentionIds("email me@x.com @bob")).toEqual([]);
  });

  it("sanitizes names so tokens stay parseable", () => {
    const token = formatMentionToken("Odd [Name] (x)", KEVIN);
    expect(parseMentionIds(token)).toEqual([KEVIN]);
    expect(splitMentionSegments(token)[0]).toMatchObject({
      name: "Odd Name x",
    });
  });

  it("renders plain text with live names", () => {
    const text = `ping @[Old Name](${KEVIN})`;
    expect(mentionsToPlain(text)).toBe("ping @Old Name");
    expect(mentionsToPlain(text, () => "New Name")).toBe("ping @New Name");
  });

  it("snippets never split a token", () => {
    const text = `${"x".repeat(20)} @[Kevin Ramdial](${KEVIN}) ${"y".repeat(50)}`;
    const snip = mentionSnippet(text, 40);
    expect(parseMentionIds(snip)).toEqual([KEVIN]);
    expect(snip.endsWith("…")).toBe(true);
    expect(
      mentionSnippet(`${"a".repeat(25)} @[K](${KEVIN})`, 20)
    ).not.toContain("@[");
  });
});

describe("editor model", () => {
  const users = (id: string) => (id === KEVIN ? "Kevin R" : null);

  it("round-trips tokens and swaps in the live name", () => {
    const value = `a @[Kevin Ramdial](${KEVIN}) b`;
    const state = fromTokens(value, users);
    expect(state.display).toBe("a @Kevin R b");
    expect(state.ranges[0]).toMatchObject({ start: 2, end: 10 });
    expect(toTokens(state)).toBe(`a @[Kevin R](${KEVIN}) b`);
  });

  it("detects the active query only at word starts", () => {
    const s = { display: "hi @ke", ranges: [] };
    expect(activeQuery(s, 6)).toEqual({ from: 3, query: "ke" });
    expect(activeQuery({ display: "me@ke", ranges: [] }, 5)).toBeNull();
    expect(activeQuery({ display: "@a\nb", ranges: [] }, 4)).toBeNull();
  });

  it("inserts a chip, shifts later chips and edits around them", () => {
    let state = fromTokens(`x @[Sara Site](${SARA})`);
    const res = insertMention(state, 0, 0, { id: KEVIN, name: "Kevin" });
    state = res.state;
    expect(state.display).toBe("@Kevin x @Sara Site");
    expect(res.caret).toBe(7);
    expect(toTokens(state)).toBe(`@[Kevin](${KEVIN}) x @[Sara Site](${SARA})`);
    const typed = applyEdit(state, "@Kevin xyz @Sara Site");
    expect(toTokens(typed)).toBe(
      `@[Kevin](${KEVIN}) xyz @[Sara Site](${SARA})`
    );
    const broken = applyEdit(typed, "@Kevn xyz @Sara Site");
    expect(parseMentionIds(toTokens(broken))).toEqual([SARA]);
    const removed = removeRange(typed, typed.ranges[1]!);
    expect(removed.state.display).toBe("@Kevin xyz ");
  });

  it("ranks project members and prefix matches first", () => {
    const all = [
      { id: "1", name: "Anya Admin", email: "admin@x", role: "Admin" },
      {
        id: "2",
        name: "Kevin Ramdial",
        email: "pm@x",
        role: "PM",
        member: true,
      },
      { id: "3", name: "Karl Adams", email: "karl@x", role: "Viewer" },
    ];
    expect(filterCandidates(all, "").map((c) => c.id)[0]).toBe("2");
    expect(filterCandidates(all, "ad").map((c) => c.id)).toEqual(["1", "3"]);
    expect(filterCandidates(all, "zz")).toEqual([]);
  });
});
