"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, CircleAlert, Loader2, Play, Workflow } from "lucide-react";

import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { HfSearch } from "@/modules/hub/components/hf-search";
import { WorkflowHistory } from "@/modules/workflows/components/workflow-history";
import { usePipeline, type Stage, type StageStatus } from "@/modules/workflows/hooks/use-pipeline";

const selectClass =
  "h-9 w-full rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";
const inputClass =
  "h-9 w-full rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

type CatalogModel = { id: string; name: string; architecture: string };
type Dataset = { id: string; name: string; downloaded: boolean };
type FinetuneOptions = { models?: CatalogModel[]; datasets?: Dataset[] };
type Benchmark = { id: string; name: string };

function StageIcon({ status }: { status: StageStatus }) {
  if (status === "running") return <Loader2 className="size-4 animate-spin text-primary" />;
  if (status === "done") return <CheckCircle2 className="size-4 text-emerald-600" />;
  if (status === "failed") return <CircleAlert className="size-4 text-danger" />;
  return <span className="size-4 rounded-full border-2 border-border" />;
}

function StageRow({ stage, last }: { stage: Stage; last: boolean }) {
  const dim = stage.status === "pending" || stage.status === "skipped";
  return (
    <div className="flex gap-3">
      <div className="flex flex-col items-center">
        <StageIcon status={stage.status} />
        {!last ? <span className="my-1 w-px flex-1 bg-border" /> : null}
      </div>
      <div className={cn("pb-4", dim && "opacity-60")}>
        <p className="text-sm font-medium text-ink">{stage.label}</p>
        <p className="text-[12px] text-ink-soft">
          {stage.status === "skipped" ? "Skipped" : stage.detail || stage.status}
        </p>
      </div>
    </div>
  );
}

/** Workflows: one-click fine-tune → eval → export GGUF pipeline. */
/** Fine-tune → evaluate → export in one go. Shown as the "Full pipeline" tab of Fine-tune (`embedded`: no page title). */
export function WorkflowsPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { running, stages, result, error, run, resume, runs, clearRuns } = usePipeline();
  const [opts, setOpts] = useState<FinetuneOptions | null>(null);
  const [benchmarks, setBenchmarks] = useState<Benchmark[]>([]);
  const [model, setModel] = useState("");
  const [dataset, setDataset] = useState("");
  const [adaptorName, setAdaptorName] = useState("");
  const [epochs, setEpochs] = useState(1);
  const [benchmark, setBenchmark] = useState("arc_easy");
  const [coverage, setCoverage] = useState(10);
  const [doEval, setDoEval] = useState(true);
  const [doExport, setDoExport] = useState(true);
  const [ignoreCache, setIgnoreCache] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/finetune/options").then((r) => r.json() as Promise<FinetuneOptions>),
      fetch("/api/evals/options").then((r) => r.json() as Promise<{ benchmarks?: Benchmark[] }>),
    ])
      .then(([o, e]) => {
        if (cancelled) return;
        setOpts(o ?? {});
        setBenchmarks(e?.benchmarks ?? []);
      })
      .catch(() => {
        if (!cancelled) setOpts({});
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const models = useMemo(() => opts?.models ?? [], [opts]);
  const datasets = opts?.datasets ?? [];
  const selectedModel = useMemo(() => models.find((m) => m.id === model), [models, model]);
  const canRun = model && dataset && adaptorName.trim() && !running;

  // Honest end-of-run summary: green only when nothing failed.
  const failedStages = stages.filter((s) => s.status === "failed");
  const doneStages = stages.filter((s) => s.status === "done");

  const handleRun = () => {
    run({
      baseModel: model,
      baseModelArchitecture: selectedModel?.architecture,
      dataset,
      adaptorName: adaptorName.trim().replace(/[^a-zA-Z0-9._-]/g, "-"),
      epochs,
      benchmark,
      coverage,
      doEval,
      doExport,
      ignoreCache,
    });
  };

  return (
    <div className={embedded ? "w-full space-y-5" : "mx-auto w-full max-w-3xl space-y-5"}>
      {embedded ? (
        <p className="text-[13px] text-ink-soft">
          Fine-tune, evaluate and export to GGUF in one go, each step starting when the last one finishes. The
          result is a fine-tuned model with a benchmark score, ready to chat.
        </p>
      ) : (
        <div className="flex items-center gap-1.5">
          <h1 className="flex items-center gap-2 text-lg font-semibold text-primary">
            <Workflow className="size-5" /> Full pipeline
          </h1>
          <InfoTip label="About the pipeline">
            Fine-tune → evaluate → export GGUF, run automatically in sequence. The result: a fine-tuned model with
            a benchmark score, ready to chat.
          </InfoTip>
        </div>
      )}

      <div className="rounded-xl border border-border bg-surface p-4">
        {models.length === 0 ? (
          <p className="rounded-md bg-surface-2 px-3 py-2 text-[13px] text-ink-soft">
            No base models available to train yet. Download a non-GGUF model first.
          </p>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-[13px] font-medium text-ink">Base model</span>
                <HfSearch
                  kind="model"
                  selected={model}
                  onPick={setModel}
                  presets={models.map((m) => ({ id: m.id, label: m.name }))}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[13px] font-medium text-ink">Dataset</span>
                <HfSearch
                  kind="dataset"
                  selected={dataset}
                  onPick={setDataset}
                  presets={datasets.map((d) => ({ id: d.id, label: d.name, local: d.downloaded }))}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[13px] font-medium text-ink">Adapter name</span>
                <input
                  className={inputClass}
                  value={adaptorName}
                  onChange={(e) => setAdaptorName(e.target.value)}
                  placeholder="e.g. rugby-pipeline"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[13px] font-medium text-ink">Epochs</span>
                <input
                  type="number"
                  min={1}
                  max={10}
                  className={inputClass}
                  value={epochs}
                  onChange={(e) => setEpochs(Math.max(1, Number(e.target.value) || 1))}
                />
              </label>
            </div>

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-[13px] text-ink">
                <input type="checkbox" className="accent-primary" checked={doEval} onChange={(e) => setDoEval(e.target.checked)} />
                Evaluate after training
              </label>
              <label className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-[13px] text-ink">
                <input type="checkbox" className="accent-primary" checked={doExport} onChange={(e) => setDoExport(e.target.checked)} />
                Export GGUF (so it can be chatted with)
              </label>
            </div>

            <label className="mt-3 flex items-center gap-2 text-[12px] text-ink-soft">
              <input
                type="checkbox"
                className="accent-primary"
                checked={ignoreCache}
                onChange={(e) => setIgnoreCache(e.target.checked)}
              />
              Force retrain — ignore cached adapters for an identical config
              <InfoTip label="About caching">
                By default an identical config (same base model, dataset, adapter name, epochs) reuses the
                adapter it already produced instead of training again. Tick this to always train fresh.
              </InfoTip>
            </label>

            {doEval ? (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-[13px] font-medium text-ink">Benchmark (evaluation)</span>
                  <select className={selectClass} value={benchmark} onChange={(e) => setBenchmark(e.target.value)}>
                    {benchmarks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1 block text-[13px] font-medium text-ink">Coverage — {coverage}%</span>
                  <input
                    type="range"
                    min={1}
                    max={100}
                    value={coverage}
                    onChange={(e) => setCoverage(Number(e.target.value))}
                    className="mt-2 w-full accent-primary"
                  />
                </label>
              </div>
            ) : null}

            {error ? (
              <p className="mt-3 rounded-md border border-danger-border bg-danger-soft px-3 py-2 text-[13px] text-danger">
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
                    <Play className="size-4" /> Run pipeline
                  </>
                )}
              </Button>
              <InfoTip label="About running the pipeline">
                Runs automatically in sequence. May take a few minutes.
              </InfoTip>
            </div>
          </>
        )}
      </div>

      {/* Progress stepper */}
      {stages.length > 0 ? (
        <div className="rounded-xl border border-border bg-surface p-4">
          <h2 className="mb-3 text-sm font-semibold text-primary">Progress</h2>
          {stages.map((s, i) => (
            <StageRow key={s.key} stage={s} last={i === stages.length - 1} />
          ))}
          {result && !running ? (
            failedStages.length === 0 && result.fusedModelId ? (
              <div className="mt-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[13px] text-emerald-800">
                ✅ Pipeline done. Model <span className="font-mono">{result.adaptorName}</span>
                {result.score != null ? ` · score ${(result.score * 100).toFixed(1)}%` : ""}
                {result.ggufReady ? " · GGUF ready → chat it in Playground (Fine-tuned tab)" : ""}.
              </div>
            ) : (
              <div className="mt-1 rounded-lg border border-warning-border bg-warning-soft px-3 py-2 text-[13px] text-warning-strong">
                {doneStages.length === 0 ? (
                  <>⚠️ Pipeline failed — {failedStages.map((s) => s.label).join(", ") || "training"} did not succeed.</>
                ) : (
                  <>
                    ⚠️ Partially done: <strong>{doneStages.map((s) => s.label).join(", ")}</strong> succeeded,{" "}
                    <strong>{failedStages.map((s) => s.label).join(", ")}</strong> failed.
                  </>
                )}{" "}
                See the per-stage details above.
              </div>
            )
          ) : null}
        </div>
      ) : null}

      <WorkflowHistory runs={runs} onClear={clearRuns} onResume={resume} resumeDisabled={running} />
    </div>
  );
}
