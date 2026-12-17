/**
 * Word (.docx) export of a reply or of a whole chat, built in the browser with the `docx` package.
 *
 * `docx` is NEVER imported statically anywhere: every function here starts with `await import("docx")`,
 * so the package (about 0.5 MB) is only fetched when someone clicks Word. Nothing is sent to the server.
 *
 * The reply's Markdown is parsed with the same chain the screen uses (markdown-ast.ts) and mapped to
 * Word blocks. Images are never fetched (they become `Image: alt (url)`), raw HTML is never interpreted,
 * hyperlinks are limited to http, https and mailto, and every string is stripped of characters that are
 * invalid in XML 1.0, which would make Word ask to repair the file.
 */
import type {
  Blockquote,
  Code,
  Heading,
  List,
  ListItem,
  Paragraph as MdParagraph,
  PhrasingContent,
  Root,
  RootContent,
  Table as MdTableNode,
} from "mdast";

import { documentsOf, imagesOf, textOf, type MessageContent } from "@/lib/chat-content";
import { docMeta } from "@/lib/chat-documents";
import { stripInvalidXml } from "@/modules/playground/lib/export-xlsx";

type D = typeof import("docx");
type Block = import("docx").Paragraph | import("docx").Table;
type Run = import("docx").ParagraphChild;

/**
 * What the writers need besides the text. `parse` is the Markdown parser of markdown-ast.ts, handed in by the
 * caller (which already imports it) instead of imported here: reaching the parser from this lazily loaded
 * module as well made the bundler split the shared Markdown libraries and grew the Playground's first-load JS
 * by about 27 KB.
 */
export type DocxMeta = { created: Date; parse: (markdown: string) => Root };

export type ExportMessage = { role: "user" | "assistant" | "system"; content: MessageContent };

const GREY = "BFBFBF";
const SHADE = "F2F2F2";
const MONO = "Consolas";
const MAX_LEVEL = 8;
const SAFE_LINK = /^(https?:|mailto:)/i;

const clean = (s: string) => stripInvalidXml(s);

type Style = { bold?: boolean; italics?: boolean; strike?: boolean; style?: string };

type Ctx = {
  d: D;
  /** Next `instance` for an ordered list, so every list restarts at 1. */
  nextInstance: () => number;
  /** Blockquote depth. */
  quote: number;
  /** Levels added to every Markdown heading (a chat export nests replies under its You / Assistant labels). */
  headingShift: number;
};

function inline(nodes: PhrasingContent[], ctx: Ctx, st: Style = {}): Run[] {
  const { d } = ctx;
  const out: Run[] = [];
  for (const n of nodes) {
    switch (n.type) {
      case "text":
        out.push(new d.TextRun({ text: clean(n.value), ...st }));
        break;
      case "strong":
        out.push(...inline(n.children, ctx, { ...st, bold: true }));
        break;
      case "emphasis":
        out.push(...inline(n.children, ctx, { ...st, italics: true }));
        break;
      case "delete":
        out.push(...inline(n.children, ctx, { ...st, strike: true }));
        break;
      case "inlineCode":
        out.push(new d.TextRun({ text: clean(n.value), ...st, font: MONO, shading: { type: d.ShadingType.CLEAR, fill: SHADE, color: "auto" } }));
        break;
      case "break":
        out.push(new d.TextRun({ break: 1 }));
        break;
      case "link":
        if (SAFE_LINK.test(n.url)) {
          out.push(
            new d.ExternalHyperlink({
              link: n.url,
              children: inline(n.children, ctx, { ...st, style: "Hyperlink" }) as import("docx").ParagraphChild[],
            }),
          );
        } else {
          out.push(...inline(n.children, ctx, st));
        }
        break;
      case "image":
        out.push(new d.TextRun({ text: clean(`Image: ${n.alt ?? ""} (${n.url})`.replace("Image:  (", "Image: (")), ...st }));
        break;
      case "imageReference":
        out.push(new d.TextRun({ text: clean(`Image: ${n.alt ?? ""}`.trimEnd()), ...st }));
        break;
      case "html":
        out.push(new d.TextRun({ text: clean(n.value), ...st }));
        break;
      case "footnoteReference":
        break;
      case "linkReference":
        out.push(...inline(n.children, ctx, st));
        break;
      default:
        break;
    }
  }
  return out;
}

/** Paragraph options for the blockquote depth the block sits in. */
function quoteOpts(ctx: Ctx) {
  const { d } = ctx;
  return ctx.quote > 0
    ? {
        indent: { left: 720 * ctx.quote },
        border: { left: { style: d.BorderStyle.SINGLE, size: 12, color: GREY, space: 8 } },
      }
    : {};
}

function codeBlock(n: Code, ctx: Ctx): Block[] {
  const { d } = ctx;
  const lines = n.value.replace(/\t/g, "    ").split("\n");
  const out: Block[] = lines.map(
    (line) =>
      new d.Paragraph({
        spacing: { before: 0, after: 0 },
        shading: { type: d.ShadingType.CLEAR, fill: SHADE, color: "auto" },
        ...quoteOpts(ctx),
        children: [new d.TextRun({ text: clean(line), font: MONO, size: 20 })],
      }),
  );
  out.push(new d.Paragraph({ spacing: { before: 0, after: 120 }, children: [] }));
  return out;
}

function tableBlock(n: MdTableNode, ctx: Ctx): Block[] {
  const { d } = ctx;
  const width = Math.max(1, ...n.children.map((r) => r.children.length));
  const align = (i: number) => {
    const a = n.align?.[i];
    return a === "right" ? d.AlignmentType.RIGHT : a === "center" ? d.AlignmentType.CENTER : d.AlignmentType.LEFT;
  };
  const line = { style: d.BorderStyle.SINGLE, size: 4, color: GREY };
  const rows = n.children.map((row, r) => {
    const header = r === 0;
    return new d.TableRow({
      tableHeader: header,
      children: Array.from({ length: width }, (_, c) => {
        const cell = row.children[c];
        const runs = cell ? inline(cell.children, ctx, header ? { bold: true } : {}) : [];
        return new d.TableCell({
          shading: header ? { type: d.ShadingType.CLEAR, fill: SHADE, color: "auto" } : undefined,
          children: [new d.Paragraph({ alignment: align(c), children: runs })],
        });
      }),
    });
  });
  return [
    new d.Table({
      width: { size: 100, type: d.WidthType.PERCENTAGE },
      borders: { top: line, bottom: line, left: line, right: line, insideHorizontal: line, insideVertical: line },
      rows,
    }),
    new d.Paragraph({ spacing: { before: 0, after: 120 }, children: [] }),
  ];
}

function listBlock(n: List, ctx: Ctx, level: number): Block[] {
  const { d } = ctx;
  const lvl = Math.min(level, MAX_LEVEL);
  const instance = n.ordered ? ctx.nextInstance() : 0;
  const out: Block[] = [];
  const marker = (): { bullet: { level: number } } | { numbering: { reference: string; level: number; instance: number } } =>
    n.ordered ? { numbering: { reference: "ordered", level: lvl, instance } } : { bullet: { level: lvl } };
  for (const item of n.children as ListItem[]) {
    const prefix = item.checked === true ? "☑ " : item.checked === false ? "☐ " : "";
    let markerUsed = false;
    for (const child of item.children as RootContent[]) {
      if (child.type === "paragraph") {
        const runs = inline(child.children, ctx);
        if (!markerUsed) {
          out.push(new d.Paragraph({ ...marker(), children: prefix ? [new d.TextRun({ text: prefix }), ...runs] : runs }));
          markerUsed = true;
        } else {
          out.push(new d.Paragraph({ indent: { left: 360 * (lvl + 1) }, children: runs }));
        }
      } else if (child.type === "list") {
        if (!markerUsed) {
          out.push(new d.Paragraph({ ...marker(), children: prefix ? [new d.TextRun({ text: prefix })] : [] }));
          markerUsed = true;
        }
        out.push(...listBlock(child, ctx, lvl + 1));
      } else {
        if (!markerUsed) {
          out.push(new d.Paragraph({ ...marker(), children: prefix ? [new d.TextRun({ text: prefix })] : [] }));
          markerUsed = true;
        }
        out.push(...blocks([child], ctx, lvl + 1));
      }
    }
    if (!markerUsed) out.push(new d.Paragraph({ ...marker(), children: prefix ? [new d.TextRun({ text: prefix })] : [] }));
  }
  return out;
}

function blocks(nodes: RootContent[], ctx: Ctx, listLevel = 0): Block[] {
  const { d } = ctx;
  const out: Block[] = [];
  const headings = [d.HeadingLevel.HEADING_1, d.HeadingLevel.HEADING_2, d.HeadingLevel.HEADING_3, d.HeadingLevel.HEADING_4, d.HeadingLevel.HEADING_5, d.HeadingLevel.HEADING_6];
  for (const n of nodes) {
    switch (n.type) {
      case "heading":
        out.push(new d.Paragraph({ heading: headings[Math.min(6, (n as Heading).depth + ctx.headingShift) - 1], children: inline(n.children, ctx), ...quoteOpts(ctx) }));
        break;
      case "paragraph":
        out.push(new d.Paragraph({ children: inline((n as MdParagraph).children, ctx), ...quoteOpts(ctx), ...(listLevel > 0 ? { indent: { left: 360 * listLevel } } : {}) }));
        break;
      case "list":
        out.push(...listBlock(n as List, ctx, 0));
        break;
      case "code":
        out.push(...codeBlock(n as Code, ctx));
        break;
      case "blockquote":
        out.push(...blocks((n as Blockquote).children, { ...ctx, quote: ctx.quote + 1 }, listLevel));
        break;
      case "table":
        out.push(...tableBlock(n as MdTableNode, ctx));
        break;
      case "thematicBreak":
        out.push(new d.Paragraph({ border: { bottom: { style: d.BorderStyle.SINGLE, size: 6, color: GREY, space: 1 } }, children: [] }));
        break;
      case "html":
        out.push(new d.Paragraph({ children: [new d.TextRun({ text: clean(n.value) })] }));
        break;
      default:
        break; // definitions and footnotes are skipped
    }
  }
  return out;
}

function numberingConfig(d: D) {
  return {
    config: [
      {
        reference: "ordered",
        levels: Array.from({ length: MAX_LEVEL + 1 }, (_, level) => ({
          level,
          format: d.LevelFormat.DECIMAL,
          text: `%${level + 1}.`,
          alignment: d.AlignmentType.START,
          style: { paragraph: { indent: { left: 360 * (level + 1), hanging: 260 } } },
        })),
      },
    ],
  };
}

const makeCtx = (d: D, headingShift = 0): Ctx => {
  let instance = 0;
  return { d, quote: 0, headingShift, nextInstance: () => (instance += 1) };
};

function exportedLine(d: D, created: Date): import("docx").Paragraph {
  const when = created.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
  return new d.Paragraph({
    spacing: { after: 200 },
    children: [new d.TextRun({ text: `Exported from RantAI LLMOps Playground on ${when}`, size: 18, color: "7F7F7F" })],
  });
}

/** One reply as a Word document. */
export async function replyDocument(markdown: string, meta: DocxMeta): Promise<import("docx").Document> {
  const d = await import("docx");
  const ctx = makeCtx(d);
  return new d.Document({
    creator: "RantAI LLMOps",
    title: "Playground reply",
    numbering: numberingConfig(d),
    sections: [{ children: [exportedLine(d, meta.created), ...blocks(meta.parse(markdown).children, ctx)] }],
  });
}

/**
 * The whole chat: a You / Assistant section per message. Images and documents are placeholders (the
 * document text itself is not exported); assistant text is Markdown, user text is plain lines.
 */
export async function chatDocument(
  title: string,
  messages: ExportMessage[],
  meta: DocxMeta,
): Promise<import("docx").Document> {
  const d = await import("docx");
  // Title is Heading 1, the You / Assistant labels Heading 2, so a reply's own "#" starts at Heading 3.
  const ctx = makeCtx(d, 2);
  const children: Block[] = [
    new d.Paragraph({ heading: d.HeadingLevel.HEADING_1, children: [new d.TextRun({ text: clean(title) })] }),
    exportedLine(d, meta.created),
  ];
  const plain = (text: string) => text.split("\n").map((line) => new d.Paragraph({ children: [new d.TextRun({ text: clean(line) })] }));
  for (const m of messages) {
    const label = m.role === "user" ? "You" : m.role === "assistant" ? "Assistant" : "System";
    children.push(new d.Paragraph({ heading: d.HeadingLevel.HEADING_2, children: [new d.TextRun({ text: label })] }));
    for (const doc of documentsOf(m.content)) {
      children.push(new d.Paragraph({ children: [new d.TextRun({ text: clean(`[Document attached: ${doc.name}, ${docMeta(doc)}]`) })] }));
    }
    for (let i = 0; i < imagesOf(m.content).length; i++) {
      children.push(new d.Paragraph({ children: [new d.TextRun({ text: "[Image attached]" })] }));
    }
    const text = textOf(m.content);
    if (!text) continue;
    if (m.role === "assistant") children.push(...blocks(meta.parse(text).children, ctx));
    else children.push(...plain(text));
  }
  return new d.Document({
    creator: "RantAI LLMOps",
    title: clean(title),
    numbering: numberingConfig(d),
    sections: [{ children }],
  });
}

export async function toDocxBlob(doc: import("docx").Document): Promise<Blob> {
  const d = await import("docx");
  return d.Packer.toBlob(doc);
}
