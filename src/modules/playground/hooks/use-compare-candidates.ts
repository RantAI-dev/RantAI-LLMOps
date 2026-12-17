"use client";

import { useCallback, useEffect, useState } from "react";

import type { CompareCandidate } from "@/lib/compare-candidates";

/** The models Compare can use (serving now), from `/api/playground/compare-models`. Loaded once on mount. */
export function useCompareCandidates(): {
  models: CompareCandidate[];
  sample: boolean;
  loading: boolean;
  error: string | null;
  reload: () => void;
} {
  const [models, setModels] = useState<CompareCandidate[]>([]);
  const [sample, setSample] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/playground/compare-models", { cache: "no-store" });
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      const data = (await res.json()) as { models?: CompareCandidate[]; sample?: boolean };
      setModels(Array.isArray(data.models) ? data.models : []);
      setSample(data.sample === true);
    } catch (e) {
      setModels([]);
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot load on mount; state is only set once the request resolves
    void reload();
  }, [reload]);

  return { models, sample, loading, error, reload };
}
