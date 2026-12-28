import { describe, expect, it } from "vitest";

import { shareNextRun } from "@/lib/persistence/sync";

function gate() {
  let open!: () => void;
  const wait = new Promise<void>((r) => (open = r));
  return { open, wait };
}

describe("shareNextRun", () => {
  it("gives callers that arrive during a run the next one, shared", async () => {
    const gates = [gate(), gate(), gate()];
    let runs = 0;
    const ask = shareNextRun(async () => {
      const n = runs++;
      await gates[n]!.wait;
      return n;
    });
    const first = ask();
    const second = ask();
    const third = ask();
    expect(runs).toBe(1);
    gates[0]!.open();
    expect(await first).toBe(0);
    gates[1]!.open();
    expect(await Promise.all([second, third])).toEqual([1, 1]);
    gates[2]!.open();
    expect(await ask()).toBe(2);
    expect(runs).toBe(3);
  });

  it("runs again after a failure", async () => {
    let runs = 0;
    const ask = shareNextRun(async () => {
      if (runs++ === 0) throw new Error("down");
      return runs;
    });
    const failed = ask();
    const after = ask();
    await expect(failed).rejects.toThrow("down");
    expect(await after).toBe(2);
    expect(await ask()).toBe(3);
  });
});
