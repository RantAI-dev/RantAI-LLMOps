import { DeployerClientError, engineDeployerCall, engineDeployerConfigured } from "@/lib/deployer-client";

/** What a locator found, and why it could not look (an empty `models` with an `error` is "could not look", not "none"). */
export type LocatedModels<T> = { models: T[]; error?: string };

/**
 * Find trained models on the Transformer Lab volume.
 *   1. With the RantAI deployer configured, ask it (it reads the volume read-only through a helper container).
 *   2. Without it and outside sidecar mode (local, docker exec or WSL development), use the old shell locator.
 *   3. In sidecar mode without a deployer there is no way to look: say so instead of returning an empty list.
 */
export async function locateTrained<T>(
  path: "/models/trained/speech" | "/models/trained/adapters",
  viaHostRunner: () => Promise<T[]>
): Promise<LocatedModels<T>> {
  if (engineDeployerConfigured()) {
    try {
      const { json } = await engineDeployerCall<{ models?: T[] }>(path, undefined, { timeoutMs: 70_000 });
      return { models: Array.isArray(json?.models) ? json.models : [] };
    } catch (err) {
      const message = err instanceof DeployerClientError || err instanceof Error ? err.message : "The deployer could not scan the Transformer Lab volume.";
      return { models: [], error: message };
    }
  }
  if ((process.env.HOST_RUNNER ?? "wsl") !== "sidecar") {
    try {
      return { models: await viaHostRunner() };
    } catch {
      return { models: [] };
    }
  }
  return { models: [], error: "Finding saved models needs rantai-deployer (DEPLOYER_URL)." };
}
