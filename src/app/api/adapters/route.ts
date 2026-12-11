import { addToManifest, readManifest, removeFromManifest } from "@/lib/adapter-manifest-store";
import {
  attachAdapter,
  detachAdapter,
  ENGINE_LABEL,
  isLoraEngine,
  listEngineDiskAdapters,
  LORA_ENGINE_ERROR,
  refusesServedName,
  type LoraEngineId,
} from "@/lib/engine-lora";
import { listTrainedAdapters as listAvailable, type TrainedAdapter as Available } from "@/lib/trained-adapters";
import { engineUrlVar, listEngines, listOpenAIModels, resolveEngine } from "@/lib/inference-engines";
import { ADAPTER_NAME_RE, isSafeAdapterPath } from "@/lib/vllm-lora";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * LoRA adapter management for vLLM and SGLang (`engine` query/body field,
 * default vllm; src/lib/engine-lora.ts does the engine-specific calls).
 *
 * Both serve one base model and can hot-load LoRA adapters that the client then
 * routes to per request via the `model` field (base / ask / learn / practice …).
 * This route is the UI's control plane for that:
 *   GET  — the base, the adapters currently served, the trained (unmerged)
 *          adapters on disk that could be attached, and the desired-state
 *          manifest (Phase 2): which adapters are `remembered`, and which of
 *          those `drift` (remembered but not currently live — e.g. after a vLLM
 *          restart) so the UI can offer to reconcile.
 *   POST — attach ({action:"load",name,path}) or detach ({action:"unload",name})
 *          an adapter at runtime, proxied to vLLM's dynamic-LoRA API. A
 *          successful attach/detach also updates the manifest so the reconciler
 *          can restore runtime adapters after a restart.
 *
 * Requires the vLLM service to be launched with --enable-lora and
 * VLLM_ALLOW_RUNTIME_LORA_UPDATING=True (see docker-compose.portainer.yml). If it
 * wasn't, vLLM answers the load/unload endpoints with 404 — surfaced as an error.
 * SGLang needs --enable-lora (the managed container sets it when it starts with
 * at least one adapter).
 */

/** `engine` from the query (GET) or the body (POST); defaults to vLLM. */
function pickEngine(raw: unknown): LoraEngineId | null {
  if (raw === undefined || raw === null || raw === "") return "vllm";
  return isLoraEngine(raw) ? raw : null;
}

export async function GET(req: Request) {
  const id = pickEngine(new URL(req.url).searchParams.get("engine"));
  if (!id) return Response.json({ error: LORA_ENGINE_ERROR }, { status: 400 });
  const info = (await listEngines()).find((e) => e.id === id);
  if (!info?.configured) {
    return Response.json({
      engine: id,
      configured: false,
      reachable: false,
      base: null,
      served: [],
      available: [],
      remembered: [],
      drift: [],
    });
  }
  // Both engines list the base first, then each LoRA adapter (SGLang's info puts the base first).
  const ids = info.models.map((m) => m.id);
  // Desired state: which remembered adapters are missing from the live engine.
  // Computed from the models we already fetched — no extra engine call.
  const manifest = await readManifest(id);
  const live = new Set(ids);
  const drift = manifest.filter((a) => !live.has(a.name)).map((a) => a.name);
  let available: Available[] = [];
  if (info.available) {
    // An engine that can see its own adapters (SGLang's container) lists them; otherwise ask the backend runner.
    available = await listEngineDiskAdapters(id, info.v1BaseUrl);
    if (available.length === 0) available = await listAvailable();
  }
  return Response.json({
    engine: id,
    configured: true,
    reachable: info.available,
    base: ids[0] ?? null,
    // The REAL model behind the served-name alias (e.g. aisingapore/Gemma-SEA-LION-v4-4B-VL),
    // so the UI can show what's actually loaded + flag base-incompatible adapters.
    baseModel: info.baseModel ?? null,
    served: ids.slice(1),
    available,
    remembered: manifest.map((a) => a.name),
    drift,
  });
}

export async function POST(req: Request) {
  if (DEMO_MODE) return demoWriteBlocked();

  let body: { action?: string; name?: string; path?: string; engine?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }
  const id = pickEngine(body.engine);
  if (!id) return Response.json({ error: LORA_ENGINE_ERROR }, { status: 400 });
  const engine = resolveEngine(id);
  if (!engine.configured) {
    return Response.json(
      { error: `${ENGINE_LABEL[id]} isn't configured. Set ${engineUrlVar(id)}, then redeploy.` },
      { status: 400 }
    );
  }

  const name = (body.name ?? "").trim();
  if (!ADAPTER_NAME_RE.test(name)) {
    return Response.json(
      { error: "Adapter name must be 1–64 characters: letters, digits, dot, underscore, or hyphen." },
      { status: 400 }
    );
  }

  if (body.action === "load") {
    const path = (body.path ?? "").trim();
    if (!isSafeAdapterPath(path)) {
      return Response.json(
        { error: "Adapter path must be an absolute path under /root/.transformerlab (the adapter directory)." },
        { status: 400 }
      );
    }
    if (refusesServedName(id)) {
      // SGLang answers a duplicate load with an error, but a name that is already
      // served (or is the base) is easier to explain here.
      const served = await listOpenAIModels(engine.v1BaseUrl, engine.headers);
      if (served.some((m) => m.id === name)) {
        return Response.json({ error: `"${name}" is already served. Detach it first, or pick another name.` }, { status: 409 });
      }
    }
    const res = await attachAdapter(id, engine, name, path);
    if (!res.ok) return Response.json({ error: res.message }, { status: 502 });
    // Remember it so the reconciler can restore it after an engine restart.
    await addToManifest({ name, path }, id);
    return Response.json({ ok: true, message: res.message });
  }

  if (body.action === "unload") {
    const res = await detachAdapter(id, engine, name);
    if (!res.ok) return Response.json({ error: res.message }, { status: 502 });
    await removeFromManifest(name, id);
    return Response.json({ ok: true, message: res.message });
  }

  return Response.json({ error: 'action must be "load" or "unload".' }, { status: 400 });
}
