// @vitest-environment node
import { Packer } from "docx";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { chatDocument, replyDocument } from "./export-docx";
import { parseMarkdown } from "./markdown-ast";

const created = new Date(2026, 11, 17, 14, 5);
const meta = { created, parse: parseMarkdown };

async function parts(doc: Awaited<ReturnType<typeof replyDocument>>) {
  const files = unzipSync(new Uint8Array(await Packer.toBuffer(doc)));
  const text = (name: string) => (files[name] ? strFromU8(files[name]) : "");
  return { files, doc: text("word/document.xml"), rels: text("word/_rels/document.xml.rels"), numbering: text("word/numbering.xml") };
}

describe("replyDocument", () => {
  it("maps headings, emphasis, lists, tables, code and links", async () => {
    const md = [
      "## Title",
      "",
      "**b** and _i_",
      "",
      "- a",
      "",
      "1. x",
      "",
      "| A | B |",
      "| - | - |",
      "| 1 | 2 |",
      "",
      "```py",
      "print(1)",
      "```",
      "",
      "[site](https://example.com)",
    ].join("\n");
    const p = await parts(await replyDocument(md, meta));
    expect(p.doc).toContain('w:pStyle w:val="Heading2"');
    expect(p.doc).toContain("<w:b/>");
    expect(p.doc).toContain("<w:i/>");
    expect(p.doc).toContain("<w:tbl>");
    expect(p.doc).toMatch(/Consolas[\s\S]*print\(1\)|print\(1\)[\s\S]*Consolas/);
    expect(p.doc).toContain("w:hyperlink");
    expect(p.rels).toContain('Target="https://example.com"');
    expect(p.doc).toContain("Exported from RantAI LLMOps Playground on");
  });

  it("drops links with unsafe schemes", async () => {
    const p = await parts(await replyDocument("[x](javascript:alert(1))", meta));
    expect(p.doc).not.toContain("w:hyperlink");
    for (const [name, data] of Object.entries(p.files)) expect(strFromU8(data), name).not.toContain("javascript:");
  });

  it("turns images into text and never embeds media", async () => {
    const p = await parts(await replyDocument("![logo](https://example.com/a.png)", meta));
    expect(p.doc).toContain("Image: logo (https://example.com/a.png)");
    expect(Object.keys(p.files).some((n) => n.startsWith("word/media/"))).toBe(false);
  });

  it("keeps raw HTML as escaped text", async () => {
    const p = await parts(await replyDocument("<script>alert(1)</script>", meta));
    expect(p.doc).not.toContain("<script>");
    expect(p.doc).toContain("&lt;script&gt;");
  });

  it("restarts numbering for every ordered list", async () => {
    const p = await parts(await replyDocument("1. a\n2. b\n\ntext\n\n1. c\n2. d", meta));
    const ids = [...p.doc.matchAll(/<w:numId w:val="(\d+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(2);
  });

  it("strips control characters", async () => {
    const p = await parts(await replyDocument("bell\u0007 here", meta));
    expect(p.doc).not.toContain("\u0007");
    expect(p.doc).toContain("bell here");
  });
});

describe("chatDocument", () => {
  it("has You and Assistant sections and a document placeholder without its text", async () => {
    const doc = await chatDocument(
      "Trip",
      [
        {
          role: "user",
          content: [
            { type: "document", document: { name: "a.pdf", kind: "pdf", pages: 2, pagesRead: 2, totalChars: 40, text: "SECRET BODY TEXT", sentChars: 16 } },
            { type: "text", text: "Summarise" },
          ],
        },
        { role: "assistant", content: "## Summary\n\nDone" },
      ],
      meta,
    );
    const p = await parts(doc);
    expect(p.doc).toContain(">You<");
    expect(p.doc).toContain(">Assistant<");
    expect(p.doc).toContain("[Document attached: a.pdf, PDF · 2 pages ·");
    expect(p.doc).not.toContain("SECRET BODY TEXT");
    expect(p.doc).toContain("Trip");
    // Labels are Heading 2 and the reply's own "## Summary" sits below them (Heading 4), not level with them.
    expect(p.doc).toMatch(/w:val="Heading2"[\s\S]*?>You</);
    expect(p.doc).toMatch(/w:val="Heading4"[\s\S]*?>Summary</);
    expect(p.doc).not.toContain('w:val="Heading3"');
  });
});
