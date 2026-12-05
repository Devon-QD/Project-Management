import { describe, expect, it } from "vitest";

import {
  allowedChanges,
  changeAllowed,
  cleanHandoverBody,
  countNewSince,
  defaultCollapsed,
  handoverAccess,
  handoverState,
  isNewSince,
  sortHandoverNotes,
  type HandoverNote,
} from "@/modules/handover/model";
import {
  changeHandoverNote,
  createHandoverNote,
  getHandoverNote,
  getHandoverRead,
  listProjectHandoverNotes,
  markHandoverSeen,
  relinkHandoverTasks,
  setHandoverCollapsed,
} from "@/modules/handover/store";

const ORG = "org-handover";
const KEVIN = { id: "kevin", name: "Kevin Ramdial" };
const ANYA = { id: "anya", name: "Anya Admin" };

function projectId() {
  return `p-${Math.random().toString(36).slice(2, 10)}`;
}

function note(
  over: Partial<HandoverNote> & Pick<HandoverNote, "id" | "created_at">
): HandoverNote {
  return {
    org_id: ORG,
    project_id: "p",
    body: "x",
    task_id: null,
    author_id: KEVIN.id,
    author_name: KEVIN.name,
    updated_at: over.created_at,
    done_at: null,
    done_by: null,
    done_by_name: null,
    archived_at: null,
    archived_by: null,
    archived_by_name: null,
    ...over,
  };
}

describe("handover rules", () => {
  it("derives the state: archived wins over done, done over open", () => {
    expect(handoverState({ done_at: null, archived_at: null })).toBe("open");
    expect(
      handoverState({ done_at: "2026-12-01T10:00:00Z", archived_at: null })
    ).toBe("done");
    expect(
      handoverState({
        done_at: "2026-12-01T10:00:00Z",
        archived_at: "2026-12-02T10:00:00Z",
      })
    ).toBe("archived");
  });

  it("offers only the changes that make sense from each state", () => {
    expect(allowedChanges("open")).toEqual(["done", "archive"]);
    expect(allowedChanges("done")).toEqual(["reopen", "archive"]);
    expect(allowedChanges("archived")).toEqual(["restore"]);
    expect(changeAllowed("open", "reopen")).toBe(false);
    expect(changeAllowed("archived", "done")).toBe(false);
  });

  it("lists open notes newest first, then done, then archived", () => {
    const sorted = sortHandoverNotes([
      note({ id: "old-open", created_at: "2026-12-01T08:00:00Z" }),
      note({
        id: "archived",
        created_at: "2026-12-04T08:00:00Z",
        archived_at: "2026-12-04T09:00:00Z",
      }),
      note({
        id: "done-late",
        created_at: "2026-11-01T08:00:00Z",
        done_at: "2026-12-03T08:00:00Z",
      }),
      note({ id: "new-open", created_at: "2026-12-02T08:00:00Z" }),
      note({
        id: "done-early",
        created_at: "2026-11-30T08:00:00Z",
        done_at: "2026-12-01T08:00:00Z",
      }),
    ]);
    expect(sorted.map((n) => n.id)).toEqual([
      "new-open",
      "old-open",
      "done-late",
      "done-early",
      "archived",
    ]);
  });

  it("counts open notes by others written after the last visit as new", () => {
    const seen = "2026-12-02T12:00:00Z";
    const notes = [
      note({ id: "a", created_at: "2026-12-02T13:00:00Z", author_id: ANYA.id }),
      note({ id: "b", created_at: "2026-12-02T11:00:00Z", author_id: ANYA.id }),
      // My own note is never news to me.
      note({
        id: "c",
        created_at: "2026-12-02T14:00:00Z",
        author_id: KEVIN.id,
      }),
      // Done before I looked: not new.
      note({
        id: "d",
        created_at: "2026-12-02T15:00:00Z",
        author_id: ANYA.id,
        done_at: "2026-12-02T16:00:00Z",
      }),
    ];
    expect(notes.map((n) => isNewSince(n, seen, KEVIN.id))).toEqual([
      true,
      false,
      false,
      false,
    ]);
    expect(countNewSince(notes, seen, KEVIN.id)).toBe(1);
    // Never looked: every open note by someone else is new.
    expect(countNewSince(notes, null, KEVIN.id)).toBe(2);
  });

  it("opens the card by default only when there is something to read", () => {
    expect(defaultCollapsed(null, 0)).toBe(true);
    expect(defaultCollapsed(null, 2)).toBe(false);
    expect(defaultCollapsed(true, 2)).toBe(true);
    expect(defaultCollapsed(false, 0)).toBe(false);
  });

  it("lets members read and schedule or project editors write", () => {
    const base = {
      canView: true,
      canWriteProject: true,
      editsSchedule: false,
      editsProject: false,
    };
    expect(handoverAccess(base)).toEqual({ read: true, write: false });
    expect(handoverAccess({ ...base, editsSchedule: true })).toEqual({
      read: true,
      write: true,
    });
    expect(handoverAccess({ ...base, editsProject: true })).toEqual({
      read: true,
      write: true,
    });
    // A team Viewer seat stays read-only even with an org role that edits.
    expect(
      handoverAccess({ ...base, canWriteProject: false, editsSchedule: true })
    ).toEqual({
      read: true,
      write: false,
    });
    // Not on the project: nothing at all.
    expect(
      handoverAccess({
        ...base,
        canView: false,
        editsSchedule: true,
        editsProject: true,
      })
    ).toEqual({
      read: false,
      write: false,
    });
  });

  it("tidies note text", () => {
    expect(
      cleanHandoverBody("  Hold the pour  \r\n\r\n\r\n\r\nuntil Friday \n")
    ).toBe("Hold the pour\n\nuntil Friday");
  });
});

describe("handover store", () => {
  it("creates notes with an author, a time and an optional task", () => {
    const pid = projectId();
    const a = createHandoverNote({
      org_id: ORG,
      project_id: pid,
      body: "Hold Pour slab until the vendor confirms receipt",
      task_id: "task-1",
      author: KEVIN,
      created_at: "2026-12-05T09:00:00.000Z",
    });
    const b = createHandoverNote({
      org_id: ORG,
      project_id: pid,
      body: "Gate code is 4411",
      author: ANYA,
    });
    expect(a).toMatchObject({
      project_id: pid,
      task_id: "task-1",
      author_id: KEVIN.id,
      author_name: KEVIN.name,
      created_at: "2026-12-05T09:00:00.000Z",
      done_at: null,
      archived_at: null,
    });
    expect(b.task_id).toBeNull();
    expect(Date.parse(b.created_at)).toBeGreaterThan(Date.parse(a.created_at));
    expect(listProjectHandoverNotes(pid).map((n) => n.id)).toEqual([
      b.id,
      a.id,
    ]);
    expect(listProjectHandoverNotes(projectId())).toEqual([]);
  });

  it("marks done, reopens, archives and restores, recording who and when", () => {
    const pid = projectId();
    const n = createHandoverNote({
      org_id: ORG,
      project_id: pid,
      body: "Check the crane permit",
      author: KEVIN,
    });

    const done = changeHandoverNote(
      n.id,
      "done",
      ANYA,
      "2026-12-05T10:00:00.000Z"
    )!;
    expect(done.changed).toBe(true);
    expect(done.before.done_at).toBeNull();
    expect(done.note).toMatchObject({
      done_at: "2026-12-05T10:00:00.000Z",
      done_by: ANYA.id,
      done_by_name: ANYA.name,
    });
    // Done again: nothing changes, and who did it first is kept.
    const again = changeHandoverNote(
      n.id,
      "done",
      KEVIN,
      "2026-12-05T11:00:00.000Z"
    )!;
    expect(again.changed).toBe(false);
    expect(again.note.done_by).toBe(ANYA.id);

    const reopened = changeHandoverNote(n.id, "reopen", KEVIN)!;
    expect(reopened.changed).toBe(true);
    expect(handoverState(reopened.note)).toBe("open");
    expect(reopened.note.done_by).toBeNull();

    const archived = changeHandoverNote(
      n.id,
      "archive",
      KEVIN,
      "2026-12-05T12:00:00.000Z"
    )!;
    expect(archived.note).toMatchObject({
      archived_at: "2026-12-05T12:00:00.000Z",
      archived_by_name: KEVIN.name,
    });
    expect(changeHandoverNote(n.id, "reopen", KEVIN)!.changed).toBe(false);
    const restored = changeHandoverNote(n.id, "restore", ANYA)!;
    expect(restored.changed).toBe(true);
    expect(getHandoverNote(n.id)?.archived_at).toBeNull();
    expect(changeHandoverNote("missing", "done", KEVIN)).toBeNull();
  });

  it("moves notes to the restored copies of their tasks", () => {
    const pid = projectId();
    const n = createHandoverNote({
      org_id: ORG,
      project_id: pid,
      body: "x",
      task_id: "old-task",
      author: KEVIN,
    });
    const other = createHandoverNote({
      org_id: ORG,
      project_id: pid,
      body: "y",
      task_id: "kept",
      author: KEVIN,
    });
    expect(relinkHandoverTasks(pid, new Map([["old-task", "new-task"]]))).toBe(
      1
    );
    expect(getHandoverNote(n.id)?.task_id).toBe("new-task");
    expect(getHandoverNote(other.id)?.task_id).toBe("kept");
  });

  it("remembers the card open or shut per person, and seen never goes backwards", () => {
    const pid = projectId();
    const kevin = { org_id: ORG, project_id: pid, user_id: KEVIN.id };
    const anya = { org_id: ORG, project_id: pid, user_id: ANYA.id };
    expect(getHandoverRead(pid, KEVIN.id)).toBeNull();

    expect(setHandoverCollapsed(kevin, true).changed).toBe(true);
    expect(setHandoverCollapsed(kevin, true).changed).toBe(false);
    expect(getHandoverRead(pid, KEVIN.id)?.collapsed).toBe(true);
    expect(getHandoverRead(pid, ANYA.id)).toBeNull();

    setHandoverCollapsed(anya, false);
    expect(getHandoverRead(pid, ANYA.id)).toMatchObject({
      collapsed: false,
      last_seen_at: null,
    });
    expect(getHandoverRead(pid, KEVIN.id)?.collapsed).toBe(true);

    expect(markHandoverSeen(kevin, "2026-12-05T10:00:00.000Z").changed).toBe(
      true
    );
    expect(markHandoverSeen(kevin, "2026-12-05T09:00:00.000Z").changed).toBe(
      false
    );
    expect(getHandoverRead(pid, KEVIN.id)?.last_seen_at).toBe(
      "2026-12-05T10:00:00.000Z"
    );
    // Seen does not touch the open/shut choice.
    expect(getHandoverRead(pid, KEVIN.id)?.collapsed).toBe(true);
  });
});
