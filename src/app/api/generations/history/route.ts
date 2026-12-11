import type { NextRequest } from "next/server";

import {
  GEN_HISTORY_MAX,
  addGenRun,
  clearGenHistory,
  deleteGenRun,
  importGenRuns,
  isValidGenHistoryId,
  listGenHistory,
  validateGenRun,
} from "@/lib/gen-history-store";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Request body cap (one run, or a batch of old browser-saved runs being imported). */
const MAX_BODY_BYTES = 4_000_000;

const tooLarge = () => Response.json({ error: "Request body too large" }, { status: 413 });

/** Saved output-comparison runs, newest first. */
export async function GET() {
  return Response.json({ entries: await listGenHistory() });
}

/**
 * Save a finished run: `{ baseLabel, ftLabel, rows }`.
 * Import old browser-saved runs (one-time migration): `{ entries: [...] }`.
 */
export async function POST(req: NextRequest) {
  if (DEMO_MODE) return demoWriteBlocked();

  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) return tooLarge();
  const text = await req.text();
  if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) return tooLarge();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return Response.json({ error: "Expected a JSON object" }, { status: 400 });
  }

  if ("entries" in body) {
    const list = (body as { entries: unknown }).entries;
    if (!Array.isArray(list) || list.length > GEN_HISTORY_MAX) {
      return Response.json({ error: `\`entries\` must be a list of at most ${GEN_HISTORY_MAX} runs` }, { status: 400 });
    }
    // Skip unreadable old entries rather than failing the whole import.
    const runs = list.map(validateGenRun).flatMap((r) => (r.ok ? [r.run] : []));
    try {
      return Response.json({ ok: true, imported: runs.length, entries: await importGenRuns(runs) });
    } catch (err) {
      console.error("[gen-history] import failed:", err);
      return Response.json({ error: "Failed to save the comparisons" }, { status: 500 });
    }
  }

  const v = validateGenRun(body);
  if (!v.ok) return Response.json({ error: v.error }, { status: 400 });
  try {
    const { entry, entries } = await addGenRun(v.run);
    return Response.json({ ok: true, entry, entries });
  } catch (err) {
    console.error("[gen-history] save failed:", err);
    return Response.json({ error: "Failed to save the comparison" }, { status: 500 });
  }
}

/** `?id=<id>` deletes one run; no `id` clears them all. */
export async function DELETE(req: NextRequest) {
  if (DEMO_MODE) return demoWriteBlocked();

  const id = req.nextUrl.searchParams.get("id");
  if (id !== null && !isValidGenHistoryId(id)) {
    return Response.json({ error: "Invalid id" }, { status: 400 });
  }
  try {
    const entries = id === null ? await clearGenHistory() : await deleteGenRun(id);
    return Response.json({ ok: true, entries });
  } catch (err) {
    console.error("[gen-history] delete failed:", err);
    return Response.json({ error: "Failed to delete" }, { status: 500 });
  }
}
