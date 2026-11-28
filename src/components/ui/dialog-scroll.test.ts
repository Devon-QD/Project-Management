import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

function src(rel: string) {
  return fs.readFileSync(path.join(process.cwd(), rel), "utf8");
}

describe("import / load dialog scroll", () => {
  it("wizard traps focus without locking body and scrolls inside", () => {
    const w = src("src/modules/schedule/import/wizard.tsx");
    expect(w).toMatch(/modal=["']trap-focus["']/);
    expect(w).toMatch(/scrollable/);
    expect(w).toMatch(/DialogBody/);
    expect(w).toMatch(/data-msp-wizard-body/);
    expect(w).not.toMatch(/overflow-y-auto rounded-none sm:max-w-none/);
  });

  it("load progress dialog traps focus without locking body", () => {
    const d = src("src/components/load-progress-dialog.tsx");
    expect(d).toMatch(/modal=["']trap-focus["']/);
    expect(d).toMatch(/scrollable/);
    expect(d).toMatch(/DialogBody/);
    expect(d).toMatch(/disablePointerDismissal/);
  });

  it("dialog primitive supports inside scroll + sticky footer", () => {
    const d = src("src/components/ui/dialog.tsx");
    expect(d).toMatch(/DialogPrimitive\.Viewport/);
    expect(d).toMatch(/function DialogBody/);
    expect(d).toMatch(/sticky bottom-0/);
    expect(d).toMatch(/overscroll-contain/);
  });
});
