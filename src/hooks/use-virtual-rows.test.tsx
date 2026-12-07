// @vitest-environment jsdom
/**
 * Long task lists draw only the rows near the screen (1.47.0).
 */
import { act, useMemo } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { VIRTUAL_ROWS_FROM, useVirtualRows } from "@/hooks/use-virtual-rows";

function List({ n }: { n: number }) {
  const keys = useMemo(() => Array.from({ length: n }, (_, i) => `k${i}`), [n]);
  const v = useVirtualRows<HTMLUListElement>({ keys, estimate: 64 });
  return (
    <ul
      ref={v.listRef}
      data-start={v.start}
      data-end={v.end}
      data-pad-top={v.padTop}
      data-pad-bottom={v.padBottom}
    >
      {keys.slice(v.start, v.end).map((k) => (
        <li key={k} ref={v.measure(k)}>
          {k}
        </li>
      ))}
    </ul>
  );
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

function mount(n: number) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<List n={n} />));
  return host.querySelector("ul")!;
}

describe("useVirtualRows", () => {
  it("draws every row of an ordinary list", () => {
    const ul = mount(VIRTUAL_ROWS_FROM);
    expect(ul.querySelectorAll("li")).toHaveLength(VIRTUAL_ROWS_FROM);
    expect(ul.dataset.padTop).toBe("0");
    expect(ul.dataset.padBottom).toBe("0");
  });

  it("draws the top of a 5,000-row list on the server, with room for the rest", () => {
    const html = renderToString(<List n={5000} />);
    const drawn = html.match(/<li/g)?.length ?? 0;
    expect(drawn).toBeGreaterThan(20);
    expect(drawn).toBeLessThan(60);
    const bottom = Number(/data-pad-bottom="([\d.]+)"/.exec(html)?.[1]);
    expect(bottom + drawn * 64).toBe(5000 * 64);
  });

  it("follows the scroll position", () => {
    // The list's top is 6,400 px above the screen: rows ~100 onward show.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const top = this.tagName === "UL" ? -6400 : 0;
      return { top, bottom: top + 64, left: 0, right: 0, width: 0, height: 64, x: 0, y: top, toJSON() {} } as DOMRect;
    });
    const ul = mount(5000);
    const start = Number(ul.dataset.start);
    const end = Number(ul.dataset.end);
    expect(start).toBeGreaterThan(80);
    expect(start).toBeLessThanOrEqual(100);
    expect(end - start).toBeLessThan(80);
    expect(ul.querySelector("li")?.textContent).toBe(`k${start}`);
    expect(Number(ul.dataset.padTop)).toBe(start * 64);
  });
});
