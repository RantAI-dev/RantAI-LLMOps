"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { clearPrompt, peekPrompt } from "@/modules/prompts/lib/handoff";
import { Columns2, History, Loader2, Play, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/loading-state";
import { InfoTip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useGenerations, type GenTarget } from "@/modules/generations/hooks/use-generations";
import {
  clearGenHistory,
  deleteGenRun,
  loadGenHistory,
  saveGenRun,
  type GenHistoryEntry,
} from "@/modules/generations/lib/history-storage";

const selectClass =
  "h-9 w-full rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

type CatalogModel = { id: string; name: string; isGguf: boolean };
type FineTuned = { name: string; fusedModelId: string; ready: boolean; loadModelId: string | null };
// `servable` = the Ollama models we can actually run (base + our fine-tune
// exports). `downloaded` is TL's safetensors registry, which stays empty when
// models are pulled into Ollama via Hub — so base models come from `servable`.
type Catalog = { servable?: CatalogModel[]; fineTuned?: FineTuned[] };

const DEFAULT_PROMPTS = ["Briefly introduce yourself.", "What have you learned?"].join("\n");

const PHASE_LABEL: Record<string, string> = {
  "loading-base": "Loading base…",
  base: "Base answering",
  "loading-ft": "Loading fine-tuned…",
  "fine-tuned": "Fine-tuned answering",
};

/**
 * Output comparison: same prompts → base vs fine-tuned model, side by side.
 * `embedded` renders it inside another page (a tab): no own title header, full width.
 */
export function GenerationsPage({ embedded = false }: { embedded?: boolean } = {}) {
  const wrapperClass = embedded ? "w-full space-y-5" : "mx-auto w-full max-w-4xl space-y-5";
  const { running, progress, rows, error, runCompare } = useGenerations();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [baseId, setBaseId] = useState("");
  // Select by fusedModelId (train job id) — names aren't unique (repeated
  // fine-tune runs share a name), so keying/selecting by name is ambiguous.
  const [ftId, setFtId] = useState("");
  const [promptText, setPromptText] = useState(DEFAULT_PROMPTS);
  // Persisted comparison runs + which one is currently being viewed (null = latest live result).
  const [history, setHistory] = useState<GenHistoryEntry[]>([]);
  const [viewId, setViewId] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);

  useEffect(() => {
    // Load saved runs once on mount (from the server; moves any old browser-only runs there once).
    let cancelled = false;
    loadGenHistory()
      .then((entries) => {
        if (!cancelled) setHistory(entries);
      })
      .catch((err: unknown) => {
        if (!cancelled) setHistoryError(err instanceof Error ? err.message : "Could not load saved comparisons");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Apply a history change from the server; report a failure instead of losing it silently.
  const updateHistory = async (op: () => Promise<GenHistoryEntry[]>, failMsg: string) => {
    try {
      setHistory(await op());
      setHistoryError(null);
      return true;
    } catch (err) {
      setHistoryError(`${failMsg}: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  };

  useEffect(() => {
    // Prefill from a prompt handed off by the Prompt Registry ("Use in Generations").
    const handoff = peekPrompt();
    if (!handoff) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time cross-page handoff read
    setPromptText(handoff);
    clearPrompt();
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/models/catalog", { cache: "no-store" })
      .then((r) => r.json() as Promise<Catalog>)
      .then((c) => {
        if (!cancelled) setCatalog(c);
      })
      .catch(() => {
        if (!cancelled) setCatalog({ servable: [], fineTuned: [] });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Base = servable Ollama models that aren't our own fine-tune exports
  // (rantai-*, or legacy nqr-*).
  const baseModels = useMemo(
    () => (catalog?.servable ?? []).filter((m) => !/^(rantai|nqr)-/.test(m.id)),
    [catalog]
  );
  const fineTuned = catalog?.fineTuned ?? [];
  const selectedFt = fineTuned.find((f) => f.fusedModelId === ftId);

  // Preselect from Model Registry's "Compare" action once the catalog is loaded:
  // `?base=<ollama-id>` fills the base slot; `?ft=<ollama-tag>` maps to the
  // matching fine-tune's fusedModelId. Applied once, then the params are stripped.
  const preselectDone = useRef(false);
  useEffect(() => {
    if (preselectDone.current || !catalog) return;
    preselectDone.current = true;
    const params = new URLSearchParams(window.location.search);
    const baseParam = params.get("base");
    const ftParam = params.get("ft");
    if (!baseParam && !ftParam) return;
    const strip = (s: string) => s.replace(/:latest$/, "");
    const t = setTimeout(() => {
      if (baseParam) setBaseId(baseParam);
      if (ftParam) {
        const match = (catalog.fineTuned ?? []).find(
          (f) => f.loadModelId && strip(f.loadModelId) === strip(ftParam)
        );
        if (match) setFtId(match.fusedModelId);
      }
      params.delete("base");
      params.delete("ft");
      const qs = params.toString();
      window.history.replaceState(null, "", window.location.pathname + (qs ? `?${qs}` : ""));
    }, 0);
    return () => clearTimeout(t);
  }, [catalog]);
  // Names repeat across runs — disambiguate those options with a short id.
  const dupeNames = new Set(
    fineTuned.filter((f, i, a) => a.findIndex((x) => x.name === f.name) !== i).map((f) => f.name)
  );

  const prompts = promptText.split("\n").map((s) => s.trim()).filter(Boolean);
  const canRun = baseId && selectedFt && prompts.length > 0 && !running;

  const handleRun = async () => {
    if (!selectedFt) return;
    const baseLabel = baseModels.find((m) => m.id === baseId)?.name ?? baseId;
    const ftLabel = selectedFt.name;
    const base: GenTarget = { modelId: baseId, label: "base" };
    // Load the GGUF export if present, else the fused safetensors directly.
    const ft: GenTarget = {
      modelId: selectedFt.loadModelId ?? selectedFt.fusedModelId,
      label: "fine-tuned",
    };
    setViewId(null); // show the live run, not a saved one
    const result = await runCompare({ base, ft, prompts, temperature: 0.3 });
    // Persist the finished run so it can be shown later without re-running.
    if (result && result.length > 0) {
      await updateHistory(
        () => saveGenRun({ baseLabel, ftLabel, rows: result }),
        "This comparison could not be saved"
      );
    }
  };

  // Which result set to render: a saved run when one is selected, else the live rows.
  const viewEntry = viewId ? history.find((h) => h.id === viewId) ?? null : null;
  const displayRows = viewEntry ? viewEntry.rows : rows;

  if (!catalog) {
    return (
      <div className={embedded ? "w-full" : "mx-auto w-full max-w-4xl"}>
        <LoadingState label="Loading models…" />
      </div>
    );
  }

  return (
    <div className={wrapperClass}>
      {embedded ? (
        <p className="text-[13px] text-ink-soft">
          Send the same prompts to the base model and your fine-tune, then read the answers side by
          side.
        </p>
      ) : (
        <div className="flex items-center gap-1.5">
          <h1 className="flex items-center gap-2 text-lg font-semibold text-primary">
            <Columns2 className="size-5" /> Output comparison
          </h1>
          <InfoTip label="About output comparison">
            Ask the same prompts to the base model and the fine-tuned result, and view the answers
            side by side. Qualitative evidence of the fine-tune&apos;s effect (not just scores).
          </InfoTip>
        </div>
      )}

      <div className="rounded-xl border border-border bg-surface p-4">
        {fineTuned.length === 0 ? (
          <p className="rounded-md bg-surface-2 px-3 py-2 text-[13px] text-ink-soft">
            No fine-tuned models yet. Train one from the <strong>Fine-tune</strong> menu first — the
            result will appear here.
          </p>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-[13px] font-medium text-ink">Base model</span>
                <select className={selectClass} value={baseId} onChange={(e) => setBaseId(e.target.value)}>
                  <option value="">Select base…</option>
                  {baseModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                      {m.isGguf ? " (GGUF)" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-[13px] font-medium text-ink">Fine-tuned model</span>
                <select className={selectClass} value={ftId} onChange={(e) => setFtId(e.target.value)}>
                  <option value="">Select fine-tuned…</option>
                  {fineTuned.map((f) => (
                    <option key={f.fusedModelId} value={f.fusedModelId}>
                      {f.name}
                      {dupeNames.has(f.name) ? ` · ${f.fusedModelId.slice(0, 8)}` : ""}
                      {f.ready ? " (GGUF)" : " (safetensors)"}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="mt-3 block">
              <span className="mb-1 block text-[13px] font-medium text-ink">
                Prompts — one per line ({prompts.length})
              </span>
              <textarea
                value={promptText}
                onChange={(e) => setPromptText(e.target.value)}
                rows={4}
                className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                placeholder={"First prompt\nSecond prompt"}
              />
            </label>

            {progress ? (
              <p className="mt-3 inline-flex items-center gap-2 text-[12px] text-ink-soft">
                <Loader2 className="size-3.5 animate-spin" />
                {PHASE_LABEL[progress.phase]}
                {progress.phase === "base" || progress.phase === "fine-tuned"
                  ? ` (${progress.index + 1}/${progress.total})`
                  : ""}
                …
              </p>
            ) : null}
            {error ? (
              <p className="mt-2 rounded-md border border-danger-border bg-danger-soft px-3 py-2 text-[13px] text-danger">
                {error}
              </p>
            ) : null}

            <div className="mt-4 flex items-center gap-3">
              <Button type="button" disabled={!canRun} onClick={handleRun}>
                {running ? (
                  <>
                    <Loader2 className="size-4 animate-spin" /> Running…
                  </>
                ) : (
                  <>
                    <Play className="size-4" /> Compare
                  </>
                )}
              </Button>
              <InfoTip label="About the comparison run">
                Runs one at a time (load base → ask → load fine-tuned → ask). May take a few
                minutes.
              </InfoTip>
            </div>
          </>
        )}
      </div>

      {historyError ? (
        <p className="rounded-md border border-danger-border bg-danger-soft px-3 py-2 text-[13px] text-danger">
          {historyError}
        </p>
      ) : null}

      {history.length > 0 ? (
        <div className="rounded-xl border border-border bg-surface p-4">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-primary">
              <History className="size-4" /> Saved comparisons ({history.length})
            </h2>
            <button
              type="button"
              className="text-[12px] text-ink-soft hover:text-danger"
              onClick={async () => {
                // Saved comparisons are shared by everyone using this server now — ask first.
                if (!window.confirm("Delete all saved comparisons? This removes them for everyone.")) return;
                if (await updateHistory(clearGenHistory, "Could not clear saved comparisons")) setViewId(null);
              }}
            >
              Clear all
            </button>
          </div>
          <ul className="divide-y divide-border">
            {history.map((h) => (
              <li key={h.id} className="flex items-center gap-2 py-2">
                <button
                  type="button"
                  onClick={() => setViewId(h.id)}
                  className={cn(
                    "min-w-0 flex-1 text-left",
                    viewId === h.id ? "font-medium text-primary" : "text-ink hover:text-primary"
                  )}
                >
                  <span className="block truncate text-[13px]">
                    {h.ftLabel} <span className="text-ink-soft">vs</span> {h.baseLabel}
                  </span>
                  <span className="text-[11px] text-ink-soft">
                    {h.rows.length} prompt{h.rows.length > 1 ? "s" : ""} ·{" "}
                    {new Date(h.createdAt).toLocaleString()}
                  </span>
                </button>
                <button
                  type="button"
                  title="Delete"
                  className="text-ink-soft hover:text-danger"
                  onClick={async () => {
                    const ok = await updateHistory(() => deleteGenRun(h.id), "Could not delete the comparison");
                    if (ok && viewId === h.id) setViewId(null);
                  }}
                >
                  <Trash2 className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {displayRows.length > 0 ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-primary">Results</h2>
            {viewEntry ? (
              <span className="text-[12px] text-ink-soft">
                · saved {new Date(viewEntry.createdAt).toLocaleString()} ({viewEntry.ftLabel} vs{" "}
                {viewEntry.baseLabel})
              </span>
            ) : (
              <span className="text-[12px] text-ink-soft">· latest run</span>
            )}
          </div>
          {displayRows.map((row, i) => (
            <div key={i} className="overflow-hidden rounded-xl border border-border bg-surface">
              <div className="border-b border-border bg-surface-2 px-4 py-2 text-[13px] font-medium text-ink">
                {row.prompt}
              </div>
              <div className="grid divide-y divide-border sm:grid-cols-2 sm:divide-x sm:divide-y-0">
                <Answer label="Base" tone="muted" text={row.base} />
                <Answer label="Fine-tuned" tone="primary" text={row.fineTuned} />
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Answer({ label, tone, text }: { label: string; tone: "muted" | "primary"; text: string }) {
  return (
    <div className="min-w-0 p-4">
      <p
        className={cn(
          "mb-1.5 text-[11px] font-semibold uppercase tracking-wide",
          tone === "primary" ? "text-primary" : "text-ink-soft"
        )}
      >
        {label}
      </p>
      <p className="whitespace-pre-wrap break-words text-[13px] leading-6 text-ink">
        {text || <span className="text-ink-soft">(empty)</span>}
      </p>
    </div>
  );
}
