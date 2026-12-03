import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { DeployerClientError, engineDeployerCall, engineDeployerConfigured } from "@/lib/deployer-client";
import type { PeregrineDeployStatus } from "@/lib/engine-deployer-types";
import { getHfToken } from "@/lib/settings-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Peregrine model switch / deploy status & trigger via `rantai-deployer`.
 *
 * GET  -> `{ configured, status: PeregrineDeployStatus | null }`
 * POST -> forwards `{ hfRepo, hfFile, alias, threads, ctx, slots, fileSizeBytes }`
 *         (plus server-side HF token when configured) to `rantai-deployer`, which
 *         enforces all guardrails synchronously before starting the async swap (202).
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
  const hfToken = (await getHfToken()) || undefined;
  const payload = {
    hfRepo: b.hfRepo,
    hfFile: b.hfFile,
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
