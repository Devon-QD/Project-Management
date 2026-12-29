import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { FinishHistogram, ThroughputBars } from "@/modules/insights/charts";

/**
 * React's server drops a <title> made of several pieces, and the browser then
 * finds different markup (error 418 on the Forecast page until 1.58.1).
 */
describe("forecast chart tooltips", () => {
  it("reach the page from the server", () => {
    const weekly = [{ weekStart: "2026-12-21", completions: 3 }] as Parameters<typeof ThroughputBars>[0]["weekly"];
    expect(renderToStaticMarkup(<ThroughputBars weekly={weekly} />)).toContain("<title>21 Dec 2026: 3 completed</title>");
    expect(renderToStaticMarkup(<FinishHistogram bins={[{ weeks: 4, label: "4", count: 120 }]} />)).toContain(
      "<title>4 weeks: 120 sims</title>"
    );
  });
});
