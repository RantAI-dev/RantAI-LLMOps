import { describe, expect, it } from "vitest";

import type { ChatDocument } from "@/lib/chat-content";
import { documentBlock } from "@/lib/chat-documents";
import {
  ASSUMED_CONTEXT_TOKENS,
  charsPerToken,
  documentAttachError,
  estTokens,
  fitDocuments,
  outputReserve,
} from "@/modules/playground/lib/document-prep";
import { buildUserContent, contextOf } from "@/modules/playground/lib/image-prep";
import type { ChatMessage } from "@/modules/playground/types";

const doc = (len: number, name = "a.txt", word = "kata "): ChatDocument => {
  const text = word.repeat(Math.ceil(len / word.length)).slice(0, len);
  return { name, kind: "text", pages: null, pagesRead: null, totalChars: len, text };
};
const user = (content: ChatMessage["content"]): ChatMessage => ({ role: "user", content });
const withDocs = (text: string, ...docs: ChatDocument[]) => buildUserContent(text, [], docs);
/** Estimated tokens of everything the model would see. */
const estimate = (messages: ChatMessage[]) =>
  messages.reduce((n, m) => {
    const content = Array.isArray(m.content) ? m.content : [{ type: "text" as const, text: m.content }];
    return (
      n +
      content.reduce((k, p) => {
        if (p.type === "text") return k + estTokens(p.text);
        if (p.type === "document") return k + estTokens(p.document.text.slice(0, p.document.sentChars ?? p.document.text.length));
        return k;
      }, 0)
    );
  }, 0);

describe("documentAttachError", () => {
  it("names the problem in the exact words", () => {
    expect(documentAttachError({ name: "a.exe", size: 10 }, 0)).toBe(
      "This file type is not supported. Attach a PDF, Word (.docx), .txt or .md file.",
    );
    expect(documentAttachError({ name: "a.doc", size: 10 }, 0)).toBe(
      "Old Word files (.doc) are not supported. Save it as .docx or PDF and attach it again.",
    );
    expect(documentAttachError({ name: "a.docm", size: 10 }, 0)).toMatch(/Macro-enabled/);
    expect(documentAttachError({ name: "a.pdf", size: 10 }, 3)).toBe("You can attach at most 3 documents per message.");
    expect(documentAttachError({ name: "big.pdf", size: 11 * 1024 * 1024 }, 0)).toBe("big.pdf is larger than 10 MB.");
    expect(documentAttachError({ name: "ok.MD", size: 10 }, 2)).toBeNull();
  });
});

describe("token estimates", () => {
  it("uses 1.5 characters per token for CJK-heavy text and 3 for English", () => {
    expect(charsPerToken("こんにちは".repeat(100))).toBe(1.5);
    expect(charsPerToken("The quick brown fox ".repeat(50))).toBe(3);
    expect(estTokens("abc".repeat(10))).toBe(10);
  });
  it("reserves a quarter of the context, between 512 and 4096 tokens", () => {
    expect(outputReserve(1024)).toBe(512);
    expect(outputReserve(8192)).toBe(2048);
    expect(outputReserve(131072)).toBe(4096);
  });
});

describe("fitDocuments", () => {
  it("cuts a long document to fit the context and asks for the reserve as max_tokens", () => {
    const msgs = [user(withDocs("Summarise", doc(60_000)))];
    const fit = fitDocuments(msgs, 8192);
    const sentChars = fit.lastSent[0];
    expect(sentChars).toBeLessThan(60_000);
    expect(fit.maxTokens).toBe(2048);
    expect(estimate(fit.messages)).toBeLessThanOrEqual(8192 - 2048 - 256);
    const part = (fit.messages[0].content as Array<{ type: string; document?: ChatDocument }>)[0];
    expect(part.document?.sentChars).toBe(sentChars);
  });

  it("assumes 4096 tokens when the engine does not say", () => {
    const a = fitDocuments([user(withDocs("q", doc(60_000)))], undefined);
    const b = fitDocuments([user(withDocs("q", doc(60_000)))], 8192);
    expect(ASSUMED_CONTEXT_TOKENS).toBe(4096);
    expect(a.lastSent[0]).toBeLessThan(b.lastSent[0]);
    expect(a.maxTokens).toBe(1024);
  });

  it("keeps a small document whole", () => {
    const fit = fitDocuments([user(withDocs("q", doc(500)))], 8192);
    expect(fit.lastSent).toEqual([500]);
  });

  it("fills the newest message first and omits an older document when the budget runs out", () => {
    const msgs: ChatMessage[] = [
      user(withDocs("first", doc(60_000, "old.txt"))),
      { role: "assistant", content: "ok" },
      user(withDocs("second", doc(60_000, "new.txt"))),
    ];
    const fit = fitDocuments(msgs, 8192);
    expect(fit.lastSent[0]).toBeGreaterThan(10_000);
    const old = fit.messages[0].content as Array<{ type: string; text?: string }>;
    expect(old.some((p) => p.type === "text" && p.text === "[Earlier document omitted to fit the model's context: old.txt]")).toBe(true);
    expect(old.some((p) => p.type === "document")).toBe(false);
  });

  it("gives an older document what is left when there is room", () => {
    const msgs: ChatMessage[] = [
      user(withDocs("first", doc(3_000, "old.txt"))),
      { role: "assistant", content: "ok" },
      user(withDocs("second", doc(3_000, "new.txt"))),
    ];
    const fit = fitDocuments(msgs, 32_768);
    expect(fit.lastSent).toEqual([3_000]);
    const old = (fit.messages[0].content as Array<{ document?: ChatDocument }>)[0].document;
    expect(old?.sentChars).toBe(3_000);
  });

  it("shares the budget between several documents of the newest message", () => {
    const fit = fitDocuments([user(withDocs("q", doc(60_000, "a.txt"), doc(60_000, "b.txt"), doc(500, "tiny.txt")))], 8192);
    expect(fit.lastSent[2]).toBe(500);
    expect(Math.abs(fit.lastSent[0] - fit.lastSent[1])).toBeLessThanOrEqual(3);
    expect(estimate(fit.messages)).toBeLessThanOrEqual(8192 - 2048 - 256);
  });

  it("does not send a document beyond what an earlier turn already sent", () => {
    const earlier = { ...doc(20_000), sentChars: 4_000 };
    const fit = fitDocuments([user(withDocs("a", earlier)), { role: "assistant", content: "ok" }, user("again")], 131_072);
    expect(fit.messages[0].content).toEqual([{ type: "document", document: { ...earlier, sentChars: 4_000 } }, { type: "text", text: "a" }]);
  });

  it("returns the same messages and no max_tokens when there is no document", () => {
    const msgs: ChatMessage[] = [user("hi"), { role: "assistant", content: "yo" }];
    const fit = fitDocuments(msgs, 8192);
    expect(fit.messages).toBe(msgs);
    expect(fit.maxTokens).toBeNull();
    expect(fit.lastSent).toEqual([]);
  });

  it("the cut text is what the engine block carries", () => {
    const fit = fitDocuments([user(withDocs("q", doc(60_000)))], 8192);
    const part = (fit.messages[0].content as Array<{ document: ChatDocument }>)[0];
    expect(documentBlock(part.document)).toContain("characters of this document are included.]");
  });
});

describe("buildUserContent with documents / contextOf", () => {
  it("keeps plain text a string and orders parts document, text, image", () => {
    expect(buildUserContent("q", [], [])).toBe("q");
    const d = doc(10);
    expect(buildUserContent("q", [], [d])).toEqual([{ type: "document", document: d }, { type: "text", text: "q" }]);
    const ref = "/api/chat-images/" + "a".repeat(64);
    expect(buildUserContent("q", [ref], [d]).valueOf()).toEqual([
      { type: "document", document: d },
      { type: "text", text: "q" },
      { type: "image_url", image_url: { url: ref } },
    ]);
  });

  it("finds a model's context length, ignoring :latest", () => {
    const engines = [{ id: "ollama", models: [{ id: "m:latest", contextLength: 4096 }, { id: "n" }] }];
    expect(contextOf(engines, "ollama", "m")).toBe(4096);
    expect(contextOf(engines, "ollama", "n")).toBeUndefined();
    expect(contextOf(engines, "vllm", "m")).toBeUndefined();
  });
});
