// @vitest-environment jsdom
/**
 * Workload and Network keep their task rows up to date themselves (1.48.0)
 * and refresh the page only when a synced task names something the page was
 * not given: an assignee from outside the team, a calendar no task used.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/modules/tasks/actions", () => ({ syncProjectTasksAction: vi.fn() }));

const { useRefreshForUnknown } = await import("@/modules/tasks/use-live-task-list");

function Probe({ values, known }: { values: (string | null)[]; known: Set<string> }) {
  useRefreshForUnknown(values, known);
  return null;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  refresh.mockReset();
});

function mount() {
  const host = document.createElement("div");
  root = createRoot(host);
  return (values: (string | null)[], known: Set<string>) =>
    act(() => root!.render(<Probe values={values} known={known} />));
}

describe("useRefreshForUnknown", () => {
  it("refreshes once when a synced task names someone new", () => {
    const render = mount();
    const team = new Set(["u1", "u2"]);
    render(["u1", null, "u2"], team);
    render(["u1", "u2", "u2"], team);
    expect(refresh).not.toHaveBeenCalled();
    render(["u1", "u9"], team);
    expect(refresh).toHaveBeenCalledTimes(1);
    // Same unknown set again (the refresh has not landed yet): no second call.
    render(["u9", "u1"], team);
    expect(refresh).toHaveBeenCalledTimes(1);
    // The refreshed page knows them.
    render(["u9", "u1"], new Set(["u1", "u2", "u9"]));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("does not refresh for values already unknown when the page loaded", () => {
    const render = mount();
    const calendars = new Set(["cal-a"]);
    render(["cal-a", "cal-deleted"], calendars);
    render(["cal-deleted", "cal-a", null], calendars);
    expect(refresh).not.toHaveBeenCalled();
    render(["cal-deleted", "cal-b"], calendars);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
