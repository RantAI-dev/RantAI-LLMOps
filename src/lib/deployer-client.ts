/**
 * Frontend (Next.js server-side) HTTP client for `rantai-deployer`
 * (src/deployer/server.ts).
 *
 * Reads DEPLOYER_URL / DEPLOYER_TOKEN first, falling back to the legacy
 * DUO_DEPLOYER_URL / DUO_DEPLOYER_TOKEN env vars so existing stacks keep
 * working without a forced config migration.
 */
import type { GuardrailViolation } from "@/lib/engine-deployer-types";

export class DeployerClientError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly violations?: GuardrailViolation[]
  ) {
    super(message);
  }
}

export function resolveDeployerConfig(): { url: string; token: string } | null {
  const url = (process.env.DEPLOYER_URL || process.env.DUO_DEPLOYER_URL || "").trim().replace(/\/+$/, "");
  const token = (process.env.DEPLOYER_TOKEN || process.env.DUO_DEPLOYER_TOKEN || "").trim();
  if (!url || !token) return null;
  return { url, token };
}

export function engineDeployerConfigured(): boolean {
  return resolveDeployerConfig() !== null;
}

export type DeployerPath =
  | "/capacity"
  | "/engines/start"
  | "/engines/stop"
  | "/engines/peregrine/status"
  | "/engines/peregrine/deploy"
  | "/engines/vllm/status"
  | "/engines/vllm/deploy"
  | "/engines/sglang/status"
  | "/engines/sglang/deploy";

export async function engineDeployerCall<T = unknown>(
  path: DeployerPath,
  body?: unknown,
  opts: { timeoutMs?: number } = {}
): Promise<{ status: number; json: T }> {
  const cfg = resolveDeployerConfig();
  if (!cfg) {
    throw new DeployerClientError("Deployer is not configured (set DEPLOYER_URL and DEPLOYER_TOKEN).", 503);
  }
  let res: Response;
  try {
    res = await fetch(cfg.url + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 45_000),
      cache: "no-store",
    });
  } catch {
    throw new DeployerClientError("The RantAI deployer is not reachable (DEPLOYER_URL).", 502);
  }
  const json = (await res.json().catch(() => null)) as { error?: string; violations?: GuardrailViolation[] } | null;
  if (res.status === 401) {
    throw new DeployerClientError("The RantAI deployer refused the token (DEPLOYER_TOKEN).", 502);
  }
  if (!res.ok) {
    throw new DeployerClientError(json?.error ?? `Deployer answered ${res.status}`, res.status, json?.violations);
  }
  return { status: res.status, json: json as T };
}
