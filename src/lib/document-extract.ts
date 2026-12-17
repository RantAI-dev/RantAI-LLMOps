/**
 * Server only: text out of an uploaded PDF, Word (.docx), .txt or .md file, in memory. Nothing is
 * written to disk and nothing is executed (no macros, no scripts; pdf.js runs with eval off and only
 * its text layer is read).
 *
 * The kind is decided by what the bytes ARE (magic numbers), never by the declared MIME type or the
 * extension alone, so a renamed binary is refused.
 */
import {
  DOC_MESSAGES,
  docLimits,
  normalizeExtractedText,
  sanitizeDocName,
  type DocLimits,
} from "@/lib/chat-documents";
import type { ChatDocument, DocumentKind } from "@/lib/chat-content";
import { DocxError, isWordprocessingDocx, ooxmlToText, readDocumentXml } from "@/lib/docx-text";

export class DocumentError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 413 | 415 | 422,
  ) {
    super(message);
    this.name = "DocumentError";
  }
}

export type Extracted = Omit<ChatDocument, "sentChars">;

const TEXT_EXTENSIONS = [".txt", ".md", ".markdown"];

const extOf = (name: string) => {
  const i = name.lastIndexOf(".");
  return i < 0 ? "" : name.slice(i).toLowerCase();
};

function startsWith(bytes: Uint8Array, magic: number[]): boolean {
  return magic.every((b, i) => bytes[i] === b);
}

/** `%PDF-` within the first 1024 bytes (some producers put junk before the header). */
function isPdf(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, 1024);
  for (let i = 0; i + 5 <= head.length; i++) {
    if (head[i] === 0x25 && head[i + 1] === 0x50 && head[i + 2] === 0x44 && head[i + 3] === 0x46 && head[i + 4] === 0x2d) return true;
  }
  return false;
}

type Sniffed = { kind: DocumentKind; text?: string };

function classify(bytes: Uint8Array, fileName: string): Sniffed {
  const ext = extOf(fileName);
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0]) || ext === ".doc") throw new DocumentError(DOC_MESSAGES.oldDoc, 415);
  if (ext === ".docm") throw new DocumentError(DOC_MESSAGES.macro, 415);
  if (isPdf(bytes)) return { kind: "pdf" };
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    const word = isWordprocessingDocx(bytes);
    if (word === "docm") throw new DocumentError(DOC_MESSAGES.macro, 415);
    if (word === "docx") return { kind: "docx" };
    throw new DocumentError(DOC_MESSAGES.unsupported, 415);
  }
  if (TEXT_EXTENSIONS.includes(ext)) {
    if (bytes.indexOf(0) !== -1) throw new DocumentError(DOC_MESSAGES.unsupported, 415);
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^﻿/, "");
      return { kind: "text", text };
    } catch {
      throw new DocumentError(DOC_MESSAGES.notUtf8, 415);
    }
  }
  throw new DocumentError(DOC_MESSAGES.unsupported, 415);
}

/** What kind of document these bytes are. Throws a `DocumentError` (415) for anything else. */
export function sniffDocument(bytes: Uint8Array, fileName: string): DocumentKind {
  return classify(bytes, fileName).kind;
}

// At most two extractions at once per server process; the rest wait their turn (FIFO).
const MAX_CONCURRENT = 2;
let active = 0;
const waiting: Array<() => void> = [];

function acquire(): Promise<void> {
  if (active < MAX_CONCURRENT) {
    active += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => waiting.push(resolve));
}

function release(): void {
  const next = waiting.shift();
  if (next) next(); // the slot passes straight to the next in line
  else active -= 1;
}

async function withTimeout<T>(work: (stop: { stopped: boolean }) => Promise<T>, ms: number): Promise<T> {
  const stop = { stopped: false };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      stop.stopped = true;
      reject(new DocumentError(DOC_MESSAGES.timeout, 422));
    }, ms);
  });
  try {
    return await Promise.race([work(stop), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

type PdfPage = {
  getTextContent: () => Promise<{ items: Array<{ str?: string; hasEOL?: boolean }> }>;
  cleanup: () => void;
};
// pdf.js 5+ has no `pdf.destroy()`: the document is released through its loading task.
type PdfDoc = { numPages: number; getPage: (n: number) => Promise<PdfPage>; loadingTask: { destroy: () => Promise<void> } };

/** One page's text layer as lines. Items on the same line are separated by a space when neither side has one. */
function pageText(items: Array<{ str?: string; hasEOL?: boolean }>): string {
  let s = "";
  for (const it of items) {
    if (typeof it.str !== "string") continue; // marked-content markers carry no text
    if (s && !/\s$/.test(s) && it.str && !/^\s/.test(it.str)) s += " ";
    s += it.str;
    if (it.hasEOL) s += "\n";
  }
  return s;
}

async function extractPdf(bytes: Uint8Array, lim: DocLimits, stop: { stopped: boolean }): Promise<Extracted & { hasText: boolean }> {
  const { getDocumentProxy } = await import("unpdf");
  let pdf: PdfDoc | null = null;
  try {
    // pdf.js may take ownership of the buffer, so it gets its own copy. The bundled pdf.js (6.x) no longer
    // has the font-eval path that `isEvalSupported: false` used to close (CVE-2024-4367), so there is no such option.
    pdf = (await getDocumentProxy(new Uint8Array(bytes), {
      disableFontFace: true,
      useSystemFonts: false,
    })) as unknown as PdfDoc;
    const pages = pdf.numPages;
    const limit = Math.min(pages, lim.maxDocPages);
    const parts: string[] = [];
    let chars = 0;
    let hasText = false;
    let read = 0;
    for (let i = 1; i <= limit; i++) {
      if (stop.stopped) break;
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const text = pageText(content.items);
      page.cleanup();
      read = i;
      if (text.trim()) hasText = true;
      parts.push(`[Page ${i}]\n${text}`);
      chars += text.length;
      // Enough text for the stored cap many times over: stop early, and say so through `pagesRead`.
      if (chars > lim.maxDocChars * 4) break;
    }
    const all = normalizeExtractedText(parts.join("\n\n"));
    return { name: "", kind: "pdf", pages, pagesRead: read, totalChars: all.length, text: all, hasText };
  } catch (e) {
    if (e instanceof DocumentError) throw e;
    if ((e as { name?: string } | null)?.name === "PasswordException") throw new DocumentError(DOC_MESSAGES.password, 422);
    throw new DocumentError(DOC_MESSAGES.damaged, 422);
  } finally {
    if (pdf) await Promise.resolve(pdf.loadingTask.destroy()).catch(() => undefined);
  }
}

/** Cut to `max` characters, backing up to the last whitespace within the final 200 so no word is split. */
function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  if (/\s/.test(text[max]) || /\s/.test(text[max - 1] ?? "")) return text.slice(0, max).trimEnd();
  const floor = Math.max(0, max - 200);
  for (let i = max - 1; i > floor; i--) {
    if (/\s/.test(text[i])) return text.slice(0, i).trimEnd();
  }
  return text.slice(0, max);
}

export async function extractDocument(bytes: Uint8Array, fileName: string, limits: DocLimits = docLimits()): Promise<Extracted> {
  const sniffed = classify(bytes, fileName);
  const name = sanitizeDocName(fileName);
  await acquire();
  try {
    return await withTimeout(async (stop) => {
      let raw: string;
      let kind = sniffed.kind;
      let pages: number | null = null;
      let pagesRead: number | null = null;
      let hasText = true;
      if (kind === "pdf") {
        const r = await extractPdf(bytes, limits, stop);
        raw = r.text;
        pages = r.pages;
        pagesRead = r.pagesRead;
        hasText = r.hasText;
      } else if (kind === "docx") {
        try {
          raw = ooxmlToText(readDocumentXml(bytes));
        } catch (e) {
          if (e instanceof DocxError && e.code === "too-big") throw new DocumentError(DOC_MESSAGES.unpackedTooBig, 413);
          throw new DocumentError(DOC_MESSAGES.damaged, 422);
        }
      } else {
        raw = normalizeExtractedText(sniffed.text ?? "");
        kind = "text";
      }
      if (!hasText || raw.trim().length === 0) throw new DocumentError(DOC_MESSAGES.noText, 422);
      return {
        name,
        kind,
        pages,
        pagesRead,
        totalChars: raw.length,
        text: cutText(raw, limits.maxDocChars),
      } satisfies Extracted;
    }, limits.timeoutMs);
  } finally {
    release();
  }
}
