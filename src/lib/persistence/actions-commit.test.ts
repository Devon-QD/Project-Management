import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * A server action that saves something writes it to the database before it
 * answers (1.57.1). Otherwise the write waits for after(), which runs once the
 * reply is sent, and the browser's next request can reach another worker
 * first: it then shows the old data.
 */
const ROOT = path.resolve(__dirname, "../../..");

/** Actions that look like they save but need no write of their own. */
const EXEMPT: Record<string, string> = {
  syncSessionFullName: "changes only the cookie",
  checkForUpdatesNowAction: "keeps its result in a file, not the database",
  loginAction: "another worker accepts a signed cookie it has not seen; login must not queue behind saves",
  completeMfaAction: "the result is in the cookie; login must not queue behind saves",
  timesheetWeekAction: "reads only",
  rescheduleTaskAction: "changeTaskDatesAction writes it",
  markNotificationReadAction: "opening a notification must not queue behind saves",
};

const SAVES =
  /logAudit|revalidatePath|emitEvent|touch\(|\b(create|update|delete|save|add|remove|set|upsert|revoke|mark|record|archive|restore)[A-Z]\w*\(/;
const WRITES = /flushPersistence\(|commitLive\w+\(|withRowGuard\(|commitBeforeReply\(/;

function actionsWithoutWrite() {
  const files = execFileSync("grep", ["-rlE", '^"use server"', "src"], { cwd: ROOT }).toString().trim().split("\n");
  const missing: string[] = [];
  let checked = 0;
  for (const file of files) {
    const source = ts.createSourceFile(file, fs.readFileSync(path.join(ROOT, file), "utf8"), ts.ScriptTarget.Latest, true);
    const bodies = new Map<string, { text: string; exported: boolean }>();
    for (const s of source.statements) {
      if (!ts.isFunctionDeclaration(s) || !s.body || !s.name) continue;
      bodies.set(s.name.text, {
        text: s.body.getText(),
        exported: s.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false,
      });
    }
    // An action together with the helpers of its own file that it calls.
    const reach = (name: string, seen = new Set<string>()): string => {
      if (seen.has(name)) return "";
      seen.add(name);
      let text = bodies.get(name)!.text;
      for (const other of bodies.keys()) {
        if (new RegExp(`\\b${other}\\(`).test(text)) text += reach(other, seen);
      }
      return text;
    };
    for (const [name, { exported }] of bodies) {
      if (!exported) continue;
      checked += 1;
      const text = reach(name);
      if (SAVES.test(text) && !WRITES.test(text) && !(name in EXEMPT)) missing.push(`${file}: ${name}`);
    }
  }
  return { missing, checked };
}

describe("server actions", () => {
  it("write what they saved before they answer", () => {
    const { missing, checked } = actionsWithoutWrite();
    expect(checked).toBeGreaterThan(250);
    expect(missing).toEqual([]);
  });
});
