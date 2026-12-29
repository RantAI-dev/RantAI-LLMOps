/**
 * Frontend (Next.js server-side) HTTP client for `rantai-deployer`
 * (src/deployer/server.ts).
 *
 * Reads DEPLOYER_URL / DEPLOYER_TOKEN first, falling back to the legacy
 * DUO_DEPLOYER_URL / DUO_DEPLOYER_TOKEN env vars so existing stacks keep
 * working without a forced config migration.
 */
import { DEMO_MODE } from "@/lib/demo";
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
  // The online demo has no deployer: it answers from fixtures (src/lib/demo/deployer.ts), so the screens that need
  // one (capacity, speech engines, CPU benchmark) show a working system instead of "not configured".
  return DEMO_MODE || resolveDeployerConfig() !== null;
}

export type DeployerPath =
  | "/models/inspect"
  | "/models/inspect/health"
  | "/capacity"
  | "/engines/start"
  | "/engines/stop"
  | "/engines/peregrine/status"
  | "/engines/peregrine/deploy"
  | "/engines/peregrine/bench"
  | "/engines/peregrine/bench/status"
  | "/engines/vllm/status"
  | "/engines/vllm/deploy"
  | "/engines/sglang/status"
  | "/engines/sglang/deploy"
  | "/engines/asr/status"
  | "/engines/asr/deploy"
  | "/engines/asr/stop"
  | "/engines/tts/status"
  | "/engines/tts/deploy"
  | "/engines/tts/stop"
  | "/models/trained/speech"
  | "/models/trained/adapters";

export async function engineDeployerCall<T = unknown>(
  path: DeployerPath,
  body?: unknown,
  opts: { timeoutMs?: number } = {}
): Promise<{ status: number; json: T }> {
  if (DEMO_MODE) {
    // Reads come from fixtures. Every write is refused here as well as in its route: nothing in the demo starts,
    // stops or deploys anything.
    if (body !== undefined) return { status: 200, json: { ok: true, demo: true, note: "Demo: changes are not saved" } as T };
    const { demoDeployerGet } = await import("@/lib/demo/deployer");
    const fixture = demoDeployerGet(path);
    if (fixture === null) throw new DeployerClientError("Not available in the online demo.", 404);
    return { status: 200, json: fixture as T };
  }
  const cfg = resolveDeployerConfig();
  if (!cfg) {
    throw new DeployerClientError("Deployer is not configured (set DEPLOYER_URL and DEPLOYER_TOKEN).", 503);
  }
  let res: Response;
  try {
    const url =
      path === "/models/inspect" || path === "/models/inspect/health"
        ? process.env.MODEL_INSPECT_DEPLOYER_URL?.trim().replace(/\/+$/, "") || cfg.url
        : cfg.url;
    res = await fetch(url + path, {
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

/**
 * Open a fine-tune export as a byte stream from the deployer (GET /artifacts/finetune). The caller passes the
 * body on to its own response; the JSON-only `engineDeployerCall` is not used because a model file is far too
 * big to read into memory. Throws DeployerClientError when the deployer refuses (404 no such export, 409 busy).
 */
export async function deployerExportStream(tag: string, quant: string, signal?: AbortSignal): Promise<Response> {
  const cfg = resolveDeployerConfig();
  if (!cfg) throw new DeployerClientError("Deployer is not configured (set DEPLOYER_URL and DEPLOYER_TOKEN).", 503);
  let res: Response;
  try {
    res = await fetch(`${cfg.url}/artifacts/finetune?${new URLSearchParams({ tag, quant }).toString()}`, {
      headers: { Authorization: `Bearer ${cfg.token}` },
      signal,
      cache: "no-store",
    });
  } catch {
    throw new DeployerClientError("The RantAI deployer is not reachable (DEPLOYER_URL).", 502);
  }
  if (res.status === 401) throw new DeployerClientError("The RantAI deployer refused the token (DEPLOYER_TOKEN).", 502);
  if (!res.ok) {
    const json = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new DeployerClientError(json?.error ?? `Deployer answered ${res.status}`, res.status);
  }
  return res;
}
