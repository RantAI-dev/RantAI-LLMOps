"use client";

import { useCallback, useEffect, useState } from "react";

import type { EngineId } from "@/lib/engine-catalog";
import type {
  CapacityApiResponse,
  EngineControlAction,
  EngineControlResult,
  GuardrailViolation,
  HostCapacity,
} from "@/lib/engine-deployer-types";

export type ControlCallOutcome =
  | { ok: true; result: EngineControlResult }
  | { ok: false; error: string; violations?: GuardrailViolation[] };

const POLL_MS = 15_000;

/**
 * Live host capacity and managed engine controls backed by `rantai-deployer`
 * via `/api/serve/capacity` and `/api/serve/control`.
 */
export function useHostCapacity() {
  const [configured, setConfigured] = useState(false);
  const [reachable, setReachable] = useState(false);
  const [capacity, setCapacity] = useState<HostCapacity | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyEngine, setBusyEngine] = useState<EngineId | null>(null);

  const reload = useCallback(async () => {
    try {
      const res = await fetch("/api/serve/capacity", { cache: "no-store" });
      const data = (await res.json()) as CapacityApiResponse;
      setConfigured(Boolean(data.configured));
      setReachable(Boolean(data.reachable));
      setCapacity(data.capacity ?? null);
      setError(data.error ?? null);
    } catch {
      setReachable(false);
      setError("Could not load host capacity");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch on mount; state updates only after fetch resolves
    void reload();
    const timer = setInterval(() => {
      void reload();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [reload]);

  const controlEngine = useCallback(
    async (engine: EngineId, action: EngineControlAction): Promise<ControlCallOutcome> => {
      setBusyEngine(engine);
      try {
        const res = await fetch("/api/serve/control", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ engine, action }),
        });
        const data = (await res.json().catch(() => null)) as
          | (EngineControlResult & { error?: string; violations?: GuardrailViolation[] })
          | null;
        if (!res.ok || !data?.ok) {
          return {
            ok: false,
            error: data?.error ?? `Control request failed (${res.status})`,
            violations: data?.violations,
          };
        }
        setCapacity(data.capacity);
        setReachable(true);
        setError(null);
        return { ok: true, result: data };
      } catch {
        return { ok: false, error: "Network error while contacting deployer" };
      } finally {
        setBusyEngine(null);
      }
    },
    []
  );

  return {
    configured,
    reachable,
    capacity,
    error,
    loading,
    busyEngine,
    reload,
    controlEngine,
  };
}
