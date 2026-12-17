/**
 * Text out of a Word (.docx) file, with no dependency beyond fflate (which the repo already has).
 *
 * Only `word/document.xml` (and the small `[Content_Types].xml`) is ever inflated, and never past a hard
 * output cap, so a zip bomb cannot exhaust memory. Nothing is executed: macros, embedded objects and
 * scripts are not read at all. The OOXML is turned into Markdown-ish text: headings become `#`, list
 * paragraphs become `- `, tables become Markdown tables. Headers, footers, footnotes, comments and
 * text boxes outside the body are out of scope.
 *
 * The XML is read with a small tokenizer, not an XML parser: there are no DTDs or external entities to
 * expand, so there is nothing to attack through XML itself.
 */
import { strFromU8, unzipSync } from "fflate";

import { normalizeExtractedText } from "@/lib/chat-documents";

export class DocxError extends Error {
  constructor(
    msg: string,
    readonly code: "not-docx" | "macro" | "too-big" | "damaged",
  ) {
    super(msg);
    this.name = "DocxError";
  }
}

const MAX_DOCUMENT_XML = 50 * 1024 * 1024;
const MAX_CONTENT_TYPES = 1024 * 1024;

const isZip = (b: Uint8Array) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4;

/** Names of the entries, read from the central directory only (nothing is inflated). */
export function docxEntries(bytes: Uint8Array): string[] {
  const names: string[] = [];
  unzipSync(bytes, {
    filter: (f) => {
      names.push(f.name);
      return false;
    },
  });
  return names;
}

/**
 * One entry as text. The declared uncompressed size is checked BEFORE inflating, and fflate allocates
 * exactly that much, so memory is bounded by `maxOut` even if the header lies.
 */
function readEntry(bytes: Uint8Array, name: string, maxOut: number): string | null {
  let tooBig = false;
  const files = unzipSync(bytes, {
    filter: (f) => {
      if (f.name !== name) return false;
      if (f.originalSize > maxOut) {
        tooBig = true;
        return false;
      }
      return true;
    },
  });
  if (tooBig) throw new DocxError("The Word file is too large once unpacked", "too-big");
  const data = files[name];
  return data ? strFromU8(data) : null;
}

/** `"docx"` for a Word document, `"docm"` when macro-enabled, null when this is not a Word file. */
export function isWordprocessingDocx(bytes: Uint8Array): "docx" | "docm" | null {
  if (!isZip(bytes)) return null;
  try {
    if (!docxEntries(bytes).includes("word/document.xml")) return null;
    const types = readEntry(bytes, "[Content_Types].xml", MAX_CONTENT_TYPES);
    if (!types) return null;
    if (types.includes("ms-word.document.macroEnabled.main+xml")) return "docm";
    if (types.includes("wordprocessingml.document.main+xml")) return "docx";
    return null;
  } catch {
    return null;
  }
}

/** `word/document.xml` as text. Throws `DocxError("too-big")` past `maxOut` bytes, `"damaged"` when unreadable. */
export function readDocumentXml(bytes: Uint8Array, maxOut = MAX_DOCUMENT_XML): string {
  try {
    const xml = readEntry(bytes, "word/document.xml", maxOut);
    if (xml === null) throw new DocxError("word/document.xml is missing", "not-docx");
    return xml;
  } catch (e) {
    if (e instanceof DocxError) throw e;
    throw new DocxError("The Word file is damaged", "damaged");
  }
}

const ENTITY = /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g;

function decodeEntities(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(ENTITY, (_m, e: string) => {
    switch (e) {
      case "amp":
        return "&";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "quot":
        return '"';
      case "apos":
        return "'";
    }
    const cp = e[1] === "x" ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
    return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : "";
  });
}

const attr = (attrs: string, name: string): string | null => {
  const m = new RegExp(`${name}="([^"]*)"`).exec(attrs);
  return m ? m[1] : null;
};

const TOKEN = /<(\/?)([A-Za-z][\w.-]*:[A-Za-z][\w.-]*)\b([^>]*?)(\/?)>|([^<]+)/g;

type Para = { prefix: string; text: string; list: boolean };

/** OOXML body (`word/document.xml`) to Markdown-ish text. */
export function ooxmlToText(xml: string): string {
  const out: string[] = [];
  const paras: Para[] = [];
  let inT = false;
  let inPPr = false;
  let fallback = 0; // inside mc:Fallback: the same content is already in mc:Choice
  // Tables: only the outermost is tracked; a nested table is flattened into the text of its cell.
  let tblDepth = 0;
  let rows: string[][] = [];
  let row: string[] = [];
  let cell: string[] = [];

  const emitTable = () => {
    const width = Math.max(0, ...rows.map((r) => r.length));
    if (rows.length === 0 || width === 0) return;
    const fmt = (r: string[]) =>
      `| ${Array.from({ length: width }, (_, i) => (r[i] ?? "").replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ").trim()).join(" | ")} |`;
    out.push("");
    out.push(fmt(rows[0]));
    out.push(`| ${Array.from({ length: width }, () => "---").join(" | ")} |`);
    for (const r of rows.slice(1)) out.push(fmt(r));
    out.push("");
  };

  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(xml); m; m = TOKEN.exec(xml)) {
    const [, close, tag, attrs, selfClose, text] = m;
    if (text !== undefined) {
      if (inT && !fallback && paras.length > 0) paras[paras.length - 1].text += decodeEntities(text);
      continue;
    }
    const closing = close === "/";
    if (tag === "mc:Fallback") {
      if (closing) fallback = Math.max(0, fallback - 1);
      else if (!selfClose) fallback += 1;
      continue;
    }
    if (fallback) continue;
    const cur = paras[paras.length - 1];
    switch (tag) {
      case "w:p":
        if (closing) {
          const p = paras.pop();
          if (!p) break;
          if (tblDepth > 0) {
            const t = p.text.trim();
            if (t) cell.push(t);
          } else {
            const prefix = p.prefix || (p.list && p.text.trim() ? "- " : "");
            out.push(`${prefix}${p.text}`.trimEnd());
          }
        } else if (!selfClose) {
          paras.push({ prefix: "", text: "", list: false });
        } else if (tblDepth === 0) {
          out.push("");
        }
        break;
      case "w:pPr":
        inPPr = !closing && !selfClose;
        break;
      case "w:pStyle": {
        const v = attr(attrs, "w:val") ?? "";
        const h = /^heading\s*([1-6])$/i.exec(v);
        if (cur && h) cur.prefix = `${"#".repeat(Number(h[1]))} `;
        else if (cur && /^title$/i.test(v)) cur.prefix = "# ";
        break;
      }
      case "w:numPr":
        if (cur && !closing) cur.list = true;
        break;
      case "w:numId":
        if (cur && attr(attrs, "w:val") === "0") cur.list = false;
        break;
      case "w:t":
        inT = !closing && !selfClose;
        break;
      case "w:tab":
        if (!inPPr && cur && !closing) cur.text += "\t";
        break;
      case "w:br":
        if (cur && !closing && attr(attrs, "w:type") !== "page") cur.text += "\n";
        break;
      case "w:cr":
        if (cur && !closing) cur.text += "\n";
        break;
      case "w:noBreakHyphen":
        if (cur && !closing) cur.text += "-";
        break;
      case "w:tbl":
        if (!closing) {
          tblDepth += 1;
          if (tblDepth === 1) rows = [];
        } else if (tblDepth > 0) {
          tblDepth -= 1;
          if (tblDepth === 0) emitTable();
        }
        break;
      case "w:tr":
        if (tblDepth === 1) {
          if (!closing) row = [];
          else rows.push(row);
        }
        break;
      case "w:tc":
        if (tblDepth === 1) {
          if (!closing) cell = [];
          else row.push(cell.join(" "));
        }
        break;
    }
  }
  return normalizeExtractedText(out.join("\n"));
}
