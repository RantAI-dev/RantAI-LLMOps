import { describe, expect, it } from "vitest";

import type { ChatDocument } from "@/lib/chat-content";
import {
  docLimits,
  docMeta,
  docSentNote,
  documentBlock,
  flattenDocuments,
  kindLabel,
  normalizeExtractedText,
  sanitizeDocName,
  tooLargeMessage,
} from "@/lib/chat-documents";

const doc = (over: Partial<ChatDocument> = {}): ChatDocument => ({
  name: "a.pdf",
  kind: "pdf",
  pages: 2,
  pagesRead: 2,
  totalChars: 30,
  text: "0123456789abcdefghij0123456789",
  ...over,
});
const part = (d: ChatDocument) => ({ type: "document" as const, document: d });

describe("sanitizeDocName", () => {
  it("drops the path and control characters", () => {
    expect(sanitizeDocName("../../etc/pa\u0000ss.pdf")).toBe("pass.pdf");
    expect(sanitizeDocName("C:\\Users\\me\\laporan.docx")).toBe("laporan.docx");
  });
  it("falls back to document and cuts to 120 characters", () => {
    expect(sanitizeDocName("")).toBe("document");
    expect(sanitizeDocName("///")).toBe("document");
    expect(sanitizeDocName("n".repeat(300))).toHaveLength(120);
  });
});

describe("normalizeExtractedText", () => {
  it("collapses CRLF, strips control characters and long blank runs", () => {
    expect(normalizeExtractedText("a\r\nb\u0007c\n\n\n\n\nd")).toBe("a\nbc\n\nd");
    expect(normalizeExtractedText("  x\ty  ")).toBe("x\ty");
  });
  it("normalises to NFC", () => {
    expect(normalizeExtractedText("e\u0301")).toBe("\u00e9");
  });
});

describe("docMeta and kindLabel", () => {
  it("formats what was read", () => {
    expect(docMeta(doc({ pages: 12, pagesRead: 12, totalChars: 30512 }))).toBe("PDF · 12 pages · 30,512 characters");
    expect(docMeta(doc({ pages: 1, pagesRead: 1, totalChars: 812 }))).toBe("PDF · 1 page · 812 characters");
    expect(docMeta(doc({ kind: "docx", pages: null, pagesRead: null, totalChars: 4210 }))).toBe("DOCX · 4,210 characters");
    expect(docMeta(doc({ kind: "text", pages: null, pagesRead: null, totalChars: 950 }))).toBe("Text · 950 characters");
    expect(kindLabel("text")).toBe("Text");
  });
});

describe("docSentNote", () => {
  it("says what was sent, then pages read, then what was kept, in that order", () => {
    expect(docSentNote(doc({ sentChars: 10 }))).toBe("Sent to the model: the first 10 of 30 characters.");
    expect(docSentNote(doc({ sentChars: 10, pages: 5, pagesRead: 2 }))).toBe("Sent to the model: the first 10 of 30 characters.");
    expect(docSentNote(doc({ pages: 5, pagesRead: 2 }))).toBe("Only the first 2 of 5 pages were read.");
    expect(docSentNote(doc({ totalChars: 31_000, text: "x".repeat(30) }))).toBe("Kept: the first 30 of 31,000 characters.");
    expect(docSentNote(doc({ sentChars: 30 }))).toBeNull();
    expect(docSentNote(doc())).toBeNull();
  });
});

describe("flattenDocuments", () => {
  it("makes one string: the document block first, then the question", () => {
    const out = flattenDocuments([part(doc({ sentChars: 10 })), { type: "text", text: "Q" }]);
    expect(typeof out).toBe("string");
    const s = out as string;
    expect(s.startsWith("[Document: a.pdf (PDF, 2 pages)]\n0123456789\n[End of document: a.pdf]")).toBe(true);
    expect(s).not.toContain("0123456789a");
    expect(s).toContain("[Only the first 10 of 30 characters of this document are included.]");
    expect(s.endsWith("\n\nQ")).toBe(true);
  });

  it("keeps an image part after the text block", () => {
    const image = { type: "image_url" as const, image_url: { url: "/api/chat-images/" + "a".repeat(64) } };
    const out = flattenDocuments([image, part(doc()), { type: "text", text: "Q" }]) as unknown[];
    expect(Array.isArray(out)).toBe(true);
    expect(out[0]).toMatchObject({ type: "text" });
    expect((out[0] as { text: string }).text).toContain("[Document: a.pdf");
    expect(out[1]).toEqual(image);
  });

  it("leaves a message without documents as it is, and joins several documents", () => {
    const plain = [{ type: "text" as const, text: "x" }];
    expect(flattenDocuments(plain)).toBe(plain);
    expect(flattenDocuments("hi")).toBe("hi");
    const two = flattenDocuments([part(doc({ name: "a.pdf" })), part(doc({ name: "b.txt", kind: "text", pages: null, pagesRead: null }))]) as string;
    expect(two).toContain("[End of document: a.pdf]\n\n[Document: b.txt (Text)]");
  });

  it("notes when pages were skipped", () => {
    expect(documentBlock(doc({ pages: 9, pagesRead: 4 }))).toContain("[Only the first 4 of 9 pages were read.]");
  });
});

describe("docLimits", () => {
  it("has defaults, reads env and ignores junk", () => {
    expect(docLimits({})).toEqual({
      maxDocBytes: 10 * 1024 * 1024,
      maxDocsPerMessage: 3,
      maxDocPages: 300,
      maxDocChars: 60_000,
      timeoutMs: 20_000,
    });
    expect(docLimits({ CHAT_MAX_DOC_CHARS: "50", CHAT_MAX_DOC_PAGES: "junk" })).toMatchObject({ maxDocChars: 50, maxDocPages: 300 });
  });
  it("caps a file at 4 MB in the demo build, and env can only lower it", () => {
    expect(docLimits({ NEXT_PUBLIC_DEMO_MODE: "true" }).maxDocBytes).toBe(4 * 1024 * 1024);
    expect(docLimits({ NEXT_PUBLIC_DEMO_MODE: "true", CHAT_MAX_DOC_BYTES: "1000" }).maxDocBytes).toBe(1000);
    expect(tooLargeMessage(4 * 1024 * 1024)).toBe("This file is larger than 4 MB.");
  });
});
