import { readFile } from "node:fs/promises";
import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { DEMO_MODE } from "@/lib/demo";
import { engineDeployerCall, engineDeployerConfigured } from "@/lib/deployer-client";
import { ENGINES } from "@/lib/engine-catalog";
import type { HostCapacity } from "@/lib/engine-deployer-types";
import { listEngines } from "@/lib/inference-engines";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export type InspectorHealth = {
  ok: boolean;
  volumes: { tl: boolean; ollama: boolean; hf: boolean };
  dockerSocketMounted: boolean;
};

export type SwapStatus = {
  totalBytes: number;
  freeBytes: number;
  usedRatio: number;
  warning: boolean;
} | null;

async function readLinuxSwap(): Promise<SwapStatus> {
  if (process.platform !== "linux") return null;
  try {
    const raw = await readFile("/proc/meminfo", "utf8");
    const parseKb = (key: string): number | null => {
      const m = new RegExp(`^${key}:\\s+(\\d+)\\s+kB`, "m").exec(raw);
      return m ? Number(m[1]) * 1024 : null;
    };
    const totalBytes = parseKb("SwapTotal");
    const freeBytes = parseKb("SwapFree");
    if (!totalBytes || freeBytes === null) return null;
    const usedRatio = Math.max(0, Math.min(1, (totalBytes - freeBytes) / totalBytes));
    return { totalBytes, freeBytes, usedRatio, warning: usedRatio >= 0.85 };
  } catch {
    return null;
  }
}

/**
 * Read-only Linux/Docker diagnostics and engine capability matrix for Settings.
 * Never returns credentials, env values, or host filesystem paths.
 */
export async function GET(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;

  const deployerConfigured = engineDeployerConfigured();
  const [engines, capacity, inspector, swap] = await Promise.all([
    listEngines().catch(() => []),
    !DEMO_MODE && deployerConfigured
      ? engineDeployerCall<HostCapacity>("/capacity", undefined, { timeoutMs: 10_000 })
          .then((r) => r.json)
          .catch(() => null)
      : Promise.resolve(null),
    !DEMO_MODE && deployerConfigured
      ? engineDeployerCall<InspectorHealth>("/models/inspect/health", undefined, { timeoutMs: 8_000 })
          .then((r) => r.json)
          .catch(() => null)
      : Promise.resolve(null),
    DEMO_MODE ? Promise.resolve(null) : readLinuxSwap(),
  ]);

  return Response.json(
    {
      ts: Date.now(),
      runtime: {
        platform: process.platform,
        arch: process.arch,
        nodeVersion: process.version,
        demoMode: DEMO_MODE,
        deployerConfigured,
        dedicatedInspectorUrl: Boolean(process.env.MODEL_INSPECT_DEPLOYER_URL?.trim()),
      },
      swap,
      capacity: capacity
        ? {
            memory: capacity.memory,
            cpu: capacity.cpu,
            disk: capacity.disk,
            guardrails: capacity.guardrails,
          }
        : null,
      inspector,
      engines: engines.map((e) => ({
        id: e.id,
        label: ENGINES[e.id].label,
        configured: e.configured,
        available: e.available,
        loaded: e.loaded,
        modelCount: e.models.length,
        capabilities: ENGINES[e.id].capabilities,
      })),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
