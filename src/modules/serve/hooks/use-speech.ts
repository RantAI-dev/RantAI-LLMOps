"use client";

import { useCallback, useEffect, useState } from "react";

import type { AsrDeployStatus, GuardrailViolation, TtsDeployStatus, TtsDevice } from "@/lib/engine-deployer-types";

export type AsrCallOutcome = { ok: true; status: AsrDeployStatus } | { ok: false; error: string; violations?: GuardrailViolation[] };

const BUSY: ReadonlySet<string> = new Set(["pulling", "starting"]);
export const asrBusy = (s: AsrDeployStatus | null) => (s ? BUSY.has(s.phase) : false);

/**
 * The speech recognition engine (`rantai-asr`) through `/api/serve/speech/asr`: its status, polled every 2 s while
 * it is pulling or starting, and the Deploy / Stop calls. `configured` is false when `rantai-deployer` is not connected.
 */
export function useAsrEngine() {
  const [configured, setConfigured] = useState(true);
  const [status, setStatus] = useState<AsrDeployStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const res = await fetch("/api/serve/speech/asr", { cache: "no-store" });
      const data = (await res.json().catch(() => null)) as { configured?: boolean; status?: AsrDeployStatus | null; error?: string } | null;
      setConfigured(data?.configured !== false);
      if (data?.status) setStatus(data.status);
      setError(res.ok ? null : (data?.error ?? `The deployer answered ${res.status}`));
    } catch {
      setError("Could not reach the server.");
    } finally {
      setLoading(false);
    }
  }, []);

  const busy = asrBusy(status);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch on mount; state updates only after fetch resolves
    void reload();
    if (!busy) return;
    const t = setInterval(() => void reload(), 2000);
    return () => clearInterval(t);
  }, [reload, busy]);

  const call = useCallback(async (url: string, body: unknown): Promise<AsrCallOutcome> => {
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = (await res.json().catch(() => null)) as (AsrDeployStatus & { error?: string; violations?: GuardrailViolation[] }) | null;
      if (!res.ok || !data) {
        return { ok: false, error: data?.error ?? `Request rejected (${res.status})`, violations: data?.violations };
      }
      setStatus(data);
      return { ok: true, status: data };
    } catch {
      return { ok: false, error: "Network error while contacting the server." };
    }
  }, []);

  const deploy = useCallback(
    (body: { source: "hf"; model: string; servedName?: string; gpuUtil?: number } | { source: "finetune"; fineTuneJobId: string; servedName?: string; gpuUtil?: number }) =>
      call("/api/serve/speech/asr", body),
    [call]
  );
  const stop = useCallback(() => call("/api/serve/speech/asr/stop", {}), [call]);

  return { configured, status, error, loading, reload, deploy, stop };
}

export type TtsCallOutcome = { ok: true; status: TtsDeployStatus } | { ok: false; error: string; violations?: GuardrailViolation[] };
export type TtsDeployModel = { source: "hf"; model: string; servedName?: string } | { source: "finetune"; fineTuneJobId: string; servedName?: string };

export const ttsBusy = (s: TtsDeployStatus | null) => (s ? BUSY.has(s.phase) : false);

/**
 * The text-to-speech engine (`rantai-tts`) through `/api/serve/speech/tts`: its status, polled every 2 s while it is
 * pulling or starting, and the Deploy / Stop calls. `configured` is false when `rantai-deployer` is not connected.
 */
export function useTtsEngine() {
  const [configured, setConfigured] = useState(true);
  const [status, setStatus] = useState<TtsDeployStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const res = await fetch("/api/serve/speech/tts", { cache: "no-store" });
      const data = (await res.json().catch(() => null)) as { configured?: boolean; status?: TtsDeployStatus | null; error?: string } | null;
      setConfigured(data?.configured !== false);
      if (data?.status) setStatus(data.status);
      setError(res.ok ? null : (data?.error ?? `The deployer answered ${res.status}`));
    } catch {
      setError("Could not reach the server.");
    } finally {
      setLoading(false);
    }
  }, []);

  const busy = ttsBusy(status);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch on mount; state updates only after fetch resolves
    void reload();
    if (!busy) return;
    const t = setInterval(() => void reload(), 2000);
    return () => clearInterval(t);
  }, [reload, busy]);

  const call = useCallback(async (url: string, body: unknown): Promise<TtsCallOutcome> => {
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = (await res.json().catch(() => null)) as (TtsDeployStatus & { error?: string; violations?: GuardrailViolation[] }) | null;
      if (!res.ok || !data) {
        return { ok: false, error: data?.error ?? `Request rejected (${res.status})`, violations: data?.violations };
      }
      setStatus(data);
      return { ok: true, status: data };
    } catch {
      return { ok: false, error: "Network error while contacting the server." };
    }
  }, []);

  const deploy = useCallback((body: { models: TtsDeployModel[]; device?: TtsDevice }) => call("/api/serve/speech/tts", body), [call]);
  const stop = useCallback(() => call("/api/serve/speech/tts/stop", {}), [call]);

  return { configured, status, error, loading, reload, deploy, stop };
}
