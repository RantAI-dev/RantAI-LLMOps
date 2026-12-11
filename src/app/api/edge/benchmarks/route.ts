import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { readJsonObject } from "@/lib/api-json";
import { BenchParseError, benchModelFile, parseBenchOutput, quantOfFile } from "@/lib/cpu-bench";
import { createPastedBench, deleteBenchmark, listBenchmarks } from "@/lib/cpu-bench-store";
import { getMachine } from "@/lib/edge-machine-store";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_PASTE = 256 * 1024;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** The CPU benchmark history, newest first. */
export async function GET(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  return Response.json({ benchmarks: await listBenchmarks() });
}

/**
 * Keep a result measured on another machine: `{ json, machineId, label?, file?, quant?, fileBytes?, hfRepo? }`
 * where `json` is what `peregrine bench --json` printed there (log lines around it are fine).
 */
export async function POST(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked();
  const b = await readJsonObject(req);
  if (b instanceof Response) return b;

  const text = typeof b.json === "string" ? b.json : b.json && typeof b.json === "object" ? JSON.stringify(b.json) : "";
  if (!text.trim()) return Response.json({ error: "Paste the JSON that `peregrine bench --json` printed." }, { status: 400 });
  if (text.length > MAX_PASTE) return Response.json({ error: "That is too long to be a benchmark result." }, { status: 413 });

  let parsed;
  try {
    parsed = parseBenchOutput(text);
  } catch (err) {
    if (err instanceof BenchParseError) return Response.json({ error: err.message }, { status: 422 });
    throw err;
  }

  const machineId = typeof b.machineId === "string" ? b.machineId : "";
  let machine;
  try {
    machine = machineId ? await getMachine(machineId) : null;
  } catch {
    machine = null;
  }
  if (!machine) return Response.json({ error: "Pick the edge machine this result was measured on." }, { status: 400 });

  const file = (typeof b.file === "string" && b.file.trim() ? b.file.trim() : benchModelFile(parsed.model)) ?? "";
  if (!file || file.length > 200) return Response.json({ error: "Name the model file (for example qwen3-1.7b-Q4_K_M.gguf): the output has no model path." }, { status: 400 });
  const quant = typeof b.quant === "string" && b.quant.trim() ? b.quant.trim().toUpperCase().slice(0, 20) : quantOfFile(file);
  const label = typeof b.label === "string" && b.label.trim() ? b.label.trim().slice(0, 120) : file.replace(/\.gguf$/i, "");
  const hfRepo = typeof b.hfRepo === "string" && REPO_RE.test(b.hfRepo.trim()) ? b.hfRepo.trim() : undefined;
  const fileBytes = typeof b.fileBytes === "number" && Number.isFinite(b.fileBytes) && b.fileBytes > 0 ? b.fileBytes : null;

  const rec = await createPastedBench({
    machine: { kind: "edge", machineId: machine.id, name: machine.name },
    model: { label, source: "pasted", ...(hfRepo ? { hfRepo } : {}), file, quant, fileBytes },
    result: {
      prefillTokS: parsed.prefillTokS,
      decodeTokS: parsed.decodeTokS,
      ttftMsApprox: parsed.ttftMsApprox,
      peakRamBytes: null,
      simdTier: parsed.simdTier,
      threads: parsed.threads,
      promptTokens: parsed.promptTokens ?? 0,
      tokens: parsed.tokens ?? 0,
    },
  });
  return Response.json({ benchmark: rec }, { status: 201 });
}

/** `?id=` removes one result. */
export async function DELETE(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked();
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) return Response.json({ error: "id is invalid" }, { status: 400 });
  await deleteBenchmark(id);
  return Response.json({ ok: true });
}
