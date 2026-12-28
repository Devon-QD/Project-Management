import { describe, expect, it } from "vitest";

import { homeHeadline } from "@/lib/home-headline";

describe("homeHeadline", () => {
  it("says what waits and what is late, in words up to nine", () => {
    expect(homeHeadline(0, 0)).toBe("You’re all caught up");
    expect(homeHeadline(1, 0)).toBe("One thing is waiting on you");
    expect(homeHeadline(3, 1)).toBe("Three things are waiting on you, and one task is late");
    expect(homeHeadline(0, 2)).toBe("Two tasks are late");
    expect(homeHeadline(12, 10)).toBe("12 things are waiting on you, and 10 tasks are late");
  });
});
