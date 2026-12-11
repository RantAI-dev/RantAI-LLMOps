"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { strToU8, zipSync } from "fflate";
import { ChevronDown, ChevronRight, Loader2, Mic, Plus, Trash2 } from "lucide-react";

import { DEMO_AUDIO_NOTE, DemoAudio } from "@/components/demo-audio";
import { Button } from "@/components/ui/button";
import { DEMO_MODE } from "@/lib/demo";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { InfoTip } from "@/components/ui/tooltip";
import type { AsrEvalSet } from "@/lib/asr-eval-set-store";
import type { AsrEvalRun, AsrEvalRunSummary } from "@/lib/asr-eval-store";
import { AsrCompareError, compareAsrRuns, type AsrCasePair, type AsrComparison } from "@/lib/speech-metrics";
import { cn } from "@/lib/utils";
import { normalizeSpeechZip } from "@/modules/datasets/lib/speech-zip";
import { useSpeechEngines } from "@/modules/playground/hooks/use-speech-engines";

const pct = (n: number, digits = 1) => `${(n * 100).toFixed(digits)}%`;
const when = (t: number) => new Date(t).toLocaleString("id-ID", { dateStyle: "short", timeStyle: "short" });
const signed = (n: number) => `${n > 0 ? "+" : ""}${(n * 100).toFixed(1)}`;

const STATUS_LABEL: Record<AsrEvalRun["status"], string> = { running: "running", done: "done", error: "failed", interrupted: "interrupted" };

const audioUrl = (setId: string, path: string) => `/api/evals/asr/sets/${encodeURIComponent(setId)}/audio?path=${encodeURIComponent(path)}`;

/** A clip from a test set. Loads nothing until played; hidden-text fallback when the set (or the file) is gone. */
function Clip({ setId, path }: { setId: string; path: string }) {
  const [broken, setBroken] = useState(false);
  if (DEMO_MODE) return <DemoAudio label={`Clip ${path}`} />;
  if (broken) return <span className="text-[10px] text-ink-faint">audio unavailable</span>;
  return <audio controls preload="none" src={audioUrl(setId, path)} onError={() => setBroken(true)} className="h-8 w-44" aria-label={`Clip ${path}`} />;
}

type Tone = "good" | "bad" | "neutral";

function Metric({ label, value, hint, tone = "neutral" }: { label: string; value: string; hint: string; tone?: Tone }) {
  return (
    <div className="rounded-lg border border-border bg-background p-3">
      <div className="text-[11px] font-medium text-ink-soft">{label}</div>
      <div className={cn("mt-0.5 text-xl font-semibold tabular-nums", tone === "good" ? "text-success" : tone === "bad" ? "text-danger" : "text-ink")}>{value}</div>
      <div className="mt-0.5 text-[10px] text-ink-faint">{hint}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------
// Report + case table
// ---------------------------------------------------------------------------------------------------

type Show = "worst" | "wrong" | "errors";
const PAGE = 25;

function CaseTable({ run }: { run: AsrEvalRun }) {
  const [show, setShow] = useState<Show>("worst");
  const [limit, setLimit] = useState(PAGE);
  const cases = useMemo(() => run.cases ?? [], [run.cases]);
  const rows = useMemo(() => {
    if (show === "errors") return cases.filter((c) => c.error);
    const scored = cases.filter((c) => !c.error);
    const list = show === "wrong" ? scored.filter((c) => c.wordEdits > 0) : scored;
    // Highest word error rate first; ties broken by the number of edits, then position, so the order is stable.
    return [...list].sort((a, b) => b.wer - a.wer || b.wordEdits - a.wordEdits || a.id - b.id);
  }, [cases, show]);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <h3 className="mr-1 text-[12px] font-medium text-ink-soft">Clips</h3>
        <label className="inline-flex items-center gap-1 text-ink-soft">
          Show
          <select
            value={show}
            onChange={(e) => {
              setShow(e.target.value as Show);
              setLimit(PAGE);
            }}
            className="h-7 rounded-md border border-input bg-background px-1.5 text-[12px]"
          >
            <option value="worst">all, worst first</option>
            <option value="wrong">only clips with mistakes</option>
            <option value="errors">only request errors</option>
          </select>
        </label>
        <span className="text-[11px] text-ink-faint">{rows.length} of {cases.length}</span>
      </div>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-[12px]">
          <thead className="bg-surface-2 text-ink-soft">
            <tr>
              {["Audio", "Reference", "Model heard", "WER"].map((h) => (
                <th key={h} className="whitespace-nowrap px-3 py-1.5 text-left font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((c) => (
              <tr key={c.id} className="border-t border-border align-top">
                <td className="px-3 py-1.5">
                  <Clip setId={run.setId} path={c.audio} />
                </td>
                <td className="max-w-[14rem] px-3 py-1.5 text-ink">
                  <span className="line-clamp-4 break-words" title={c.gold}>{c.gold}</span>
                </td>
                <td className="max-w-[14rem] px-3 py-1.5 text-ink">
                  {c.error ? <span className="text-warning">{c.error}</span> : <span className="line-clamp-4 break-words" title={c.pred}>{c.pred || <em className="text-ink-faint">nothing</em>}</span>}
                </td>
                <td className="whitespace-nowrap px-3 py-1.5 tabular-nums">
                  {c.error ? <span className="rounded bg-warning-soft px-1.5 py-0.5 text-[10px] font-semibold text-warning">no answer (error)</span> : pct(c.wer, 0)}
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-3 py-4 text-center text-ink-soft">
                  {show === "wrong" ? "No mistakes here." : "Nothing matches."}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {rows.length > limit ? (
        <button type="button" onClick={() => setLimit((l) => l + PAGE)} className="text-[12px] font-medium text-primary hover:underline">
          Show {Math.min(PAGE, rows.length - limit)} more
        </button>
      ) : null}
    </div>
  );
}

const werTone = (v: number): Tone => (v <= 0.1 ? "good" : v > 0.4 ? "bad" : "neutral");

/** " · median 0.17 s · p90 0.24 s", or nothing for a run made before the percentiles were recorded. */
function latencySpread(r: NonNullable<AsrEvalRun["report"]>): string {
  if (r.medianLatencyMs === undefined || r.p90LatencyMs === undefined) return "";
  return ` · median ${(r.medianLatencyMs / 1000).toFixed(2)} s · p90 ${(r.p90LatencyMs / 1000).toFixed(2)} s`;
}

/** "median 0.17 s · mean 0.18 s" for the comparison table. */
function latencyCell(r: AsrEvalRun["report"]): string {
  if (!r) return "—";
  const mean = `mean ${(r.meanLatencyMs / 1000).toFixed(2)} s`;
  return r.medianLatencyMs === undefined ? mean : `median ${(r.medianLatencyMs / 1000).toFixed(2)} s · ${mean}`;
}

function Report({ run }: { run: AsrEvalRun }) {
  const r = run.report;
  if (!r) return null;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Metric label="Word error rate (WER)" value={pct(r.wer)} hint={`lower is better · ${r.refWords} reference words`} tone={werTone(r.wer)} />
        <Metric label="Character error rate (CER)" value={pct(r.cer)} hint="lower is better" />
        <Metric label="Clips scored" value={`${r.scored} / ${r.rows}`} hint={`${r.sub} wrong, ${r.del} missed, ${r.ins} extra words`} />
        {r.empty > 0 ? <Metric label="Empty answers" value={String(r.empty)} hint="clips where the model heard nothing" tone={r.empty > r.scored * 0.1 ? "bad" : "neutral"} /> : null}
        <Metric label="Speed" value={`${r.rtf.toFixed(2)}x`} hint={`real-time factor (below 1 is faster than the audio) · ${(r.meanLatencyMs / 1000).toFixed(1)} s per clip${latencySpread(r)}`} />
      </div>
      {r.errors > 0 ? (
        <div role="alert" className="rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-[12px] text-warning">
          {r.errors} of {r.rows} clips could not be transcribed and are not counted
          {run.errorSample ? ` (${run.errorSample})` : ""}. The numbers cover the other {r.scored} clips.
        </div>
      ) : null}
      <p className="text-[11px] text-ink-soft">
        Text is compared after lower-casing and dropping punctuation. Numbers are not converted to words, so &quot;2026&quot; and &quot;dua ribu dua puluh enam&quot; count as different.
      </p>
      {run.cases ? <CaseTable run={run} /> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------
// Compare
// ---------------------------------------------------------------------------------------------------

const VERDICT: Record<AsrComparison["verdict"], string> = {
  better: "better, beyond the measurement error",
  worse: "worse, beyond the measurement error",
  "no clear difference": "no clear difference (the interval includes zero)",
};

function Pairs({ title, pairs, setId, tone }: { title: string; pairs: AsrCasePair[]; setId: string; tone: "good" | "bad" }) {
  const [open, setOpen] = useState(false);
  if (pairs.length === 0) return <p className="text-[12px] text-ink-soft">{title}: none.</p>;
  return (
    <div>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className={cn("flex items-center gap-1 text-[12px] font-medium", tone === "good" ? "text-success" : "text-danger")}>
        {open ? <ChevronDown className="size-3.5" aria-hidden /> : <ChevronRight className="size-3.5" aria-hidden />}
        {title}
      </button>
      {open ? (
        <div className="mt-2 space-y-2">
          {pairs.map((p) => (
            <div key={p.id} className="space-y-1 rounded-lg border border-border bg-background p-2 text-[12px]">
              <Clip setId={setId} path={p.audio} />
              <p><span className="text-ink-faint">said </span>{p.gold}</p>
              <p><span className="text-ink-faint">A ({pct(p.werA, 0)}) </span>{p.a || "—"}</p>
              <p><span className="text-ink-faint">B ({pct(p.werB, 0)}) </span>{p.b || "—"}</p>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Two runs on the same test set (A the baseline, usually the base model; B the one being judged, usually the fine-tune). */
function Compare({ a, b }: { a: AsrEvalRun; b: AsrEvalRun }) {
  const local = useMemo(() => {
    // The online demo has no per-clip data behind its runs, so the measured comparison comes from the server.
    if (DEMO_MODE) return {} as { cmp?: AsrComparison; error?: string };
    try {
      return { cmp: compareAsrRuns(a, b) };
    } catch (err) {
      return { error: err instanceof AsrCompareError ? err.message : "These runs cannot be compared." };
    }
  }, [a, b]);
  const [remote, setRemote] = useState<{ cmp?: AsrComparison; error?: string }>({});
  useEffect(() => {
    if (!DEMO_MODE) return;
    let cancelled = false;
    fetch(`/api/evals/asr/compare?a=${encodeURIComponent(a.id)}&b=${encodeURIComponent(b.id)}`, { cache: "no-store" })
      .then((r) => r.json() as Promise<{ comparison?: AsrComparison; error?: string }>)
      .then((d) => !cancelled && setRemote(d.comparison ? { cmp: d.comparison } : { error: d.error ?? "These runs cannot be compared." }))
      .catch(() => !cancelled && setRemote({ error: "These runs cannot be compared." }));
    return () => {
      cancelled = true;
    };
  }, [a.id, b.id]);
  const result = DEMO_MODE ? remote : local;
  if (result.error || !result.cmp) return <p role="alert" className="text-[12px] text-warning">{result.error ?? "Loading the comparison…"}</p>;
  const cmp = result.cmp;
  const tone = cmp.verdict === "better" ? "text-success" : cmp.verdict === "worse" ? "text-danger" : "text-ink-soft";
  const ra = a.report;
  const rb = b.report;
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-[12px]">
          <thead className="bg-surface-2 text-ink-soft">
            <tr>
              <th className="px-3 py-1.5 text-left font-medium">Metric</th>
              <th className="px-3 py-1.5 text-left font-medium">A <span className="font-mono text-[11px]">{a.model}</span></th>
              <th className="px-3 py-1.5 text-left font-medium">B <span className="font-mono text-[11px]">{b.model}</span></th>
              <th className="px-3 py-1.5 text-left font-medium">Change (B vs A)</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-t border-border">
              <td className="px-3 py-1.5 font-medium text-ink">WER</td>
              <td className="px-3 py-1.5 tabular-nums">{ra ? pct(ra.wer) : "—"}</td>
              <td className="px-3 py-1.5 tabular-nums">{rb ? pct(rb.wer) : "—"}</td>
              <td className={cn("px-3 py-1.5 tabular-nums", tone)}>
                {signed(cmp.deltaWer)} points
                <span className="block text-[10px]">95% interval {signed(cmp.ci.low)} to {signed(cmp.ci.high)}</span>
                <span className="block text-[10px]">{VERDICT[cmp.verdict]}</span>
              </td>
            </tr>
            <tr className="border-t border-border">
              <td className="px-3 py-1.5 font-medium text-ink">CER</td>
              <td className="px-3 py-1.5 tabular-nums">{ra ? pct(ra.cer) : "—"}</td>
              <td className="px-3 py-1.5 tabular-nums">{rb ? pct(rb.cer) : "—"}</td>
              <td className="px-3 py-1.5 tabular-nums text-ink-soft">{signed(cmp.deltaCer)} points</td>
            </tr>
            <tr className="border-t border-border">
              <td className="px-3 py-1.5 font-medium text-ink">Time per clip</td>
              <td className="px-3 py-1.5 tabular-nums">{latencyCell(ra)}</td>
              <td className="px-3 py-1.5 tabular-nums">{latencyCell(rb)}</td>
              <td className="px-3 py-1.5 tabular-nums text-ink-soft">
                {ra?.medianLatencyMs && rb?.medianLatencyMs ? `${(rb.medianLatencyMs / ra.medianLatencyMs).toFixed(2)}x the median of A` : "—"}
              </td>
            </tr>
            <tr className="border-t border-border">
              <td className="px-3 py-1.5 font-medium text-ink">Clips compared</td>
              <td colSpan={3} className="px-3 py-1.5 text-ink-soft">
                {cmp.rows} clips scored in both runs: {cmp.better} improved, {cmp.worse} got worse, {cmp.same} unchanged
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <Pairs title={`Most improved (${cmp.topImproved.length})`} pairs={cmp.topImproved} setId={a.setId} tone="good" />
      <Pairs title={`Most worsened (${cmp.topWorsened.length})`} pairs={cmp.topWorsened} setId={a.setId} tone="bad" />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------------------------------

function History({ runs, activeId, onOpen, onDelete }: { runs: AsrEvalRunSummary[]; activeId: string | null; onOpen: (id: string) => void; onDelete: (id: string) => void }) {
  if (runs.length === 0) return null;
  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      <h3 className="mb-2 text-sm font-semibold text-primary">Run history</h3>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-[12px]">
          <thead className="bg-surface-2 text-ink-soft">
            <tr>
              {["Time", "Model", "Test set", "Status", "WER", "CER", "Clips", "Errors", "Speed", ""].map((h) => (
                <th key={h} className="whitespace-nowrap px-3 py-1.5 text-left font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.id} className={cn("border-t border-border hover:bg-surface-2", r.id === activeId && "bg-primary-soft/40")}>
                <td className="whitespace-nowrap px-3 py-1.5 text-ink-soft">
                  <button type="button" onClick={() => onOpen(r.id)} className="text-left hover:underline">
                    {when(r.startedAt)}
                  </button>
                </td>
                <td className="max-w-[14rem] truncate px-3 py-1.5 font-mono text-[11px] text-ink" title={r.model}>{r.model}</td>
                <td className="max-w-[10rem] truncate px-3 py-1.5 text-ink-soft" title={r.setName}>{r.setName}</td>
                <td className="whitespace-nowrap px-3 py-1.5">
                  <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-medium", r.status === "done" ? "bg-success-soft text-success" : r.status === "running" ? "bg-primary-soft text-primary" : "bg-danger-soft text-danger")}>
                    {STATUS_LABEL[r.status]}
                    {r.status === "running" ? ` ${r.progress.completed}/${r.progress.total}` : ""}
                  </span>
                </td>
                <td className="px-3 py-1.5 tabular-nums">{r.report ? pct(r.report.wer) : "—"}</td>
                <td className="px-3 py-1.5 tabular-nums">{r.report ? pct(r.report.cer) : "—"}</td>
                <td className="px-3 py-1.5 tabular-nums">{r.report ? r.report.scored : r.progress.total}</td>
                <td className="px-3 py-1.5 tabular-nums">{r.report ? r.report.errors : r.progress.errors}</td>
                <td className="px-3 py-1.5 tabular-nums">{r.report ? `${r.report.rtf.toFixed(2)}x` : "—"}</td>
                <td className="px-3 py-1.5">
                  <button type="button" aria-label="Delete run" onClick={() => onDelete(r.id)} className="rounded p-1 text-ink-soft hover:bg-danger-soft hover:text-danger">
                    <Trash2 className="size-3.5" aria-hidden />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------
// Test sets
// ---------------------------------------------------------------------------------------------------

const MAX_ZIP_MB = 100;

/** Check the ZIP in the browser (every clip decoded and turned into 16 kHz mono WAV), then upload the normalised copy. */
function AddTestSet({ onAdded }: { onAdded: (set: AsrEvalSet) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [language, setLanguage] = useState("id");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canAdd = !busy && name.trim().length > 0 && file !== null;

  const add = async () => {
    if (!file) return;
    setBusy("Checking the clips…");
    setError(null);
    try {
      const result = await normalizeSpeechZip(new Uint8Array(await file.arrayBuffer()), {
        purpose: "asr",
        entry: "test",
        onProgress: (done, total) => setBusy(`Checking the clips… ${done} of ${total}`),
      });
      if (result.report.blocked) throw new Error(result.report.blockReason ?? "The ZIP cannot be used as a test set.");
      const entries: Record<string, Uint8Array> = { "test.jsonl": strToU8(result.trainJsonl) };
      for (const f of result.files) entries[f.relpath] = f.bytes;
      const zip = zipSync(entries, { level: 0 });
      if (zip.byteLength > MAX_ZIP_MB * 1024 * 1024) throw new Error(`The normalised clips come to more than ${MAX_ZIP_MB} MB. Use fewer or shorter clips.`);
      setBusy("Uploading…");
      const form = new FormData();
      form.append("name", name.trim());
      form.append("language", language.trim() || "id");
      form.append("zip", new Blob([zip as BlobPart], { type: "application/zip" }), "test-set.zip");
      const res = await fetch("/api/evals/asr/sets", { method: "POST", body: form });
      const data = (await res.json()) as { set?: AsrEvalSet; error?: string };
      if (!res.ok || !data.set) throw new Error(data.error || `Could not add the test set (${res.status})`);
      onAdded(data.set);
      setOpen(false);
      setName("");
      setFile(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add the test set");
    } finally {
      setBusy(null);
    }
  };

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1 text-[12px] font-medium text-primary hover:underline">
        <Plus className="size-3.5" aria-hidden /> Add a test set
      </button>
    );
  }
  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-[12px] font-medium text-ink">Test set name</span>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. fleurs-id-test" disabled={!!busy} />
        </label>
        <label className="block">
          <span className="mb-1 block text-[12px] font-medium text-ink">Spoken language (code)</span>
          <Input value={language} onChange={(e) => setLanguage(e.target.value)} placeholder="id" maxLength={3} disabled={!!busy} />
        </label>
      </div>
      <label className="block">
        <span className="mb-1 block text-[12px] font-medium text-ink">
          ZIP with <code>test.jsonl</code> (or <code>train.jsonl</code>) and the audio files: every row is scored. Clips are converted to 16 kHz mono here, in your browser.
        </span>
        <input
          type="file"
          accept=".zip,application/zip"
          disabled={!!busy}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="block w-full text-[12px] text-ink-soft file:mr-2 file:rounded-md file:border file:border-input file:bg-background file:px-2 file:py-1 file:text-[12px]"
        />
      </label>
      {error ? (
        <p role="alert" className="text-[12px] text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" onClick={add} disabled={!canAdd}>
          {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
          {busy ?? "Add test set"}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => setOpen(false)} disabled={!!busy}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function SetList({ sets, selectedId, onDelete }: { sets: AsrEvalSet[]; selectedId: string; onDelete: (id: string) => void }) {
  if (sets.length === 0) return null;
  return (
    <div className="divide-y divide-border rounded-md border border-border">
      {sets.map((s) => (
        <div key={s.id} className={cn("flex flex-wrap items-center gap-2 px-3 py-1.5 text-[12px]", s.id === selectedId && "bg-primary-soft/30")}>
          <span className="font-medium text-ink">{s.name}</span>
          <span className="text-ink-soft">{s.rows} clips · {Math.round(s.audioSeconds / 60)} min · {s.language}</span>
          <button
            type="button"
            aria-label={`Delete test set ${s.name}`}
            onClick={() => {
              if (window.confirm(`Delete the test set "${s.name}"? Its past runs stay, but their audio goes.`)) onDelete(s.id);
            }}
            className="ml-auto rounded p-1 text-ink-soft hover:bg-danger-soft hover:text-danger"
          >
            <Trash2 className="size-3.5" aria-hidden />
          </button>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------
// The tab
// ---------------------------------------------------------------------------------------------------

/**
 * Speech recognition eval: transcribe every clip of your own test set with the model that is served right now and
 * score it against what was said (word and character error rate). Run it on the base Whisper and on your
 * fine-tune, then compare the two on the same set. Runs on the server, so the page can be closed.
 */
export function AsrEval() {
  const { engines, loading: enginesLoading } = useSpeechEngines();
  const [modelSel, setModelSel] = useState("");
  const [sets, setSets] = useState<AsrEvalSet[]>([]);
  const [setSel, setSetSel] = useState("");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [runs, setRuns] = useState<AsrEvalRunSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [active, setActive] = useState<AsrEvalRun | null>(null);
  const [compareId, setCompareId] = useState("");
  const [compareRun, setCompareRun] = useState<AsrEvalRun | null>(null);
  const attached = useRef(false);

  const asr = engines?.asr;
  const usable = !!asr && asr.configured && asr.available;
  const models = usable ? asr.models : [];
  const model = models.find((m) => m.id === modelSel)?.id ?? models[0]?.id ?? "";
  const setId = sets.find((s) => s.id === setSel)?.id ?? sets[0]?.id ?? "";
  const selectedSet = sets.find((s) => s.id === setId);

  const loadRuns = useCallback(async () => {
    try {
      const d = (await (await fetch("/api/evals/asr", { cache: "no-store" })).json()) as { runs?: AsrEvalRunSummary[]; sets?: AsrEvalSet[] };
      const list = d.runs ?? [];
      setRuns(list);
      setSets(d.sets ?? []);
      if (!attached.current) {
        attached.current = true;
        const inFlight = list.find((r) => r.status === "running");
        if (inFlight) setActiveId(inFlight.id);
      }
    } catch {
      /* keep whatever is on screen */
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot load on mount; state is set only after the request resolves, and this reattaches to a run still in flight
    void loadRuns();
  }, [loadRuns]);

  // Poll the open run until it finishes.
  useEffect(() => {
    if (!activeId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const d = (await (await fetch(`/api/evals/asr/${activeId}`, { cache: "no-store" })).json()) as { run?: AsrEvalRun };
        if (cancelled || !d.run) return;
        setActive(d.run);
        if (d.run.status === "running") timer = setTimeout(tick, 2000);
        else void loadRuns();
      } catch {
        if (!cancelled) timer = setTimeout(tick, 4000);
      }
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [activeId, loadRuns]);

  useEffect(() => {
    if (!compareId) return;
    let cancelled = false;
    fetch(`/api/evals/asr/${compareId}`, { cache: "no-store" })
      .then((r) => r.json() as Promise<{ run?: AsrEvalRun }>)
      .then((d) => !cancelled && setCompareRun(d.run ?? null))
      .catch(() => !cancelled && setCompareRun(null));
    return () => {
      cancelled = true;
    };
  }, [compareId]);

  const start = async () => {
    setStarting(true);
    setError(null);
    setActive(null);
    try {
      const res = await fetch("/api/evals/asr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model, setId }),
      });
      const data = (await res.json()) as { runId?: string; error?: string };
      if (!res.ok || !data.runId) throw new Error(data.error || `Failed to start the eval (${res.status})`);
      setCompareId("");
      setCompareRun(null);
      setActiveId(data.runId);
      void loadRuns();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start the eval");
    } finally {
      setStarting(false);
    }
  };

  const removeRun = async (id: string) => {
    await fetch(`/api/evals/asr/${id}`, { method: "DELETE" }).catch(() => {});
    if (id === activeId) {
      setActiveId(null);
      setActive(null);
    }
    if (id === compareId) {
      setCompareId("");
      setCompareRun(null);
    }
    void loadRuns();
  };

  const removeSet = async (id: string) => {
    const res = await fetch(`/api/evals/asr/sets/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
    if (!res || !res.ok) setError("Could not delete the test set");
    void loadRuns();
  };

  const running = active?.status === "running";
  const comparable = runs.filter((r) => r.status === "done" && r.id !== activeId && active && r.setId === active.setId);

  return (
    <div className="space-y-4">
      {DEMO_MODE ? (
        <div role="note" className="space-y-1 rounded-md border border-border bg-surface-2 px-3 py-2 text-[11px] text-ink-soft">
          <p>
            Demo data. The error rates, the response times and the paired comparison are measured results from a real test run; the clip rows and the
            other details are illustrative.
          </p>
          <p>{DEMO_AUDIO_NOTE}</p>
        </div>
      ) : null}
      <div className="rounded-xl border border-border bg-surface p-4">
        <div className="mb-3 flex items-center gap-1.5">
          <Mic className="size-4 text-primary" aria-hidden />
          <h2 className="text-sm font-semibold text-primary">Speech recognition eval (your own recordings)</h2>
          <InfoTip label="About speech recognition eval">
            Each clip of a test set has a recording and what was said in it. The model that is <strong>served right now</strong>{" "}
            transcribes every clip, and the transcript is compared with the reference: <strong>WER</strong> is the share of words
            that are wrong, missed or extra, <strong>CER</strong> the same for characters. Run it on the base model and on your
            fine-tune, then compare them on the same set. Two clips are sent at a time. A clip whose request fails is not counted as a mistake.
          </InfoTip>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-[13px] font-medium text-ink">Model (served)</span>
            <select value={model} onChange={(e) => setModelSel(e.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-2 text-[13px]">
              {enginesLoading ? <option value="">Loading…</option> : null}
              {!enginesLoading && models.length === 0 ? <option value="">{usable ? "No model is served" : "—"}</option> : null}
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[13px] font-medium text-ink">Test set</span>
            <select value={setId} onChange={(e) => setSetSel(e.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-2 text-[13px]">
              {sets.length === 0 ? <option value="">No test set yet</option> : null}
              {sets.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} · {s.rows} clips
                </option>
              ))}
            </select>
          </label>
        </div>

        {!enginesLoading && !usable ? (
          <p className="mt-2 text-[12px] text-ink-soft">
            {asr?.configured ? "The speech engine is not answering right now." : "Speech recognition is not set up."} Serve a Whisper model in{" "}
            <a href="/deploy?tab=speech" className="font-medium text-primary hover:underline">
              Deploy
            </a>
            .
          </p>
        ) : null}
        {usable && models.length === 0 ? (
          <p className="mt-2 text-[12px] text-ink-soft">
            Nothing to grade yet: serve a Whisper model in{" "}
            <a href="/deploy?tab=speech" className="font-medium text-primary hover:underline">
              Deploy
            </a>
            .
          </p>
        ) : null}

        <div className="mt-3 space-y-2">
          <AddTestSet
            onAdded={(s) => {
              setSets((cur) => [s, ...cur.filter((x) => x.id !== s.id)]);
              setSetSel(s.id);
              void loadRuns();
            }}
          />
          <SetList sets={sets} selectedId={setId} onDelete={removeSet} />
        </div>

        {error ? (
          <div role="alert" className="mt-3 rounded-md border border-danger-border bg-danger-soft px-3 py-2 text-[13px] text-danger">
            {error}
          </div>
        ) : null}

        <div className="mt-4 flex items-center gap-3">
          <Button type="button" onClick={start} disabled={starting || running || !model || !setId || !usable}>
            {starting || running ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
            {running ? "Running…" : "Run eval"}
          </Button>
          {selectedSet ? <span className="text-[11px] text-ink-soft">Sends {selectedSet.rows} clips to the model.</span> : null}
        </div>
      </div>

      {active ? (
        <div className="rounded-xl border border-border bg-surface p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-primary">Result</h3>
            <span className="font-mono text-[11px] text-ink-soft">{active.model}</span>
            <span className="text-[11px] text-ink-faint">on {active.setName}</span>
          </div>
          {active.status === "running" ? (
            <div role="status" className="space-y-1">
              <Progress value={active.progress.total ? (active.progress.completed / active.progress.total) * 100 : 0} className="h-1.5" />
              <p className="text-[11px] text-ink-soft">
                {active.progress.completed} of {active.progress.total} clips transcribed
                {active.progress.errors > 0 ? ` · ${active.progress.errors} request errors` : ""}…
              </p>
            </div>
          ) : active.status === "done" ? (
            <Report run={active} />
          ) : (
            <div role="alert" className="rounded-md border border-danger-border bg-danger-soft px-3 py-2 text-[13px] text-danger">
              {active.status === "interrupted" ? "This run was interrupted (the app restarted). Run it again." : active.error || "The eval failed."}
            </div>
          )}
        </div>
      ) : null}

      {active?.status === "done" && comparable.length > 0 ? (
        <div className="rounded-xl border border-border bg-surface p-4">
          <label className="mb-2 flex flex-wrap items-center gap-2 text-[13px] font-medium text-ink">
            Compare with another run on the same test set
            <select
              value={compareId}
              onChange={(e) => {
                setCompareRun(null);
                setCompareId(e.target.value);
              }}
              className="h-8 rounded-md border border-input bg-background px-2 text-[12px] font-normal"
            >
              <option value="">Choose a run (A, the baseline)…</option>
              {comparable.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.model} · {when(r.startedAt)}
                </option>
              ))}
            </select>
          </label>
          {compareRun ? <Compare a={compareRun} b={active} /> : null}
        </div>
      ) : null}

      <History runs={runs} activeId={activeId} onOpen={setActiveId} onDelete={removeRun} />
    </div>
  );
}
