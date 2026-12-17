/**
 * Document attachments in the Playground, browser side: which files may be attached, reading one
 * through `/api/chat-documents`, and fitting the documents of a request into the model's context.
 *
 * The fitting is an estimate and is deliberately conservative. It is never shown as a token count:
 * the UI talks only about characters, which are measured exactly.
 */
import { textOf, type ChatDocument, type ContentPart } from "@/lib/chat-content";
import { DOC_EXTENSIONS, DOC_MESSAGES, docLimits } from "@/lib/chat-documents";
import type { ChatMessage } from "@/modules/playground/types";

/** Context window to assume when the engine does not report one (the Ollama default and our deployer's default). */
export const ASSUMED_CONTEXT_TOKENS = 4096;
/** Tokens left for the chat template and role markers. */
const TEMPLATE_MARGIN = 256;
/** A document always gets at least this many characters, even in a tiny context. */
const MIN_DOC_CHARS = 1000;

/** Browser-side limits: the defaults. The server holds the real (env-tunable) ones and enforces them. */
export const clientDocLimits = () => docLimits({});

const extOf = (name: string) => {
  const i = name.lastIndexOf(".");
  return i < 0 ? "" : name.slice(i).toLowerCase();
};

const mbOf = (bytes: number) => {
  const mb = bytes / 1024 / 1024;
  return Number.isInteger(mb) ? String(mb) : mb.toFixed(1);
};

/** Why a file cannot be attached (null = fine). `count` is how many documents are already attached. */
export function documentAttachError(file: { name: string; size: number }, count: number): string | null {
  const lim = clientDocLimits();
  const ext = extOf(file.name);
  if (ext === ".doc") return DOC_MESSAGES.oldDoc;
  if (ext === ".docm") return DOC_MESSAGES.macro;
  if (!(DOC_EXTENSIONS as readonly string[]).includes(ext)) return DOC_MESSAGES.unsupported;
  if (count >= lim.maxDocsPerMessage) return `You can attach at most ${lim.maxDocsPerMessage} documents per message.`;
  if (file.size > lim.maxDocBytes) return `${file.name} is larger than ${mbOf(lim.maxDocBytes)} MB.`;
  return null;
}

/** Characters per token: 3 is conservative for Latin text; CJK, Thai and Hangul need about 1.5. */
export function charsPerToken(text: string): number {
  if (text.length === 0) return 3;
  const sample = text.length > 20_000 ? text.slice(0, 20_000) : text;
  let wide = 0;
  for (const ch of sample) {
    const c = ch.codePointAt(0) ?? 0;
    if (
      (c >= 0x3040 && c <= 0x30ff) || // kana
      (c >= 0x3400 && c <= 0x9fff) || // CJK ideographs
      (c >= 0xf900 && c <= 0xfaff) ||
      (c >= 0xac00 && c <= 0xd7af) || // Hangul
      (c >= 0x0e00 && c <= 0x0e7f) || // Thai
      (c >= 0x20000 && c <= 0x2fa1f)
    ) {
      wide += 1;
    }
  }
  return wide / [...sample].length > 0.3 ? 1.5 : 3;
}

export function estTokens(text: string): number {
  return Math.ceil(text.length / charsPerToken(text));
}

/** Tokens kept free for the reply: a quarter of the context, between 512 and 4096. */
export function outputReserve(ctx: number): number {
  return Math.min(4096, Math.max(512, Math.floor(ctx / 4)));
}

const omissionNote = (name: string): ContentPart => ({
  type: "text",
  text: `[Earlier document omitted to fit the model's context: ${name}]`,
});

type Slot = { msg: number; part: number; doc: ChatDocument; cpt: number; cost: number };

/**
 * Fit the documents of a request into the model's context (D6). The newest message's documents are
 * filled first, sharing the budget fairly; older ones follow, newest first, and one with no budget left
 * becomes a one-line omission note. Every kept document part gets `sentChars`.
 *
 * Returns the request messages, the `sentChars` of the LAST message's documents (to write back into the
 * saved chat), and the `max_tokens` to ask for (null when no document is in the request).
 */
export function fitDocuments(
  messages: ChatMessage[],
  contextTokens: number | undefined,
): { messages: ChatMessage[]; lastSent: number[]; maxTokens: number | null } {
  const slots: Slot[] = [];
  messages.forEach((m, msg) => {
    if (!Array.isArray(m.content)) return;
    m.content.forEach((p, part) => {
      if (p.type !== "document") return;
      const doc = p.document;
      const len = Math.min(doc.sentChars ?? doc.text.length, doc.text.length);
      const cpt = charsPerToken(doc.text.slice(0, len));
      slots.push({ msg, part, doc, cpt, cost: Math.ceil(len / cpt) });
    });
  });
  if (slots.length === 0) return { messages, lastSent: [], maxTokens: null };

  const ctx = contextTokens && contextTokens > 0 ? contextTokens : ASSUMED_CONTEXT_TOKENS;
  const reserve = outputReserve(ctx);
  const plain = messages.reduce((n, m) => n + estTokens(textOf(m.content)), 0);
  let remaining = ctx - reserve - TEMPLATE_MARGIN - plain;

  const last = messages.length - 1;
  const sent = new Map<Slot, number | null>(); // null = omitted
  const lengthOf = (s: Slot) => Math.min(s.doc.sentChars ?? s.doc.text.length, s.doc.text.length);

  // The newest message: fair shares, smallest document first, so a short one is never starved by a long one.
  const newest = slots.filter((s) => s.msg === last).sort((a, b) => a.cost - b.cost);
  newest.forEach((s, i) => {
    const share = Math.max(0, remaining) / (newest.length - i);
    const tokens = Math.min(s.cost, share);
    const chars = Math.max(Math.min(MIN_DOC_CHARS, lengthOf(s)), Math.min(lengthOf(s), Math.floor(tokens * s.cpt)));
    sent.set(s, chars);
    remaining -= Math.ceil(chars / s.cpt);
  });
  // Older messages, newest first.
  for (const s of slots.filter((x) => x.msg !== last).reverse()) {
    if (remaining <= 0) {
      sent.set(s, null);
      continue;
    }
    const chars = Math.min(lengthOf(s), Math.floor(remaining * s.cpt));
    sent.set(s, chars);
    remaining -= Math.ceil(chars / s.cpt);
  }

  const out = messages.map((m, msg) => {
    if (!Array.isArray(m.content) || !slots.some((s) => s.msg === msg)) return m;
    const content = m.content.map((p, part): ContentPart => {
      const slot = slots.find((s) => s.msg === msg && s.part === part);
      if (!slot) return p;
      const chars = sent.get(slot);
      return chars == null ? omissionNote(slot.doc.name) : { type: "document", document: { ...slot.doc, sentChars: chars } };
    });
    return { ...m, content };
  });
  const lastSent = slots.filter((s) => s.msg === last).map((s) => sent.get(s) as number);
  return { messages: out, lastSent, maxTokens: reserve };
}

/** Read one file on the server; resolves to the extracted document or throws with the server's message. */
export async function extractChatDocument(file: File, signal?: AbortSignal): Promise<ChatDocument> {
  const form = new FormData();
  form.set("file", file, file.name);
  const res = await fetch("/api/chat-documents", { method: "POST", body: form, signal });
  const data = (await res.json().catch(() => ({}))) as { document?: ChatDocument; error?: string };
  if (!res.ok || !data.document) throw new Error(data.error || `Upload failed (${res.status})`);
  return data.document;
}
