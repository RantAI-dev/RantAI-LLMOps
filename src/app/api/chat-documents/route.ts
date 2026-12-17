import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { DOC_MESSAGES, docLimits, tooLargeMessage } from "@/lib/chat-documents";
import { DocumentError, extractDocument } from "@/lib/document-extract";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Read the text of one attached document (PDF, Word .docx, .txt, .md) and answer
 * `{ document: { name, kind, pages, pagesRead, totalChars, text } }`. The Playground keeps that
 * extracted text inside the message; the file itself is never stored, so there is no file to serve,
 * nothing to prune, and the demo build behaves exactly like a real install.
 *
 * Body: multipart/form-data with the file in the `file` field.
 */
export async function POST(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;

  const lim = docLimits();
  const tooLarge = () => Response.json({ error: tooLargeMessage(lim.maxDocBytes) }, { status: 413 });
  // Refuse an oversized body before buffering it (multipart adds a little envelope).
  if (Number(req.headers.get("content-length") ?? 0) > lim.maxDocBytes + 64 * 1024) return tooLarge();

  const type = req.headers.get("content-type") ?? "";
  if (!type.startsWith("multipart/form-data")) {
    return Response.json({ error: DOC_MESSAGES.missingField }, { status: 400 });
  }
  let file: FormDataEntryValue | null;
  try {
    file = (await req.formData()).get("file");
  } catch {
    return Response.json({ error: DOC_MESSAGES.missingField }, { status: 400 });
  }
  if (!(file instanceof File)) return Response.json({ error: DOC_MESSAGES.missingField }, { status: 400 });
  if (file.size > lim.maxDocBytes) return tooLarge();

  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const document = await extractDocument(bytes, file.name, lim);
    return Response.json({ document }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof DocumentError) return Response.json({ error: err.message }, { status: err.status });
    console.error("[chat-documents] extraction failed:", err);
    return Response.json({ error: "Could not read the file" }, { status: 500 });
  }
}
