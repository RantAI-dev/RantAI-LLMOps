"use client";

import { useCallback, useEffect, useState } from "react";

export type SpeechEngineInfo = { configured: boolean; available: boolean; models: { id: string }[]; error?: string };
export type SpeechEngines = { asr: SpeechEngineInfo; tts: SpeechEngineInfo };

/** What the Playground can use for speech: `/api/speech/engines`, loaded once and again on `reload`. */
export function useSpeechEngines() {
  const [engines, setEngines] = useState<SpeechEngines | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/speech/engines", { cache: "no-store" });
      const data = (await res.json().catch(() => null)) as (SpeechEngines & { error?: string }) | null;
      if (!res.ok || !data?.asr) {
        setError(data?.error ?? `The server answered ${res.status}`);
        return;
      }
      setEngines(data);
      setError(null);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch on mount; state updates only after fetch resolves
    void reload();
  }, [reload]);

  return { engines, loading, error, reload };
}
