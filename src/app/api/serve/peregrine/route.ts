import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { DeployerClientError, engineDeployerCall, engineDeployerConfigured } from "@/lib/deployer-client";
import type { PeregrineDeployStatus } from "@/lib/engine-deployer-types";
import { fetchTrainingJob, fineTuneTag } from "@/lib/finetune";
import { getHfToken } from "@/lib/settings-store";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Peregrine model switch / deploy status & trigger via `rantai-deployer`.
 *
 * GET  -> `{ configured, status: PeregrineDeployStatus | null }`
 * POST -> forwards `{ hfRepo, hfFile, alias, threads, ctx, slots, fileSizeBytes }`
 *         (plus server-side HF token when configured) to `rantai-deployer`, which
 *         enforces all guardrails synchronously before starting the async swap (202).
 *         With `{ fineTuneJobId }` instead of `hfRepo`/`hfFile`, serves the GGUF that fine-tune was
 *         exported to: the tag is resolved here from the TL job, the deployer finds the file.
 */
export async function GET(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (!engineDeployerConfigured()) {
    return Response.json({ configured: false, status: null });
  }
  try {
    const { json } = await engineDeployerCall<PeregrineDeployStatus>("/engines/peregrine/status", undefined, {
      timeoutMs: 10_000,
    });
    return Response.json({ configured: true, status: json });
  } catch (err) {
    return Response.json(
      {
        configured: true,
        status: null,
        error: err instanceof Error ? err.message : "Could not reach deployer",
      },
      { status: err instanceof DeployerClientError ? err.status : 502 }
    );
  }
}

export async function POST(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked((await import("@/lib/demo/deployer")).demoPeregrineStatus());
  if (!engineDeployerConfigured()) {
    return Response.json(
      { error: "Switching Peregrine models requires rantai-deployer (set DEPLOYER_URL and DEPLOYER_TOKEN)." },
      { status: 503 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return Response.json({ error: "Request body must be a JSON object" }, { status: 400 });
  }

  const b = body as Record<string, unknown>;
  let tagFields: { fineTuneTag: string } | null = null;
  if (b.fineTuneJobId !== undefined) {
    const id = typeof b.fineTuneJobId === "string" || typeof b.fineTuneJobId === "number" ? String(b.fineTuneJobId) : "";
    if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) {
      return Response.json({ error: "fineTuneJobId is invalid" }, { status: 400 });
    }
    const job = await fetchTrainingJob(id);
    if (!job) return Response.json({ error: `Fine-tune job ${id} not found` }, { status: 404 });
    if (!["COMPLETE", "COMPLETED"].includes(job.status.toUpperCase())) {
      return Response.json({ error: `Fine-tune job ${id} has not finished (${job.status})` }, { status: 409 });
    }
    if (job.kind) {
      return Response.json(
        { error: `A ${job.kind === "tts" ? "text-to-speech" : job.kind === "asr" ? "speech-recognition" : job.kind} fine-tune cannot be served on Peregrine; only text chat models can.` },
        { status: 422 }
      );
    }
    tagFields = { fineTuneTag: fineTuneTag(job.name, job.id) };
  }
  const hfToken = tagFields ? undefined : (await getHfToken()) || undefined;
  const payload = {
    ...(tagFields ?? { hfRepo: b.hfRepo, hfFile: b.hfFile }),
    alias: b.alias,
    threads: b.threads,
    ctx: b.ctx,
    slots: b.slots,
    fileSizeBytes: b.fileSizeBytes,
    ...(hfToken ? { hfToken } : {}),
  };

  try {
    const { status, json } = await engineDeployerCall<PeregrineDeployStatus>("/engines/peregrine/deploy", payload, {
      timeoutMs: 30_000,
    });
    return Response.json(json, { status });
  } catch (err) {
    if (err instanceof DeployerClientError) {
      return Response.json(
        { error: err.message, ...(err.violations?.length ? { violations: err.violations } : {}) },
        { status: err.status }
      );
    }
    return Response.json(
      { error: err instanceof Error ? err.message : "Peregrine deploy failed" },
      { status: 500 }
    );
  }
}
