/**
 * Pieces the two speech deployers (`serve-speech-deployer.ts` for rantai-asr and `serve-tts-deployer.ts` for
 * rantai-tts) share: model and name validation, the wait for a container to answer, and the log line that names a
 * failure. Runs inside `rantai-deployer`.
 */
import { dockerInspect } from "@/lib/docker-client";

export const HF_MODEL_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
/** A model a fine-tune saved under Transformer Lab (mounted read-only at /root/.transformerlab in the container). */
export const TL_MODEL_PATH_RE = /^\/root\/\.transformerlab\/orgs\/[A-Za-z0-9._-]+\/workspace\/experiments\/[A-Za-z0-9._-]+\/jobs\/[A-Za-z0-9-]+\/models\/[A-Za-z0-9._-]+$/;
export const SERVED_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function envMap(env: string[] | undefined): Map<string, string> {
  const m = new Map<string, string>();
  for (const e of env ?? []) {
    const i = e.indexOf("=");
    if (i > 0) m.set(e.slice(0, i), e.slice(i + 1));
  }
  return m;
}

/**
 * Poll `url` until it answers 2xx while watching the container: one that exited, died or is restarting fails the wait
 * at once. `what` completes the timeout message ("The speech engine did not answer <what> within 600s").
 */
export async function waitForHealth(
  containerName: string,
  url: string,
  timeoutMs: number,
  opts: { pollMs: number; what: string; engine?: string }
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const insp = await dockerInspect(containerName).catch(() => null);
    if (insp && insp.status === 200 && insp.json && typeof insp.json === "object") {
      const data = insp.json as { State?: { Status?: string; ExitCode?: number }; RestartCount?: number };
      const st = data.State;
      if (st?.Status === "exited" || st?.Status === "dead" || st?.Status === "restarting" || (data.RestartCount ?? 0) > 0) {
        return { ok: false, reason: `Container exited early (code ${st?.ExitCode ?? "?"})` };
      }
    }
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(3000), cache: "no-store" });
      if (res.ok) return { ok: true };
    } catch {
      /* still loading weights */
    }
    await new Promise((r) => setTimeout(r, opts.pollMs));
  }
  return { ok: false, reason: `The ${opts.engine ?? "speech engine"} did not answer ${opts.what} within ${Math.round(timeoutMs / 1000)}s` };
}

/** The first log line that names the real error, else the tail (the same selection the chat GPU deployer uses). */
export function errorLine(text: string): string {
  const lines = text
    .replace(/[\x00-\x08\x0b-\x1f]+/g, " ")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const err = lines.find((l) => /(?:ValueError|RuntimeError|OutOfMemory|CUDA error|No available memory|not supported|KeyError|ModuleNotFoundError|ImportError|OSError)/i.test(l));
  return (err || lines.slice(-6).join(" | ")).slice(0, 320);
}
