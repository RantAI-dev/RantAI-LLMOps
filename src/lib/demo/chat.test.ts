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

  it("acknowledges attached documents and quotes the first 200 characters of the first", () => {
    const text = "Line one.\nLine two. " + "z".repeat(400);
    const docs = [
      { name: "a.pdf", kind: "pdf" as const, pages: 2, pagesRead: 2, totalChars: text.length, text },
      { name: "b.txt", kind: "text" as const, pages: null, pagesRead: null, totalChars: 3, text: "abc" },
    ];
    const r = demoChatReply("q", docs);
    expect(r).toContain("You attached **a.pdf**, **b.txt** (PDF · 2 pages · 420 characters).");
    expect(r).toContain("> Line one. Line two. zzz");
    const quote = r.split("\n").find((l) => l.startsWith("> "))!;
    expect(quote.length - 2).toBeLessThanOrEqual(200);
    expect(r).not.toMatch(FORBIDDEN);
    expect(r).toContain("| Step"); // the rest of the sample is unchanged, so the table can still be exported
    expect(demoChatReply("q")).not.toContain("You attached");
  });
});
