/**
 * The frontend side of the Duo routes on `rantai-deployer` (src/deployer/server.ts).
 * Reads DEPLOYER_URL / DEPLOYER_TOKEN or legacy DUO_DEPLOYER_URL / DUO_DEPLOYER_TOKEN.
 * Server-only.
 */
import { resolveDeployerConfig } from "@/lib/deployer-client";
import { DuoDeployError } from "@/lib/duo-deploy";

export function deployerConfigured(): boolean {
  return resolveDeployerConfig() !== null;
}

/** One call to the deployer; errors come back as DuoDeployError with the deployer's status and message. */
export async function deployerCall(path: "/status" | "/deploy" | "/rollback", body?: unknown): Promise<{ status: number; json: unknown }> {
  const cfg = resolveDeployerConfig();
  const base = cfg?.url ?? "";
  let res: Response;
  try {
    res = await fetch(base + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { Authorization: `Bearer ${cfg?.token ?? ""}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
      cache: "no-store",
    });
  } catch {
    throw new DuoDeployError("The Duo deployer is not reachable (DEPLOYER_URL / DUO_DEPLOYER_URL)", 502);
  }
  const json = (await res.json().catch(() => null)) as { error?: string } | null;
  if (res.status === 401) throw new DuoDeployError("The Duo deployer refused the token (DEPLOYER_TOKEN / DUO_DEPLOYER_TOKEN)", 502);
  if (!res.ok) throw new DuoDeployError(json?.error ?? `Duo deployer answered ${res.status}`, res.status);
  return { status: res.status, json };
}
