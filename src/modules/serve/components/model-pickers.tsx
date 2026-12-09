"use client";

import { useEffect, useState } from "react";
import { Loader2, Search, Sparkles } from "lucide-react";

import { Button } from "@/components/ui/button";
import { EXPORT_QUANTS, type ExportQuant } from "@/lib/export-names";
import { formatGiB } from "@/lib/engine-deployer-types";
import { cn } from "@/lib/utils";

/** Pickers shared by the benchmark and install dialogs: a GGUF on Hugging Face, and a fine-tune's GGUF export. */

type HubSearchHit = { id: string; downloads: number; gated: boolean };
type HubQuantItem = { file: string; quant: string; sizeBytes?: number | null };

export type HfSelection = { repo: string; file: string; quant: string; sizeBytes: number | null };

const QUICK_REPOS = ["unsloth/Qwen3-1.7B-GGUF", "Qwen/Qwen2.5-0.5B-Instruct-GGUF", "unsloth/Qwen3-4B-GGUF"];

export function HfGgufPicker({ onChange }: { onChange: (sel: HfSelection | null) => void }) {
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [hits, setHits] = useState<HubSearchHit[]>([]);
  const [repo, setRepo] = useState("");
  const [loading, setLoading] = useState(false);
  const [quants, setQuants] = useState<HubQuantItem[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function search() {
    const q = query.trim();
    if (!q) return;
    if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(q)) {
      await pickRepo(q);
      return;
    }
    setSearching(true);
    try {
      const res = await fetch(`/api/hub/models?search=${encodeURIComponent(q)}&sort=downloads`, { cache: "no-store" });
      const data = (await res.json()) as { models?: HubSearchHit[] };
      setHits(Array.isArray(data.models) ? data.models.slice(0, 8) : []);
    } catch {
      setHits([]);
    } finally {
      setSearching(false);
    }
  }

  async function pickRepo(r: string) {
    setRepo(r);
    setQuants([]);
    setPicked(null);
    setError(null);
    onChange(null);
    setLoading(true);
    try {
      const res = await fetch(`/api/hub/model?repo=${encodeURIComponent(r)}`, { cache: "no-store" });
      const data = (await res.json()) as { quants?: HubQuantItem[]; error?: string };
      if (!res.ok || !Array.isArray(data.quants)) {
        setError(data.error ?? "Could not list GGUF files in this repo.");
        return;
      }
      if (data.quants.length === 0) {
        setError("No .gguf files found in this Hugging Face repo.");
        return;
      }
      setQuants(data.quants);
      const preferred = data.quants.find((q) => q.quant === "Q4_K_M") ?? data.quants[0];
      choose(r, preferred);
    } catch {
      setError("Failed to contact Hugging Face Hub.");
    } finally {
      setLoading(false);
    }
  }

  function choose(r: string, q: HubQuantItem) {
    setPicked(q.file);
    onChange({ repo: r, file: q.file, quant: q.quant, sizeBytes: q.sizeBytes ?? null });
  }

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <input
          type="text"
          value={query}
          aria-label="Search Hugging Face"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void search();
            }
          }}
          placeholder="Search (e.g. qwen3) or paste owner/repo…"
          className="h-8 flex-1 rounded-md border border-border bg-background px-2.5 text-[12px] text-ink outline-none focus:border-ring"
        />
        <Button type="button" variant="outline" size="sm" disabled={searching || !query.trim()} onClick={() => void search()}>
          {searching ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Search className="size-3.5" aria-hidden />}
          Search
        </Button>
      </div>
      <div className="flex flex-wrap gap-1">
        {QUICK_REPOS.map((r) => (
          <button
            key={r}
            type="button"
            onClick={() => void pickRepo(r)}
            className={cn(
              "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px] transition-colors",
              repo === r ? "border-primary bg-primary/10 text-primary" : "border-border bg-surface-2 text-ink-soft hover:text-ink"
            )}
          >
            <Sparkles className="size-2.5" aria-hidden />
            {r}
          </button>
        ))}
      </div>
      {hits.length > 0 ? (
        <div className="max-h-28 divide-y divide-border overflow-y-auto rounded-lg border border-border bg-background">
          {hits.map((h) => (
            <button
              key={h.id}
              type="button"
              onClick={() => void pickRepo(h.id)}
              className={cn("flex w-full items-center justify-between px-2.5 py-1.5 text-left font-mono text-[11px] hover:bg-surface-2", repo === h.id && "bg-primary/10 text-primary")}
            >
              <span className="truncate">{h.id}</span>
              <span className="ml-2 shrink-0 text-ink-faint">{h.downloads.toLocaleString()} dl</span>
            </button>
          ))}
        </div>
      ) : null}
      {repo ? (
        loading ? (
          <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-2/60 px-3 py-2 text-[12px] text-ink-soft">
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
            Loading .gguf files…
          </div>
        ) : error ? (
          <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[12px] text-destructive">{error}</p>
        ) : (
          <div className="grid max-h-32 grid-cols-1 gap-1 overflow-y-auto rounded-lg border border-border bg-background p-1.5" role="listbox" aria-label={`GGUF files in ${repo}`}>
            {[...quants]
              .sort((a, b) => Number(b.quant === "Q4_K_M") - Number(a.quant === "Q4_K_M"))
              .map((q) => (
                <button
                  key={q.file}
                  type="button"
                  role="option"
                  aria-selected={picked === q.file}
                  onClick={() => choose(repo, q)}
                  className={cn(
                    "flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[11px] transition-colors",
                    picked === q.file ? "bg-primary text-primary-foreground" : "text-ink hover:bg-surface-2"
                  )}
                >
                  <span className="truncate font-mono">{q.file}</span>
                  <span className={cn("shrink-0 tabular-nums", picked === q.file ? "text-primary-foreground/90" : "text-ink-soft")}>
                    {q.quant}
                    {q.sizeBytes ? ` · ${formatGiB(q.sizeBytes)}` : ""}
                  </span>
                </button>
              ))}
          </div>
        )
      ) : null}
    </div>
  );
}

type FineTuneJob = { id: string; name: string; status: string; kind?: string };

export type ExportSelection = { jobId: string; jobName: string; quant: ExportQuant };

/** A finished text fine-tune and the GGUF type of its export (the export itself is made on the Fine-tune page). */
export function FineTuneExportPicker({ onChange }: { onChange: (sel: ExportSelection | null) => void }) {
  const [jobs, setJobs] = useState<FineTuneJob[] | null>(null);
  const [jobId, setJobId] = useState("");
  const [quant, setQuant] = useState<ExportQuant>("q4_k_m");

  useEffect(() => {
    let alive = true;
    fetch("/api/finetune/jobs", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { jobs?: FineTuneJob[] } | null) => {
        if (!alive) return;
        setJobs((d?.jobs ?? []).filter((j) => ["COMPLETE", "COMPLETED"].includes(j.status.toUpperCase()) && !j.kind));
      })
      .catch(() => alive && setJobs([]));
    return () => {
      alive = false;
    };
  }, []);

  function emit(nextJob: string, nextQuant: ExportQuant) {
    const job = jobs?.find((j) => j.id === nextJob);
    onChange(job ? { jobId: job.id, jobName: job.name, quant: nextQuant } : null);
  }

  if (jobs === null) {
    return (
      <div className="flex items-center gap-2 text-[12px] text-ink-soft">
        <Loader2 className="size-3.5 animate-spin" aria-hidden />
        Loading fine-tunes…
      </div>
    );
  }
  if (jobs.length === 0) {
    return <p className="rounded-lg border border-border bg-surface-2/60 px-3 py-2 text-[12px] text-ink-soft">No finished text fine-tunes yet. Train one on the Fine-tune page, then export it to GGUF.</p>;
  }
  return (
    <div className="grid grid-cols-3 gap-2">
      <div className="col-span-2">
        <label className="mb-1 block text-[11px] font-medium text-ink-soft" htmlFor="ft-job">
          Fine-tune
        </label>
        <select
          id="ft-job"
          value={jobId}
          onChange={(e) => {
            setJobId(e.target.value);
            emit(e.target.value, quant);
          }}
          className="h-8 w-full rounded-md border border-input bg-background px-2 text-[12px] text-ink"
        >
          <option value="">Choose a fine-tune…</option>
          {jobs.map((j) => (
            <option key={j.id} value={j.id}>
              {j.name}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="mb-1 block text-[11px] font-medium text-ink-soft" htmlFor="ft-quant" title="The GGUF type the export was made with">
          Export type
        </label>
        <select
          id="ft-quant"
          value={quant}
          onChange={(e) => {
            const q = e.target.value as ExportQuant;
            setQuant(q);
            emit(jobId, q);
          }}
          className="h-8 w-full rounded-md border border-input bg-background px-2 font-mono text-[12px] text-ink"
        >
          {EXPORT_QUANTS.map((q) => (
            <option key={q} value={q}>
              {q}
            </option>
          ))}
        </select>
      </div>
      <p className="col-span-3 text-[11px] text-ink-soft">The file must already be exported to this type (Fine-tune → Export to GGUF).</p>
    </div>
  );
}
