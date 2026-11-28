import { inngest } from "@/inngest/client";
import { runContractClock } from "@/modules/contracts/clock";

/** Daily 06:00 America/Port_of_Spain ≈ 10:00 UTC (AST UTC-4). */
export const contractClock = inngest.createFunction(
  {
    id: "contract-clock",
    name: "Daily FIDIC contract clock",
    triggers: [{ cron: "0 10 * * *" }, { event: "contracts/clock.run" }],
  },
  async ({ step }) => {
    const res = await step.run("run-clock", () => runContractClock());
    return { ok: true, ...res };
  }
);