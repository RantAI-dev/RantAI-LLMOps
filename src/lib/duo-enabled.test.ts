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
  it("hides Duo in demo mode unless DUO_ENABLED is on", () => {
    expect(duoEnabled({ NEXT_PUBLIC_DEMO_MODE: "true" })).toBe(false);
    expect(duoEnabled({ NEXT_PUBLIC_DEMO_MODE: "true", DUO_ENABLED: "" })).toBe(false);
    expect(duoEnabled({ NEXT_PUBLIC_DEMO_MODE: "true", DUO_ENABLED: "false" })).toBe(false);
    for (const v of ["true", "1", "on", " TRUE "]) {
      expect(duoEnabled({ NEXT_PUBLIC_DEMO_MODE: "true", DUO_ENABLED: v })).toBe(true);
    }
  });
  it("keeps the default on outside demo mode", () => {
    expect(duoEnabled({ NEXT_PUBLIC_DEMO_MODE: "false" })).toBe(true);
    expect(duoEnabled({ NEXT_PUBLIC_DEMO_MODE: "" })).toBe(true);
  });
});
