"use client";

import { useState } from "react";

import { DEFAULT_ENGINE, ENGINES, type EngineId } from "@/lib/engine-catalog";
import { useEngines, type EngineInfo } from "@/modules/serve/hooks/use-engines";

/**
 * Engine + served-model pick for the text evals (grounding, classification). Ollama is the default; any
 * other reachable engine (vLLM, SGLang, Peregrine) can be scored the same way.
 */
export function useEvalEngineModel(): {
  engines: EngineInfo[];
  loading: boolean;
  engine: EngineInfo | undefined;
  model: string;
  setEngine: (id: string) => void;
  setModel: (id: string) => void;
} {
  const { engines, loading } = useEngines();
  const [engineSel, setEngineSel] = useState("");
  const [modelSel, setModelSel] = useState("");
  // The picks fall back to the first sensible value until a person chooses one.
  const usable = engines.filter((e) => e.configured && e.available);
  const engine = usable.find((e) => e.id === engineSel) ?? usable.find((e) => e.id === DEFAULT_ENGINE) ?? usable[0];
  const models = engine?.models ?? [];
  const model = models.find((m) => m.id === modelSel)?.id ?? models[0]?.id ?? "";
  return {
    engines: usable,
    loading,
    engine,
    model,
    setEngine: (id) => {
      setEngineSel(id);
      setModelSel("");
    },
    setModel: setModelSel,
  };
}

export function EngineModelFields({ pick }: { pick: ReturnType<typeof useEvalEngineModel> }) {
  const { engines, loading, engine, model } = pick;
  const models = engine?.models ?? [];
  return (
    <>
      <label className="block">
        <span className="mb-1 block text-[13px] font-medium text-ink">Engine</span>
        <select
          value={engine?.id ?? ""}
          onChange={(e) => pick.setEngine(e.target.value)}
          className="h-9 w-full rounded-md border border-input bg-background px-2 text-[13px]"
        >
          {loading ? <option value="">Loading…</option> : null}
          {!loading && engines.length === 0 ? <option value="">No engine is reachable</option> : null}
          {engines.map((e) => (
            <option key={e.id} value={e.id}>
              {e.label}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="mb-1 block text-[13px] font-medium text-ink">Model (served)</span>
        <select
          value={model}
          onChange={(e) => pick.setModel(e.target.value)}
          className="h-9 w-full rounded-md border border-input bg-background px-2 text-[13px]"
        >
          {models.length === 0 ? <option value="">{engine ? `No model served by ${engine.label}` : "—"}</option> : null}
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
              {m.parent ? ` (adapter of ${m.parent})` : ""}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

/** " · Peregrine" after a run's model, for runs that did not use the default engine. */
export function engineSuffix(engine: EngineId | undefined): string {
  if (!engine || engine === DEFAULT_ENGINE) return "";
  return ` · ${ENGINES[engine]?.label ?? engine}`;
}
