/**
 * The Markdown of a reply as a syntax tree, for the Word and Excel exports. It is the same parser chain
 * `ChatMarkdown` renders with (remark-parse + GFM + line breaks), so what is exported matches the screen.
 */
import type { Nodes, Root, Table } from "mdast";
import { toString } from "mdast-util-to-string";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

const processor = unified().use(remarkParse).use(remarkGfm).use(remarkBreaks);

export function parseMarkdown(md: string): Root {
  return processor.runSync(processor.parse(md)) as Root;
}

export type MdTable = {
  header: string[];
  rows: string[][];
  align: Array<"left" | "right" | "center" | null>;
};

function collectTables(node: Nodes, out: Table[]): void {
  if (node.type === "table") out.push(node);
  if ("children" in node) for (const child of node.children as Nodes[]) collectTables(child, out);
}

/** Every GFM table of the reply in document order, also those inside lists and quotes. Cell text is plain, trimmed. */
export function markdownTables(md: string): MdTable[] {
  if (!md.includes("|")) return []; // a GFM table needs a pipe: skip parsing most replies
  const found: Table[] = [];
  collectTables(parseMarkdown(md), found);
  return found.map((t) => {
    const [head, ...body] = t.children;
    const cells = (row: typeof head | undefined) => (row ? row.children.map((c) => toString(c).trim()) : []);
    return { header: cells(head), rows: body.map((r) => cells(r)), align: t.align ?? [] };
  });
}

export function hasMarkdownTable(md: string): boolean {
  return markdownTables(md).length > 0;
}
