import { describe, expect, it } from "vitest";

import { STR } from "@/modules/learn/strings";

describe("credit lines", () => {
  it("are the exact wording the course uses", () => {
    expect(STR.credit).toBe("Based on Smiley Learn (ParagonCorp): tracks A–C adapted, tracks D–W reproduced with permission.");
    expect(STR.creditAdapted).toBe("Adapted from Smiley Learn (ParagonCorp)");
    expect(STR.creditVerbatim).toBe("From Smiley Learn (ParagonCorp), with small edits for LLMOps");
  });
});
