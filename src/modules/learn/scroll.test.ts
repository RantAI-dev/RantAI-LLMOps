import { describe, expect, it } from "vitest";

import { scrollTargetTop } from "@/modules/learn/lib/scroll";

/** jsdom has no layout, so the geometry is faked on plain objects. */
function box(top: number, extra: Partial<HTMLElement> = {}) {
  return { getBoundingClientRect: () => ({ top }), ...extra } as unknown as HTMLElement;
}

describe("scrollTargetTop", () => {
  it("puts the section just under the container top", () => {
    const scroller = box(60, { scrollTop: 200, scrollHeight: 3000, clientHeight: 700 });
    expect(scrollTargetTop(scroller, box(560))).toBe(200 + 500 - 16);
  });
  it("clamps to the end of the container for the last section", () => {
    const scroller = box(60, { scrollTop: 1000, scrollHeight: 1900, clientHeight: 700 });
    expect(scrollTargetTop(scroller, box(1300))).toBe(1200); // max = 1900 - 700
  });
  it("never goes above the top", () => {
    const scroller = box(60, { scrollTop: 0, scrollHeight: 3000, clientHeight: 700 });
    expect(scrollTargetTop(scroller, box(70))).toBe(0);
  });
});
