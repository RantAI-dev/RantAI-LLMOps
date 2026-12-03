"use client";

import { useState } from "react";
import { AlertTriangle, Loader2, MemoryStick, Play, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  formatGiB,
  type HostCapacity,
  type OllamaManageResponse,
} from "@/lib/engine-deployer-types";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ollamaState: OllamaManageResponse | null;
  capacity: HostCapacity | null;
  exposedGatewayModels: string[];
  onChanged: (next: OllamaManageResponse) => void;
};

export function OllamaModelsDialog({
  open,
  onOpenChange,
  ollamaState,
  capacity,
  exposedGatewayModels,
  onChanged,
}: Props) {
  const [busyModel, setBusyModel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loaded = ollamaState?.loaded ?? [];
  const installed = ollamaState?.installed ?? [];
  const loadedNames = new Set(loaded.map((m) => m.name));
  const exposedSet = new Set(exposedGatewayModels);

  async function runAction(action: "load" | "unload", model: string) {
    setBusyModel(model);
    setError(null);
    try {
      const res = await fetch("/api/serve/ollama", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, model }),
      });
      const data = (await res.json().catch(() => null)) as
        | (OllamaManageResponse & { ok?: boolean; error?: string })
        | null;
      if (!res.ok || !data?.ok) {
        setError(data?.error ?? `Could not ${action} ${model} (${res.status})`);
        return;
      }
      onChanged({ available: data.available, installed: data.installed, loaded: data.loaded });
    } catch {
      setError(`Network error while trying to ${action} ${model}.`);
    } finally {
      setBusyModel(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busyModel && onOpenChange(next)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Manage Ollama models in RAM</DialogTitle>
          <DialogDescription>
            Unload resident models to free unified memory immediately without stopping Ollama, or warm an installed
            model into RAM (checked against the {capacity?.guardrails.minFreeMemoryGiB ?? 8} GiB buffer guardrail).
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[65vh] space-y-4 overflow-y-auto pr-1 text-[12px]">
          {/* Resident in RAM right now */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 font-semibold text-ink">
                <MemoryStick className="size-3.5 text-primary" aria-hidden />
                Loaded in RAM right now ({loaded.length})
              </h3>
              {capacity ? (
                <span className="tabular-nums text-[11px] text-ink-soft">
                  Allocatable: <strong className="text-ink">{formatGiB(capacity.memory.allocatableBytes)}</strong>
                </span>
              ) : null}
            </div>

            {loaded.length === 0 ? (
              <p className="rounded-lg border border-border bg-surface-2/60 px-3 py-2 text-ink-soft">
                No Ollama models are currently resident in memory.
              </p>
            ) : (
              <div className="space-y-1.5">
                {loaded.map((m) => {
                  const isGateway = exposedSet.has(m.name);
                  return (
                    <div
                      key={m.name}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface p-2.5"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-mono text-[12px] text-ink" title={m.name}>
                          {m.name}
                        </p>
                        <p className="mt-0.5 flex items-center gap-2 text-[11px] tabular-nums text-ink-soft">
                          <span>{formatGiB(m.sizeBytes)} in RAM</span>
                          {isGateway ? (
                            <span className="inline-flex items-center gap-1 text-warning">
                              <AlertTriangle className="size-3" aria-hidden />
                              Gateway exposed (auto-reloads on next request)
                            </span>
                          ) : null}
                        </p>
                      </div>
                      <Button
                        variant="outline"
                        size="xs"
                        disabled={busyModel !== null}
                        onClick={() => void runAction("unload", m.name)}
                      >
                        {busyModel === m.name ? (
                          <Loader2 className="size-3 animate-spin" aria-hidden />
                        ) : (
                          <Trash2 className="size-3" aria-hidden />
                        )}
                        Unload
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Installed models */}
          <div>
            <h3 className="mb-1.5 font-semibold text-ink">Installed models ({installed.length})</h3>
            <div className="max-h-56 divide-y divide-border overflow-y-auto rounded-lg border border-border bg-background">
              {installed.map((m) => {
                const isLoaded = loadedNames.has(m.name);
                const estBytes = m.sizeMb ? Math.ceil(m.sizeMb * 1024 * 1024 * 1.15) : 0;
                const fits = !capacity || !estBytes || estBytes <= capacity.memory.allocatableBytes;
                return (
                  <div key={m.name} className="flex items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate font-mono text-[11px] text-ink" title={m.name}>
                        {m.name}
                      </p>
                      <p className="text-[11px] tabular-nums text-ink-soft">
                        {m.sizeMb ? `~${formatGiB(m.sizeMb * 1024 * 1024)}` : "size unknown"}
                        {m.capabilities.includes("embedding") && !m.capabilities.includes("completion")
                          ? " · embedding"
                          : ""}
                        {!isLoaded && !fits ? <span className="ml-1.5 text-destructive">· exceeds RAM buffer</span> : null}
                      </p>
                    </div>
                    {isLoaded ? (
                      <span className="shrink-0 rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-medium text-success">
                        Loaded
                      </span>
                    ) : (
                      <Button
                        variant="outline"
                        size="xs"
                        disabled={busyModel !== null || !fits}
                        onClick={() => void runAction("load", m.name)}
                      >
                        {busyModel === m.name ? (
                          <Loader2 className="size-3 animate-spin" aria-hidden />
                        ) : (
                          <Play className="size-3" aria-hidden />
                        )}
                        Load
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {error ? (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-destructive">
              {error}
            </div>
          ) : null}
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" disabled={busyModel !== null} onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
