import { describe, expect, it } from "vitest";

import { duoEnabled } from "@/lib/duo-enabled";

describe("duoEnabled", () => {
  it("is on by default and when set to anything else", () => {
    expect(duoEnabled({})).toBe(true);
    expect(duoEnabled({ DUO_ENABLED: "true" })).toBe(true);
    expect(duoEnabled({ DUO_ENABLED: "" })).toBe(true);
  });
  it("is off for false-like values", () => {
    for (const v of ["false", "0", "off", "no", " FALSE "]) expect(duoEnabled({ DUO_ENABLED: v })).toBe(false);
  });
});
