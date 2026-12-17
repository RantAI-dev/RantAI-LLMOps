import { describe, expect, it } from "vitest";

import { demoChatReply } from "@/lib/demo/chat";

/** Same list as fixtures.test.ts: words that must never reach the public demo. */
const FORBIDDEN = /voice-ft-demo|vits_tts_model|demo-tts-01|voice-demo-150|buku-korpus|amal|rantai\.ai|kurikulum|c653fc81|b95ccad0|26f5f0fa|0a7acadf|6dcd6da9|e17c9a20|e2f4b881|56b5f6dc/i;

describe("demoChatReply", () => {
  it("is Markdown with a table, a bash fence and the question in italics", () => {
    const r = demoChatReply("hi");
    expect(r).toContain("| Step");
    expect(r).toContain("```bash");
    expect(r).toContain("_hi_");
    expect(r).not.toMatch(FORBIDDEN);
  });

  it("leaves the question line out when there is none", () => {
    const r = demoChatReply("");
    expect(r).not.toContain("You asked");
    expect(r).not.toMatch(FORBIDDEN);
  });
});
