// @vitest-environment jsdom
/**
 * Why buttons stayed disabled for minutes (1.45.2), and the fix.
 *
 * React 19 entangles async transitions: while one `startTransition(async …)`
 * is still running, every other useTransition's isPending stays true, even
 * when its own work finished long ago. The schedule page runs slow ones in
 * the background (the Gantt reading the plan again, import jobs), so the
 * import wizard's Next button and the resource form's "Saving…" waited for
 * them. usePendingAction counts only its own work.
 */
import { act, Component, useTransition, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { usePendingAction } from "@/hooks/use-pending-action";

type Start = (work: () => unknown) => void;
type Hook = () => [boolean, Start];

beforeAll(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function mount(node: ReactNode) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(node));
}

function deferred() {
  let resolve!: () => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const starts: Record<string, Start> = {};

/** A control whose button is disabled while its own work runs. */
function Control({ id, hook }: { id: string; hook: Hook }) {
  const [pending, start] = hook();
  starts[id] = start;
  return (
    <button type="button" data-id={id} disabled={pending}>
      {pending ? "Saving…" : "Save"}
    </button>
  );
}

const useReactTransition: Hook = () => {
  const [pending, start] = useTransition();
  return [pending, start as Start];
};

const button = (id: string) =>
  host!.querySelector<HTMLButtonElement>(`[data-id="${id}"]`)!;

describe("useTransition (React 19): a slow transition elsewhere holds every button", () => {
  it("keeps the wizard's button disabled after its own work is done", async () => {
    // The Gantt reads the plan again (slow, in the background) while the
    // import wizard previews a file (quick).
    mount(
      <>
        <Control id="gantt" hook={useReactTransition} />
        <Control id="wizard" hook={useReactTransition} />
      </>
    );
    const read = deferred();
    await act(async () => starts.gantt!(async () => read.promise));
    expect(button("gantt").disabled).toBe(true);

    let previewDone = false;
    await act(async () =>
      starts.wizard!(async () => {
        await Promise.resolve();
        previewDone = true;
      })
    );
    expect(previewDone).toBe(true);
    // The repro: the wizard's work is over, its button is still disabled.
    expect(button("wizard").disabled).toBe(true);

    await act(async () => read.resolve());
    expect(button("wizard").disabled).toBe(false);
    expect(button("gantt").disabled).toBe(false);
  });
});

describe("usePendingAction", () => {
  it("frees the button as soon as its own work is done, whatever else runs", async () => {
    mount(
      <>
        <Control id="gantt" hook={useReactTransition} />
        <Control id="wizard" hook={usePendingAction} />
      </>
    );
    const read = deferred();
    await act(async () => starts.gantt!(async () => read.promise));

    const preview = deferred();
    await act(async () => starts.wizard!(async () => preview.promise));
    expect(button("wizard").disabled).toBe(true);
    expect(button("wizard").textContent).toBe("Saving…");

    await act(async () => preview.resolve());
    expect(button("wizard").disabled).toBe(false);
    // The slow work elsewhere is still running, and is not held up either.
    expect(button("gantt").disabled).toBe(true);
    await act(async () => read.resolve());
    expect(button("gantt").disabled).toBe(false);
  });

  it("does not hold other useTransition buttons while its own work runs", async () => {
    mount(
      <>
        <Control id="import" hook={usePendingAction} />
        <Control id="drawer" hook={useReactTransition} />
      </>
    );
    // A long import job runs from the wizard.
    const job = deferred();
    await act(async () => starts.import!(async () => job.promise));
    await act(async () => starts.drawer!(async () => undefined));
    expect(button("drawer").disabled).toBe(false);
    expect(button("import").disabled).toBe(true);
    await act(async () => job.resolve());
    expect(button("import").disabled).toBe(false);
  });

  it("stays pending until every run it started has finished", async () => {
    mount(<Control id="c" hook={usePendingAction} />);
    const a = deferred();
    const b = deferred();
    await act(async () => {
      starts.c!(async () => a.promise);
      starts.c!(async () => b.promise);
    });
    await act(async () => a.resolve());
    expect(button("c").disabled).toBe(true);
    await act(async () => b.resolve());
    expect(button("c").disabled).toBe(false);
  });

  it("runs synchronous work and clears straight after", async () => {
    mount(<Control id="c" hook={usePendingAction} />);
    const work = vi.fn();
    await act(async () => starts.c!(work));
    expect(work).toHaveBeenCalledOnce();
    expect(button("c").disabled).toBe(false);
  });

  it("sends a failure to the error boundary, as useTransition does", async () => {
    class Boundary extends Component<
      { children: ReactNode },
      { error: string | null }
    > {
      override state = { error: null as string | null };
      static getDerivedStateFromError(err: unknown) {
        return { error: err instanceof Error ? err.message : String(err) };
      }
      override render() {
        return this.state.error ? (
          <p role="alert">{this.state.error}</p>
        ) : (
          this.props.children
        );
      }
    }
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    mount(
      <Boundary>
        <Control id="c" hook={usePendingAction} />
      </Boundary>
    );
    const work = deferred();
    await act(async () => starts.c!(async () => work.promise));
    await act(async () => work.reject(new Error("Server unreachable")));
    expect(host!.querySelector('[role="alert"]')?.textContent).toBe(
      "Server unreachable"
    );
    spy.mockRestore();
  });

  it("ignores work that ends after the control is gone", async () => {
    mount(<Control id="c" hook={usePendingAction} />);
    const work = deferred();
    await act(async () => starts.c!(async () => work.promise));
    act(() => root!.unmount());
    root = null;
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await act(async () => work.resolve());
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
