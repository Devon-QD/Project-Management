// @vitest-environment jsdom
/**
 * A button in the server HTML says it is not ready until React has hydrated
 * it (1.45.2): a click before then is lost, and Playwright clicked the
 * schedule's Resources button in that gap and then waited 4 minutes for a
 * drawer that never opened. Playwright waits for "enabled", which includes
 * aria-disabled.
 */
import { act } from "react";
import { hydrateRoot, createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { Button } from "@/components/ui/button";

beforeAll(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("Button before and after hydration", () => {
  it("is aria-disabled in the server HTML, and live once hydrated", async () => {
    const onClick = vi.fn();
    const ui = (
      <Button type="button" data-testid="open" onClick={onClick}>
        Resources
      </Button>
    );
    const html = renderToString(ui);
    expect(html).toContain('aria-disabled="true"');
    expect(html).not.toMatch(/\sdisabled(=""|\s|>)/);

    const host = document.createElement("div");
    host.innerHTML = html;
    document.body.append(host);
    const btn = host.querySelector("button")!;
    // Before React is attached a click does nothing (the lost click).
    btn.click();
    expect(onClick).not.toHaveBeenCalled();

    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    let root: ReturnType<typeof hydrateRoot> | null = null;
    await act(async () => {
      root = hydrateRoot(host, ui);
    });
    // Same element (no hydration mismatch), now live.
    expect(host.querySelector("button")).toBe(btn);
    expect(btn.hasAttribute("aria-disabled")).toBe(false);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
    btn.click();
    expect(onClick).toHaveBeenCalledOnce();
    act(() => root!.unmount());
  });

  it("renders live straight away on the client (no hydration)", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const seen: (string | null)[] = [];
    const observer = new MutationObserver(() => {
      const b = host.querySelector("button");
      if (b) seen.push(b.getAttribute("aria-disabled"));
    });
    observer.observe(host, {
      subtree: true,
      childList: true,
      attributes: true,
    });
    await act(async () =>
      root.render(<Button type="button">Add resource</Button>)
    );
    await Promise.resolve();
    observer.disconnect();
    expect(host.querySelector("button")!.hasAttribute("aria-disabled")).toBe(
      false
    );
    expect(seen.every((v) => v === null)).toBe(true);
    act(() => root.unmount());
  });

  it("keeps a disabled button disabled, and an aria-disabled one aria-disabled", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () =>
      root.render(
        <>
          <Button type="button" disabled data-id="a">
            A
          </Button>
          <Button type="button" aria-disabled="true" data-id="b">
            B
          </Button>
        </>
      )
    );
    expect(
      host.querySelector<HTMLButtonElement>('[data-id="a"]')!.disabled
    ).toBe(true);
    expect(
      host.querySelector('[data-id="b"]')!.getAttribute("aria-disabled")
    ).toBe("true");
    act(() => root.unmount());
  });
});
