/**
 * Unified RantAI Deployer (`rantai-deployer`): the sole internal process that
 * holds the Docker socket for LLMOps — handling both the 4 inference engines
 * (Ollama, vLLM, SGLang, Peregrine) AND Semantic Duo (System 1 / System 2).
 *
 * The Docker socket is root-equivalent on the host, so it is NEVER mounted into
 * `rantai-frontend` (which is reachable on the network with a shared password).
 * This small server runs from the same image in its own container, with no
 * published host port, and accepts only a narrow allowlisted API over the
 * internal network:
 *
 *   GET  /healthz         liveness, no token
 *
 *   -- Inference engines & host capacity --
 *   GET  /capacity        host RAM/CPU/disk + guardrails + 4 managed engines
 *   POST /engines/start   { engine }  (preflight guardrails enforced)
 *   POST /engines/stop    { engine }
 *   POST /engines/peregrine/bench          { source, ... }  CPU benchmark of a GGUF (peregrine bench --json), 202
 *   GET  /engines/peregrine/bench/status   latest benchmark status/result
 *   GET  /engines/asr/status               speech recognition engine (rantai-asr, vLLM serving Whisper)
 *   POST /engines/asr/deploy               { model, servedName?, gpuUtil?, hfToken? }, 202
 *   POST /engines/asr/stop                 stops it, keeps the container
 *   GET  /engines/tts/status               text-to-speech engine (rantai-tts, a small Python server on CPU)
 *   POST /engines/tts/deploy               { models: [{ model, servedName }], device?, threads?, hfToken? }, 202
 *   POST /engines/tts/stop                 stops it, keeps the container
 *   GET  /artifacts/finetune?tag=&quant=   stream a fine-tune's GGUF export (signed links are made by the frontend)
 *   GET  /models/trained/speech            fine-tuned speech models in the Transformer Lab volume (read-only scan, cached 30 s)
 *   GET  /models/trained/adapters          trained LoRA adapters in the Transformer Lab volume (same scan)
 *
 *   -- Semantic Duo (backward-compatible with older duo-deployer callers) --
 *   GET  /status          System 1 & System 2 status (duoPairStatus)
 *   POST /deploy          { role, baseModel, adapterPath?, maxModelLen? }
 *   POST /rollback        { role }
 *
 * Every other path is 404; every call except /healthz needs
 * `Authorization: Bearer $DEPLOYER_TOKEN` (or legacy `$DUO_DEPLOYER_TOKEN`).
 *
 * Entry point: src/deployer/main.ts, bundled into /app/deployer/deployer.cjs
 * (and /app/deployer/duo-deployer.cjs for backward compatibility).
 */
import { timingSafeEqual } from "node:crypto";
import http from "node:http";

import { DuoDeployError, duoPairStatus, parseDuoDeployRequest, rollbackDuoRole, startDuoDeploy } from "@/lib/duo-deploy";
import { controlEngine, DeployerError, getHostCapacity, parseEngineControlBody } from "@/lib/engine-deployer";
import { getGpuDeployStatus, startGpuEngineDeploy } from "@/lib/serve-gpu-deployer";
import { streamFineTuneExport } from "@/lib/serve-artifacts";
import { getPeregrineBenchStatus, startPeregrineBench } from "@/lib/serve-peregrine-bench";
import { getPeregrineDeployStatus, startPeregrineDeploy } from "@/lib/serve-peregrine-deployer";
import { getAsrDeployStatus, startAsrDeploy, stopAsr } from "@/lib/serve-speech-deployer";
import { getTtsDeployStatus, startTtsDeploy, stopTts } from "@/lib/serve-tts-deployer";
import { scanTrainedModels } from "@/lib/serve-trained-models";
import { inspectHealth, inspectRequest, parseInspectQuery, type ArtifactSource } from "@/lib/model-inspector-service";
import { InspectionError } from "@/lib/model-inspector";

const MAX_BODY = 16 * 1024;

export function tokenMatches(header: string | undefined, token: string): boolean {
  if (!token || !header?.startsWith("Bearer ")) return false;
  const a = Buffer.from(header.slice(7));
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

function send(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

function readJson(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new DeployerError("Body too large", 413));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "null"));
      } catch {
        reject(new DeployerError("Invalid JSON body", 400));
      }
    });
    req.on("error", reject);
  });
}

export function createDeployerServer(token: string): http.Server {
  return http.createServer(async (req, res) => {
    const path = (req.url ?? "").split("?")[0];
    if (req.method === "GET" && path === "/healthz") return send(res, 200, { ok: true });
    if (!tokenMatches(req.headers.authorization, token)) return send(res, 401, { error: "Unauthorized" });
    try {
      if (req.method === "GET" && path === "/models/inspect/health") {
        return send(res, 200, await inspectHealth());
      }
      if (req.method === "POST" && path === "/models/inspect") {
        const raw = await readJson(req);
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new InspectionError("INVALID_INPUT", 400);
        const body = raw as Record<string, unknown>;
        const validSource = (s: unknown): s is ArtifactSource => {
          if (!s || typeof s !== "object" || Array.isArray(s)) return false;
          const v = s as Record<string, unknown>;
          return (v.kind === "ollama" && typeof v.tag === "string") || (v.kind === "tl" && typeof v.relative === "string") || (v.kind === "hf" && typeof v.repo === "string");
        };
        if (!validSource(body.source) || (body.candidate !== undefined && !validSource(body.candidate)) || !body.query || typeof body.query !== "object" || Array.isArray(body.query)) throw new InspectionError("INVALID_INPUT", 400);
        const params = new URLSearchParams();
        for (const [k, v] of Object.entries(body.query)) { if (typeof v !== "string" && typeof v !== "number") throw new InspectionError("INVALID_INPUT", 400); params.set(k, String(v)); }
        return send(res, 200, await inspectRequest(body.source, parseInspectQuery(params), body.candidate as ArtifactSource | undefined));
      }
      // Unified inference engine + host capacity endpoints
      if (req.method === "GET" && path === "/capacity") {
        return send(res, 200, await getHostCapacity());
      }
      if (req.method === "POST" && path === "/engines/start") {
        const { engine } = parseEngineControlBody(await readJson(req));
        return send(res, 200, await controlEngine(engine, "start"));
      }
      if (req.method === "POST" && path === "/engines/stop") {
        const { engine } = parseEngineControlBody(await readJson(req));
        return send(res, 200, await controlEngine(engine, "stop"));
      }
      if (req.method === "GET" && path === "/engines/peregrine/status") {
        return send(res, 200, await getPeregrineDeployStatus());
      }
      if (req.method === "POST" && path === "/engines/peregrine/deploy") {
        return send(res, 202, await startPeregrineDeploy(await readJson(req)));
      }
      if (req.method === "GET" && path === "/engines/peregrine/bench/status") {
        return send(res, 200, getPeregrineBenchStatus());
      }
      if (req.method === "POST" && path === "/engines/peregrine/bench") {
        return send(res, 202, await startPeregrineBench(await readJson(req)));
      }
      if (req.method === "GET" && path === "/artifacts/finetune") {
        const q = new URL(req.url ?? "", "http://deployer").searchParams;
        return await streamFineTuneExport(q.get("tag") ?? "", q.get("quant") ?? "", req, res);
      }
      if (req.method === "GET" && path === "/models/trained/speech") {
        return send(res, 200, await scanTrainedModels("speech"));
      }
      if (req.method === "GET" && path === "/models/trained/adapters") {
        return send(res, 200, await scanTrainedModels("adapters"));
      }
      if (req.method === "GET" && path === "/engines/vllm/status") {
        return send(res, 200, await getGpuDeployStatus("vllm"));
      }
      if (req.method === "POST" && path === "/engines/vllm/deploy") {
        return send(res, 202, await startGpuEngineDeploy("vllm", await readJson(req)));
      }
      if (req.method === "GET" && path === "/engines/asr/status") {
        return send(res, 200, await getAsrDeployStatus());
      }
      if (req.method === "POST" && path === "/engines/asr/deploy") {
        return send(res, 202, await startAsrDeploy(await readJson(req)));
      }
      if (req.method === "POST" && path === "/engines/asr/stop") {
        return send(res, 200, await stopAsr());
      }
      if (req.method === "GET" && path === "/engines/tts/status") {
        return send(res, 200, await getTtsDeployStatus());
      }
      if (req.method === "POST" && path === "/engines/tts/deploy") {
        return send(res, 202, await startTtsDeploy(await readJson(req)));
      }
      if (req.method === "POST" && path === "/engines/tts/stop") {
        return send(res, 200, await stopTts());
      }
      if (req.method === "GET" && path === "/engines/sglang/status") {
        return send(res, 200, await getGpuDeployStatus("sglang"));
      }
      if (req.method === "POST" && path === "/engines/sglang/deploy") {
        return send(res, 202, await startGpuEngineDeploy("sglang", await readJson(req)));
      }

      // Semantic Duo endpoints (preserved verbatim)
      if (req.method === "GET" && path === "/status") return send(res, 200, await duoPairStatus());
      if (req.method === "POST" && path === "/deploy") return send(res, 202, startDuoDeploy(parseDuoDeployRequest(await readJson(req))));
      if (req.method === "POST" && path === "/rollback") {
        const role = (((await readJson(req)) ?? {}) as { role?: unknown }).role;
        if (role !== "s1" && role !== "s2") throw new DuoDeployError("`role` must be s1 or s2", 400);
        await rollbackDuoRole(role);
        return send(res, 200, { ok: true });
      }

      return send(res, 404, { error: "Not found" });
    } catch (err) {
      if (err instanceof InspectionError) return send(res, err.status, { error: err.code });
      if (err instanceof DeployerError) {
        return send(res, err.status, {
          error: err.message,
          ...(err.violations?.length ? { violations: err.violations } : {}),
        });
      }
      const status = err instanceof DuoDeployError ? err.status : 500;
      send(res, status, { error: err instanceof Error ? err.message : "Deployer operation failed" });
    }
  });
}
