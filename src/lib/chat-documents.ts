/**
 * Documents attached to a Playground message (PDF, Word .docx, .txt, .md): the pure rules shared by
 * the browser and the server. Nothing here touches Node or browser APIs.
 *
 * The file is read once by `POST /api/chat-documents` (`document-extract.ts`) and only its extracted
 * text is kept, inside a `{type:"document"}` content part. `/api/chat` turns that part into a plain
 * text block before the request reaches an engine, so no engine needs to know about documents.
 */
import type { ChatDocument, DocumentKind, MessageContent } from "@/lib/chat-content";

export type DocLimits = {
  /** One file, in bytes. */
  maxDocBytes: number;
  maxDocsPerMessage: number;
  /** PDF pages read. */
  maxDocPages: number;
  /** Characters of text kept per document. */
  maxDocChars: number;
  /** Extraction time limit, ms. */
  timeoutMs: number;
};

const MB = 1024 * 1024;
/** The demo build runs on Vercel, whose request body limit is 4.5 MB. */
const DEMO_MAX_DOC_BYTES = 4 * MB;

function intEnv(v: string | undefined, fallback: number): number {
  const n = Number.parseInt(v ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Limits, tunable with env on the server. The browser calls `docLimits({})` and so gets the defaults
 * (the server holds the real values and enforces them). The demo cap is read from the literal
 * `process.env.NEXT_PUBLIC_DEMO_MODE` so it is inlined in the browser bundle too; env can only lower it.
 */
export function docLimits(env: Record<string, string | undefined> = process.env): DocLimits {
  const demo = env.NEXT_PUBLIC_DEMO_MODE === "true" || process.env.NEXT_PUBLIC_DEMO_MODE === "true";
  const bytes = intEnv(env.CHAT_MAX_DOC_BYTES, 10 * MB);
  return {
    maxDocBytes: demo ? Math.min(bytes, DEMO_MAX_DOC_BYTES) : bytes,
    maxDocsPerMessage: intEnv(env.CHAT_MAX_DOCS_PER_MESSAGE, 3),
    maxDocPages: intEnv(env.CHAT_MAX_DOC_PAGES, 300),
    maxDocChars: intEnv(env.CHAT_MAX_DOC_CHARS, 60_000),
    timeoutMs: intEnv(env.CHAT_DOC_TIMEOUT_MS, 20_000),
  };
}

export const DOC_EXTENSIONS = [".pdf", ".docx", ".txt", ".md", ".markdown"] as const;
export const DOC_ACCEPT =
  ".pdf,.docx,.txt,.md,.markdown,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown";

/** Exact user-facing messages, shared by the server and the browser checks. */
export const DOC_MESSAGES = {
  unsupported: "This file type is not supported. Attach a PDF, Word (.docx), .txt or .md file.",
  oldDoc: "Old Word files (.doc) are not supported. Save it as .docx or PDF and attach it again.",
  macro: "Macro-enabled Word files (.docm) are not accepted. Save it as .docx and attach it again.",
  notUtf8: "This text file is not UTF-8. Save it as UTF-8 and attach it again.",
  unpackedTooBig: "This Word file is too large once unpacked.",
  password: "This PDF is password-protected. Remove the password and attach it again.",
  noText: "No text was found in this file. Scanned PDFs need OCR, which is not supported here.",
  timeout: "Reading this file took too long. Try a smaller file.",
  damaged: "This file could not be read. It may be damaged.",
  missingField: "multipart field `file` is required",
} as const;

/** `This file is larger than 10 MB.` (a partial MB is shown with one decimal). */
export function tooLargeMessage(maxBytes: number): string {
  const mb = maxBytes / MB;
  return `This file is larger than ${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB.`;
}

/** A name safe to show and store: no path, no control characters, at most 120 characters. */
export function sanitizeDocName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? "";
  const clean = base.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, "").trim();
  return clean.slice(0, 120).trim() || "document";
}

/** NFC, `\n` line ends, no C0 controls except tab and newline, at most one blank line in a row. */
export function normalizeExtractedText(s: string): string {
  return (
    s
      .normalize("NFC")
      .replace(/\r\n?/g, "\n")
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}

export function kindLabel(k: DocumentKind): "PDF" | "DOCX" | "Text" {
  return k === "pdf" ? "PDF" : k === "docx" ? "DOCX" : "Text";
}

const fmt = (n: number) => n.toLocaleString("en-US");
const pagesWord = (n: number) => `${fmt(n)} ${n === 1 ? "page" : "pages"}`;

/** `PDF · 12 pages · 30,512 characters`, `DOCX · 4,210 characters`, `Text · 950 characters`. */
export function docMeta(d: ChatDocument): string {
  const parts: string[] = [kindLabel(d.kind)];
  if (d.kind === "pdf" && d.pages != null) parts.push(pagesWord(d.pages));
  parts.push(`${fmt(d.totalChars)} ${d.totalChars === 1 ? "character" : "characters"}`);
  return parts.join(" · ");
}

/** One line saying what was cut, or null when nothing was. Characters and pages only, never tokens. */
export function docSentNote(d: ChatDocument): string | null {
  if (d.sentChars !== undefined && d.sentChars < d.totalChars) {
    return `Sent to the model: the first ${fmt(d.sentChars)} of ${fmt(d.totalChars)} characters.`;
  }
  if (d.pages != null && d.pagesRead != null && d.pagesRead < d.pages) {
    return `Only the first ${fmt(d.pagesRead)} of ${fmt(d.pages)} pages were read.`;
  }
  if (d.sentChars === undefined && d.text.length < d.totalChars) {
    return `Kept: the first ${fmt(d.text.length)} of ${fmt(d.totalChars)} characters.`;
  }
  return null;
}

/** What the model sees for one document (D7). `sentChars` cuts the stored text. */
export function documentBlock(d: ChatDocument): string {
  const sent = Math.min(d.sentChars ?? d.text.length, d.text.length);
  const kind = d.kind === "pdf" && d.pages != null ? `PDF, ${pagesWord(d.pages)}` : kindLabel(d.kind);
  const lines = [`[Document: ${d.name} (${kind})]`, d.text.slice(0, sent), `[End of document: ${d.name}]`];
  if (sent < d.totalChars) {
    lines.push(`[Only the first ${fmt(sent)} of ${fmt(d.totalChars)} characters of this document are included.]`);
  }
  if (d.pages != null && d.pagesRead != null && d.pagesRead < d.pages) {
    lines.push(`[Only the first ${fmt(d.pagesRead)} of ${fmt(d.pages)} pages were read.]`);
  }
  return lines.join("\n");
}

/**
 * Server: every document part becomes a text block placed before the message's own text. A message
 * without images becomes one string; with images it stays an array (text block first, images after).
 * A message with no documents is returned as it is.
 */
export function flattenDocuments(c: MessageContent): MessageContent {
  if (!Array.isArray(c) || !c.some((p) => p.type === "document")) return c;
  const blocks: string[] = [];
  const texts: string[] = [];
  const images: Exclude<MessageContent, string> = [];
  for (const p of c) {
    if (p.type === "document") blocks.push(documentBlock(p.document));
    else if (p.type === "text") texts.push(p.text);
    else images.push(p);
  }
  const user = texts.filter((t) => t.length > 0).join("\n");
  const text = [...blocks, ...(user ? [user] : [])].join("\n\n");
  return images.length === 0 ? text : [{ type: "text", text }, ...images];
}
