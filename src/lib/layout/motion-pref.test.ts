import { describe, expect, it } from "vitest";

import {
  MOTION_BOOT_SCRIPT,
  MOTION_STORAGE_KEY,
  parseMotionPreference,
  resolveMotion,
  type MotionPreference,
} from "./motion-pref";

type Listener = (e: { key?: string }) => void;

/** Runs the inline <head> script against a fake page; returns its handles. */
function boot(stored: string | null, deviceReduces: boolean, storageThrows = false) {
  const attrs: Record<string, string> = {};
  const media = { matches: deviceReduces, listeners: [] as Listener[] };
  const winListeners: Record<string, Listener[]> = {};
  let value = stored;
  const document = {
    documentElement: {
      setAttribute: (k: string, v: string) => {
        attrs[k] = v;
      },
    },
  };
  const window = {
    matchMedia: () => ({
      get matches() {
        return media.matches;
      },
      addEventListener: (_: string, fn: Listener) => media.listeners.push(fn),
    }),
    addEventListener: (type: string, fn: Listener) => {
      (winListeners[type] ??= []).push(fn);
    },
  };
  const localStorage = {
    getItem: (k: string) => {
      if (storageThrows) throw new Error("blocked");
      return k === MOTION_STORAGE_KEY ? value : null;
    },
  };
  new Function("document", "window", "localStorage", MOTION_BOOT_SCRIPT)(
    document,
    window,
    localStorage
  );
  return {
    motion: () => attrs["data-motion"],
    setDevice(reduces: boolean) {
      media.matches = reduces;
      media.listeners.forEach((fn) => fn({}));
    },
    setStored(next: string | null) {
      value = next;
      (winListeners.storage ?? []).forEach((fn) => fn({ key: MOTION_STORAGE_KEY }));
    },
  };
}

describe("motion preference", () => {
  it("parses only known values, defaulting to the device", () => {
    expect(parseMotionPreference("on")).toBe("on");
    expect(parseMotionPreference("off")).toBe("off");
    expect(parseMotionPreference(null)).toBe("system");
    expect(parseMotionPreference("yes")).toBe("system");
  });

  it("lets on/off override the device setting", () => {
    expect(resolveMotion("system", true)).toBe("reduce");
    expect(resolveMotion("system", false)).toBe("full");
    expect(resolveMotion("on", true)).toBe("full");
    expect(resolveMotion("off", false)).toBe("reduce");
  });

  it("boot script resolves exactly like resolveMotion", () => {
    for (const stored of [null, "on", "off", "junk"]) {
      for (const device of [true, false]) {
        const pref: MotionPreference = parseMotionPreference(stored);
        expect(boot(stored, device).motion(), `${stored}/${device}`).toBe(
          resolveMotion(pref, device)
        );
      }
    }
  });

  it("boot script follows device and other-tab changes", () => {
    const page = boot(null, true);
    expect(page.motion()).toBe("reduce");
    page.setDevice(false);
    expect(page.motion()).toBe("full");
    page.setStored("off");
    expect(page.motion()).toBe("reduce");
  });

  it("boot script falls back to the device when storage is blocked", () => {
    expect(boot("on", true, true).motion()).toBe("reduce");
  });
});
