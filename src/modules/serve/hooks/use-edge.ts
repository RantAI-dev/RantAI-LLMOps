"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { PeregrineBenchStatus } from "@/lib/cpu-bench";
import type { PeregrineDeployStatus } from "@/lib/engine-deployer-types";
import type { EdgeMachinePublic } from "@/lib/edge-machine-store";
import type { BenchRow } from "@/modules/serve/lib/edge-view";

const POLL_MS = 2000;
const PROBE_PARALLEL = 8;

/** The benchmark history (newest first). */
export function useBenchmarks() {
  const [benchmarks, setBenchmarks] = useState<BenchRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const res = await fetch("/api/edge/benchmarks", { cache: "no-store" });
      const data = (await res.json().catch(() => null)) as { benchmarks?: BenchRow[]; error?: string } | null;
      if (!res.ok || !data?.benchmarks) throw new Error(data?.error ?? `Could not load benchmarks (${res.status})`);
      setBenchmarks(data.benchmarks);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load benchmarks");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch on mount; state updates only after fetch resolves
    void reload();
  }, [reload]);

  return { benchmarks, loading, error, reload };
}

/** The deployer's benchmark status, polled every 2 s while one is running. `onSaved` fires when a result was kept. */
export function useBenchRun(onSaved: () => void) {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [status, setStatus] = useState<PeregrineBenchStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lastSaved = useRef<string | null>(null);
  const savedCb = useRef(onSaved);
  useEffect(() => {
    savedCb.current = onSaved;
  }, [onSaved]);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/serve/peregrine/bench", { cache: "no-store" });
      const data = (await res.json().catch(() => null)) as { configured?: boolean; status?: PeregrineBenchStatus | null; savedId?: string | null; error?: string } | null;
      setConfigured(data?.configured !== false);
      setStatus(data?.status ?? null);
      setError(res.ok ? null : (data?.error ?? `Could not read the benchmark status (${res.status})`));
      if (data?.savedId && data.savedId !== lastSaved.current) {
        lastSaved.current = data.savedId;
        savedCb.current();
      }
    } catch {
      setError("Could not read the benchmark status");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch on mount; state updates only after fetch resolves
    void refresh();
  }, [refresh]);

  const active = status?.phase === "downloading" || status?.phase === "copying" || status?.phase === "running";
  useEffect(() => {
    if (!active) return;
    const t = setTimeout(() => void refresh(), POLL_MS);
    return () => clearTimeout(t);
  }, [active, status, refresh]);

  return { configured, status, error, active, refresh, setStatus };
}

/** What Peregrine runs now (thread count, image, served file), for the dialogs' defaults. */
export function usePeregrineCurrent() {
  const [current, setCurrent] = useState<PeregrineDeployStatus["current"] | null>(null);
  useEffect(() => {
    let alive = true;
    fetch("/api/serve/peregrine", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { status?: PeregrineDeployStatus | null } | null) => {
        if (alive) setCurrent(d?.status?.current ?? null);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return current;
}

/** The registered machines, probed when the tab opens (up to 8 at a time) and on demand. */
export function useEdgeMachines() {
  const [machines, setMachines] = useState<EdgeMachinePublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [probing, setProbing] = useState<ReadonlySet<string>>(new Set());

  const probeOne = useCallback(async (id: string) => {
    setProbing((s) => new Set(s).add(id));
    try {
      const res = await fetch(`/api/edge/machines/${encodeURIComponent(id)}/probe`, { method: "POST" });
      const data = (await res.json().catch(() => null)) as { machine?: EdgeMachinePublic } | null;
      if (data?.machine) setMachines((list) => list.map((m) => (m.id === id ? data.machine! : m)));
    } catch {
      /* the card keeps its last probe */
    } finally {
      setProbing((s) => {
        const next = new Set(s);
        next.delete(id);
        return next;
      });
    }
  }, []);

  const probeAll = useCallback(
    async (ids: string[]) => {
      const queue = [...ids];
      const worker = async () => {
        for (let id = queue.shift(); id !== undefined; id = queue.shift()) await probeOne(id);
      };
      await Promise.all(Array.from({ length: Math.min(PROBE_PARALLEL, queue.length) }, worker));
    },
    [probeOne]
  );

  const reload = useCallback(
    async (probe = false) => {
      try {
        const res = await fetch("/api/edge/machines", { cache: "no-store" });
        const data = (await res.json().catch(() => null)) as { machines?: EdgeMachinePublic[]; error?: string } | null;
        if (!res.ok || !data?.machines) throw new Error(data?.error ?? `Could not load machines (${res.status})`);
        setMachines(data.machines);
        setError(null);
        if (probe) void probeAll(data.machines.map((m) => m.id));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not load machines");
      } finally {
        setLoading(false);
      }
    },
    [probeAll]
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch on mount; state updates only after fetch resolves
    void reload(true);
  }, [reload]);

  return { machines, loading, error, probing, reload, probeOne };
}
