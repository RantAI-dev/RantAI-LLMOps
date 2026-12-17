"use client";

import { ChevronDown, ChevronUp, Loader2, Play, Plus, Square, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { CompareCandidate } from "@/lib/compare-candidates";
import { CompareColumn } from "@/modules/playground/components/compare-column";
import { CompareSettingsPanel } from "@/modules/playground/components/compare-settings";
import { useCompareCandidates } from "@/modules/playground/hooks/use-compare-candidates";
import { streamChat } from "@/modules/playground/lib/chat-stream";
import {
  buildCompareBody,
  DEFAULT_SETTINGS,
  EMPTY_RUN,
  type CompareSettings,
  type SlotRun,
} from "@/modules/playground/lib/compare";

const MAX_SLOTS = 3;
const SELECT =
  "w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50";
const EMPTY_RUNS: SlotRun[] = Array.from({ length: MAX_SLOTS }, () => EMPTY_RUN);

const isRunning = (r: SlotRun) => r.status === "waiting" || r.status === "streaming";

/**
 * Compare: one prompt to two or three models that are already serving, each reply streaming and
 * timed on its own. Nothing is saved, and Compare never loads a model.
 */
export function CompareView() {
  const { models, sample, loading, error, reload } = useCompareCandidates();
  const [slotCount, setSlotCount] = useState(2);
  // What the user picked per slot; a slot without a (still valid) pick falls back to the first model not used above it.
  const [picked, setPicked] = useState<Array<string | undefined>>([]);
  const [runs, setRuns] = useState<SlotRun[]>(EMPTY_RUNS);
  const [settings, setSettings] = useState<CompareSettings>(DEFAULT_SETTINGS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [prompt, setPrompt] = useState("");
  const controllers = useRef<AbortController[]>([]);

  // Closing the tab's view (unmount) cancels whatever is still streaming.
  useEffect(() => {
    const list = controllers.current;
    return () => list.forEach((c) => c.abort());
  }, []);

  const slotKeys = useMemo(() => {
    const used = new Set<string>();
    const keys: string[] = [];
    for (let i = 0; i < slotCount; i += 1) {
      const want = picked[i];
      const key =
        want && models.some((m) => m.key === want) && !used.has(want)
          ? want
          : models.find((m) => !used.has(m.key))?.key;
      if (!key) break;
      used.add(key);
      keys.push(key);
    }
    return keys;
  }, [slotCount, picked, models]);
  const byKey = useMemo(() => new Map(models.map((m) => [m.key, m])), [models]);
  const slots = slotKeys.map((k) => byKey.get(k)!);

  const running = runs.some(isRunning);
  const canRun = !running && prompt.trim() !== "" && slots.length >= 2;

  function patch(i: number, fn: (r: SlotRun) => SlotRun) {
    setRuns((prev) => prev.map((r, j) => (j === i ? fn(r) : r)));
  }

  async function runSlot(i: number, c: CompareCandidate, ctrl: AbortController, text: string, s: CompareSettings) {
    if (ctrl.signal.aborted) {
      patch(i, (r) => ({ ...r, status: "stopped" }));
      return;
    }
    const startedAt = performance.now();
    patch(i, () => ({ ...EMPTY_RUN, status: "waiting", startedAt }));
    try {
      await streamChat(buildCompareBody(c, s, text), ctrl.signal, {
        onDelta: (d) => {
          const now = performance.now();
          patch(i, (r) => ({ ...r, status: "streaming", text: r.text + d, firstTokenAt: r.firstTokenAt ?? now }));
        },
        onMetrics: (m) => patch(i, (r) => ({ ...r, server: m })),
      });
      const endedAt = performance.now();
      patch(i, (r) => ({ ...r, status: "done", endedAt }));
    } catch (err) {
      const endedAt = performance.now();
      if ((err as Error).name === "AbortError") patch(i, (r) => ({ ...r, status: "stopped", endedAt }));
      else patch(i, (r) => ({ ...r, status: "error", error: (err as Error).message, endedAt }));
    }
  }

  async function run() {
    if (!canRun) return;
    const text = prompt.trim();
    const s = settings;
    const chosen = slots;
    const ctrls = chosen.map(() => new AbortController());
    controllers.current = ctrls;
    setRuns(EMPTY_RUNS.map((r, i) => (i < chosen.length ? { ...r, status: "waiting" as const } : r)));
    if (s.oneAtATime) {
      for (let i = 0; i < chosen.length; i += 1) await runSlot(i, chosen[i], ctrls[i], text, s);
    } else {
      await Promise.allSettled(chosen.map((c, i) => runSlot(i, c, ctrls[i], text, s)));
    }
  }

  function stopAll() {
    controllers.current.forEach((c) => c.abort());
  }

  function pick(i: number, key: string) {
    setPicked((prev) => {
      const next = [...prev];
      // Make the effective choices explicit so a later slot keeps its model.
      slotKeys.forEach((k, j) => {
        next[j] = k;
      });
      next[i] = key;
      return next;
    });
  }

  const deployLink = (
    <Link href="/deploy?tab=engines" className={buttonVariants({ size: "sm", variant: "outline" })}>
      Open Deploy
    </Link>
  );

  let body: React.ReactNode;
  if (loading) {
    body = (
      <div className="flex items-center gap-2 py-6 text-sm text-ink-soft">
        <Loader2 className="size-4 animate-spin" aria-hidden /> Loading serving models…
      </div>
    );
  } else if (error) {
    body = (
      <div className="flex items-center gap-3 py-6 text-sm text-ink-soft">
        <span>Could not read the serving models.</span>
        <Button type="button" size="sm" variant="outline" onClick={reload}>
          Retry
        </Button>
      </div>
    );
  } else if (models.length === 0) {
    body = (
      <div className="flex flex-col items-start gap-3 py-6 text-sm text-ink-soft">
        <p>Nothing is serving right now. Start or load a model on Deploy, then come back.</p>
        {deployLink}
      </div>
    );
  } else if (models.length === 1) {
    body = (
      <div className="flex flex-col items-start gap-3 py-6 text-sm text-ink-soft">
        <p>Compare needs two models that are serving. Only {models[0].label} is serving now.</p>
        {deployLink}
      </div>
    );
  } else {
    body = (
      <>
        <div className="space-y-2">
          <div className="grid grid-cols-1 items-end gap-3 md:grid-cols-3">
            {slots.map((c, i) => (
              <div key={i} className="flex items-end gap-1">
                <select
                  aria-label={`Model ${i + 1}`}
                  value={c.key}
                  disabled={running}
                  onChange={(e) => pick(i, e.target.value)}
                  className={SELECT}
                >
                  {groupByEngine(models).map(([engineLabel, items]) => (
                    <optgroup key={engineLabel} label={engineLabel}>
                      {items.map((m) => (
                        <option key={m.key} value={m.key} disabled={slotKeys.some((k, j) => j !== i && k === m.key)}>
                          {m.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                {i === 2 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Remove model 3"
                    disabled={running}
                    onClick={() => {
                      setSlotCount(2);
                      setPicked((p) => p.slice(0, 2));
                      setRuns((r) => r.map((x, j) => (j === 2 ? EMPTY_RUN : x)));
                    }}
                  >
                    <X className="size-4" />
                  </Button>
                ) : null}
              </div>
            ))}
            {slotCount < MAX_SLOTS ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={running || models.length <= slots.length}
                onClick={() => setSlotCount(slotCount + 1)}
              >
                <Plus className="size-3.5" aria-hidden /> Add a model
              </Button>
            ) : null}
          </div>
          <p className="text-[12px] text-ink-soft">
            Only models that are already running are listed. Compare never loads a model, so it does not use extra GPU memory.
          </p>
        </div>

        <div className="space-y-2">
          <button
            type="button"
            onClick={() => setSettingsOpen((o) => !o)}
            aria-expanded={settingsOpen}
            className="inline-flex items-center gap-1 text-[13px] font-medium text-ink-soft hover:text-ink"
          >
            Settings {settingsOpen ? <ChevronUp className="size-3.5" aria-hidden /> : <ChevronDown className="size-3.5" aria-hidden />}
          </button>
          {settingsOpen ? <CompareSettingsPanel value={settings} onChange={setSettings} disabled={running} /> : null}
        </div>

        <div className="flex items-end gap-2 rounded-2xl border border-input bg-background p-2">
          <Textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void run();
              }
            }}
            placeholder="Type a prompt to send to every selected model…"
            rows={2}
            disabled={running}
            className="max-h-40 min-h-[40px] flex-1 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0"
          />
          {running ? (
            <Button type="button" variant="outline" onClick={stopAll} aria-label="Stop all">
              <Square className="size-4" aria-hidden /> Stop
            </Button>
          ) : (
            <Button type="button" onClick={() => void run()} disabled={!canRun} aria-label="Run comparison">
              <Play className="size-4" aria-hidden /> Run
            </Button>
          )}
        </div>

        <div
          className={
            slots.length === 3
              ? "grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3"
              : "grid grid-cols-1 gap-3 md:grid-cols-2"
          }
        >
          {slots.map((c, i) => (
            <CompareColumn key={c.key} candidate={c} run={runs[i] ?? EMPTY_RUN} />
          ))}
        </div>
        <p className="text-[12px] text-ink-faint">
          Times are measured by LLMOps from the moment it sends the request to the engine. Models that run in parallel on one GPU
          share it, so each can be slower than when run alone.
        </p>
      </>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-hairline bg-card">
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-primary">Compare models</h2>
          <p className="text-sm text-ink-soft">
            Send one prompt to two or three models that are serving now and read the replies side by side. Each reply streams on its
            own and is timed separately.
          </p>
        </div>
        {sample ? (
          <p className="rounded-md bg-primary-soft px-3 py-2 text-[13px] text-primary">
            Demo: replies and timings below are samples, not measured on a live model.
          </p>
        ) : null}
        {body}
      </div>
    </div>
  );
}

function groupByEngine(models: CompareCandidate[]): Array<[string, CompareCandidate[]]> {
  const groups = new Map<string, CompareCandidate[]>();
  for (const m of models) groups.set(m.engineLabel, [...(groups.get(m.engineLabel) ?? []), m]);
  return [...groups.entries()];
}
