// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import { docLimits, DOC_MESSAGES } from "@/lib/chat-documents";
import { DOCM_MAIN_TYPE, DOCX_SAMPLE_BODY, makeDocx, makePdf } from "@/lib/doc-test-helpers";
import { DocumentError, extractDocument, sniffDocument } from "@/lib/document-extract";

const bytes = (s: string) => new TextEncoder().encode(s);
const lim = (env: Record<string, string> = {}) => docLimits(env);

async function failure(p: Promise<unknown>): Promise<DocumentError> {
  try {
    await p;
  } catch (e) {
    return e as DocumentError;
  }
  throw new Error("expected a DocumentError");
}

describe("extractDocument: PDF (real unpdf)", () => {
  it("reads every page with [Page n] markers", async () => {
    const d = await extractDocument(makePdf(["LoRA adapts a model.", "Page two talks about evaluation."]), "r.pdf", lim());
    expect(d.kind).toBe("pdf");
    expect(d.pages).toBe(2);
    expect(d.pagesRead).toBe(2);
    expect(d.text).toContain("[Page 1]");
    expect(d.text).toContain("LoRA adapts a model.");
    expect(d.text).toContain("[Page 2]");
    expect(d.text).toContain("Page two talks about evaluation.");
    expect(d.totalChars).toBe(d.text.length);
    expect(d.name).toBe("r.pdf");
  });

  it("stops at the page limit and says how many pages it read", async () => {
    const d = await extractDocument(makePdf(["one", "two"]), "r.pdf", lim({ CHAT_MAX_DOC_PAGES: "1" }));
    expect(d.pagesRead).toBe(1);
    expect(d.pages).toBe(2);
    expect(d.text).not.toContain("two");
  });

  it("keeps at most the character cap, without splitting a word", async () => {
    const long = Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ");
    const d = await extractDocument(makePdf([long]), "r.pdf", lim({ CHAT_MAX_DOC_CHARS: "50" }));
    expect(d.text.length).toBeLessThanOrEqual(50);
    expect(d.totalChars).toBeGreaterThan(50);
    const lastWord = d.text.split(/\s+/).pop()!;
    expect(long.split(" ")).toContain(lastWord);
  });

  it("refuses a PDF with no text layer", async () => {
    const e = await failure(extractDocument(makePdf(["", ""], { noText: true }), "scan.pdf", lim()));
    expect(e.status).toBe(422);
    expect(e.message).toBe(DOC_MESSAGES.noText);
  });
});

describe("extractDocument: docx and text", () => {
  it("reads a Word file as Markdown-ish text", async () => {
    const d = await extractDocument(makeDocx(DOCX_SAMPLE_BODY), "report.docx", lim());
    expect(d).toMatchObject({ kind: "docx", pages: null, pagesRead: null });
    expect(d.text).toContain("# Quarterly report");
    expect(d.text).toContain("| Ana | 91 |");
    expect(d.text).not.toContain("REMOVED");
  });

  it("strips the BOM of a UTF-8 text file", async () => {
    const d = await extractDocument(new Uint8Array([0xef, 0xbb, 0xbf, ...bytes("halo dunia")]), "a.txt", lim());
    expect(d.kind).toBe("text");
    expect(d.text).toBe("halo dunia");
  });
});

describe("sniffDocument", () => {
  it("refuses by content, with specific messages", async () => {
    const mz = bytes("MZ\u0090\u0000 fake exe");
    expect((await failure(extractDocument(mz, "a.pdf", lim()))).message).toBe(DOC_MESSAGES.unsupported);
    expect((await failure(extractDocument(mz, "a.pdf", lim()))).status).toBe(415);
    const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 1, 2, 3]);
    expect((await failure(extractDocument(ole, "a.doc", lim()))).message).toBe(DOC_MESSAGES.oldDoc);
    const docm = makeDocx(DOCX_SAMPLE_BODY, { contentType: DOCM_MAIN_TYPE });
    expect((await failure(extractDocument(docm, "a.docm", lim()))).message).toBe(DOC_MESSAGES.macro);
    // Macro-enabled content under a .docx name is caught by the content type, not the name.
    expect((await failure(extractDocument(docm, "a.docx", lim()))).message).toBe(DOC_MESSAGES.macro);
    const nul = new Uint8Array([0x61, 0x00, 0x62]);
    expect((await failure(extractDocument(nul, "a.md", lim()))).status).toBe(415);
    const latin1 = new Uint8Array([0x63, 0x61, 0x66, 0xe9]);
    expect((await failure(extractDocument(latin1, "a.txt", lim()))).message).toBe(DOC_MESSAGES.notUtf8);
  });

  it("decides the kind from the bytes, not the name", () => {
    expect(sniffDocument(makePdf(["x"]), "notes.txt")).toBe("pdf");
    expect(sniffDocument(makeDocx("<w:p/>"), "notes.bin")).toBe("docx");
    expect(sniffDocument(bytes("# hi"), "a.markdown")).toBe("text");
  });
});

describe("extractDocument: failures from the PDF reader", () => {
  afterEach(() => {
    vi.doUnmock("unpdf");
    vi.resetModules();
  });

  async function withMockedUnpdf(getDocumentProxy: (...a: unknown[]) => unknown) {
    vi.resetModules();
    vi.doMock("unpdf", () => ({ getDocumentProxy }));
    return await import("@/lib/document-extract");
  }
  const pdf = () => makePdf(["x"]);

  it("answers the password message for a PasswordException", async () => {
    const m = await withMockedUnpdf(async () => {
      throw Object.assign(new Error("No password given"), { name: "PasswordException" });
    });
    const e = await failure(m.extractDocument(pdf(), "p.pdf", lim()));
    expect(e.status).toBe(422);
    expect(e.message).toBe(DOC_MESSAGES.password);
  });

  it("answers the damaged message for any other reader error", async () => {
    const m = await withMockedUnpdf(async () => {
      throw new Error("InvalidPDFException");
    });
    expect((await failure(m.extractDocument(pdf(), "p.pdf", lim()))).message).toBe(DOC_MESSAGES.damaged);
  });

  it("destroys the PDF after a successful read", async () => {
    const destroy = vi.fn(async () => {});
    const m = await withMockedUnpdf(async () => ({
      numPages: 1,
      getPage: async () => ({ getTextContent: async () => ({ items: [{ str: "hello", hasEOL: true }] }), cleanup: () => {} }),
      loadingTask: { destroy },
    }));
    const d = await m.extractDocument(pdf(), "p.pdf", lim());
    expect(d.text).toContain("hello");
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("times out when the reader never answers", async () => {
    const m = await withMockedUnpdf(() => new Promise(() => {}));
    const e = await failure(m.extractDocument(pdf(), "p.pdf", lim({ CHAT_DOC_TIMEOUT_MS: "10" })));
    expect(e.status).toBe(422);
    expect(e.message).toBe(DOC_MESSAGES.timeout);
  });

  it("runs at most two extractions at once and queues the rest", async () => {
    let running = 0;
    let peak = 0;
    const m = await withMockedUnpdf(async () => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 30));
      return {
        numPages: 1,
        getPage: async () => ({ getTextContent: async () => ({ items: [{ str: "t" }] }), cleanup: () => {} }),
        loadingTask: {
          destroy: async () => {
            running -= 1;
          },
        },
      };
    });
    const all = await Promise.all([1, 2, 3, 4].map((i) => m.extractDocument(pdf(), `p${i}.pdf`, lim())));
    expect(all).toHaveLength(4);
    expect(peak).toBe(2);
  });
});
