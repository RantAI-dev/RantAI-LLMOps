"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Loader2, Plus, Trash2, Volume2 } from "lucide-react";

import { DEMO_AUDIO_NOTE, DemoAudio } from "@/components/demo-audio";
import { Button } from "@/components/ui/button";
import { DEMO_MODE } from "@/lib/demo";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { InfoTip } from "@/components/ui/tooltip";
import { compareTtsRuns, TtsCompareError, type TtsCasePair, type TtsComparison } from "@/lib/speech-metrics";
import { TTS_FLAGS, type TtsCase, type TtsFlag, type TtsRating, type TtsReport } from "@/lib/tts-eval";
import type { TtsEvalSet } from "@/lib/tts-eval-set-store";
import type { TtsEvalRun, TtsEvalRunSummary } from "@/lib/tts-eval-store";
import { cn } from "@/lib/utils";
import { useSpeechEngines } from "@/modules/playground/hooks/use-speech-engines";

const pct = (n: number, digits = 1) => `${(n * 100).toFixed(digits)}%`;
const when = (t: number) => new Date(t).toLocaleString("id-ID", { dateStyle: "short", timeStyle: "short" });
const signed = (n: number) => `${n > 0 ? "+" : ""}${(n * 100).toFixed(1)}`;
const secs = (ms: number) => `${(ms / 1000).toFixed(2)} s`;

const STATUS_LABEL: Record<TtsEvalRun["status"], string> = { running: "running", done: "done", error: "failed", interrupted: "interrupted" };

const FLAG_LABEL: Record<TtsFlag, string> = {
  silent: "silent",
  clipped: "clipped",
  too_short: "too short for the text",
  too_long: "too long for the text",
};

const audioUrl = (runId: string, n: number) => `/api/evals/tts/${encodeURIComponent(runId)}/audio?n=${n}`;

/** What the voice said for one sentence of a run. Loads nothing until played; a note when the audio is gone. */
function Clip({ runId, n }: { runId: string; n: number }) {
  const [broken, setBroken] = useState(false);
  if (DEMO_MODE) return <DemoAudio label={`Speech for sentence ${n + 1}`} />;
  if (broken) return <span className="text-[10px] text-ink-faint">audio unavailable</span>;
  return <audio controls preload="none" src={audioUrl(runId, n)} onError={() => setBroken(true)} className="h-8 w-44" aria-label={`Speech for sentence ${n + 1}`} />;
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

type Show = "worst" | "flagged" | "errors";
const PAGE = 25;

function FlagBadges({ flags }: { flags: TtsFlag[] }) {
  if (flags.length === 0) return <span className="text-ink-faint">—</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {flags.map((f) => (
        <span key={f} className="rounded bg-warning-soft px-1.5 py-0.5 text-[10px] font-semibold text-warning">
          {FLAG_LABEL[f]}
        </span>
      ))}
    </span>
  );
}

function CaseTable({ run, onRate }: { run: TtsEvalRun; onRate: (id: number, rating: TtsRating | null) => Promise<void> }) {
  const [show, setShow] = useState<Show>("worst");
  const [limit, setLimit] = useState(PAGE);
  const [rateError, setRateError] = useState<string | null>(null);
  const cases = useMemo(() => run.cases ?? [], [run.cases]);
  const rows = useMemo(() => {
    if (show === "errors") return cases.filter((c) => c.error);
    const scored = cases.filter((c) => !c.error);
    const list = show === "flagged" ? scored.filter((c) => c.flags.length > 0) : scored;
    // Highest character error rate first; ties broken by the number of edits, then position, so the order is stable.
    return [...list].sort((a, b) => b.cer - a.cer || b.charEdits - a.charEdits || a.id - b.id);
  }, [cases, show]);
  const rate = async (c: TtsCase, value: string) => {
    setRateError(null);
    try {
      await onRate(c.id, value === "" ? null : (Number(value) as TtsRating));
    } catch (err) {
      setRateError(err instanceof Error ? err.message : "Could not save the rating");
    }
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <h3 className="mr-1 text-[12px] font-medium text-ink-soft">Sentences</h3>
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
            <option value="flagged">only sentences with an audio flag</option>
            <option value="errors">only request errors</option>
          </select>
        </label>
        <span className="text-[11px] text-ink-faint">{rows.length} of {cases.length}</span>
      </div>
      {rateError ? (
        <p role="alert" className="text-[12px] text-danger">
          {rateError}
        </p>
      ) : null}
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-[12px]">
          <thead className="bg-surface-2 text-ink-soft">
            <tr>
              {["Sentence", "Judge heard", "CER", "Flags", "Audio", "Rating"].map((h) => (
                <th key={h} className="whitespace-nowrap px-3 py-1.5 text-left font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((c) => (
              <tr key={c.id} className="border-t border-border align-top">
                <td className="max-w-[14rem] px-3 py-1.5 text-ink">
                  <span className="line-clamp-4 break-words" title={c.text}>{c.text}</span>
                </td>
                <td className="max-w-[14rem] px-3 py-1.5 text-ink">
                  {c.error ? <span className="text-warning">{c.error}</span> : <span className="line-clamp-4 break-words" title={c.hyp}>{c.hyp || <em className="text-ink-faint">nothing</em>}</span>}
                </td>
                <td className="whitespace-nowrap px-3 py-1.5 tabular-nums">
                  {c.error ? <span className="rounded bg-warning-soft px-1.5 py-0.5 text-[10px] font-semibold text-warning">no answer (error)</span> : pct(c.cer, 0)}
                </td>
                <td className="px-3 py-1.5">{c.error ? null : <FlagBadges flags={c.flags} />}</td>
                <td className="px-3 py-1.5">{c.error ? null : <Clip runId={run.id} n={c.id} />}</td>
                <td className="px-3 py-1.5">
                  {c.error ? null : (
                    <select
                      aria-label={`Rate sentence ${c.id + 1}`}
                      value={c.rating ?? ""}
                      onChange={(e) => void rate(c, e.target.value)}
                      className="h-7 rounded-md border border-input bg-background px-1 text-[12px]"
                    >
                      <option value="">—</option>
                      {[1, 2, 3, 4, 5].map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                  )}
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-4 text-center text-ink-soft">
                  {show === "flagged" ? "No audio flags here." : "Nothing matches."}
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

const cerTone = (v: number): Tone => (v <= 0.1 ? "good" : v > 0.4 ? "bad" : "neutral");

function flagSummary(r: TtsReport): string {
  const parts = TTS_FLAGS.filter((f) => r.flagged[f] > 0).map((f) => `${r.flagged[f]} ${FLAG_LABEL[f]}`);
  return parts.length ? parts.join(" · ") : "none flagged";
}

function Report({ run, onRate }: { run: TtsEvalRun; onRate: (id: number, rating: TtsRating | null) => Promise<void> }) {
  const r = run.report;
  if (!r) return null;
  const flaggedTotal = TTS_FLAGS.reduce((n, f) => n + r.flagged[f], 0);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Metric label="Character error rate (CER)" value={pct(r.cer)} hint="lower is better · what the judge heard against the sentence" tone={cerTone(r.cer)} />
        <Metric label="Word error rate (WER)" value={pct(r.wer)} hint={`${r.sub} wrong, ${r.del} missed, ${r.ins} extra words`} />
        <Metric label="Sentences scored" value={`${r.scored} / ${r.rows}`} hint={`judged by ${run.judgeModel}`} />
        <Metric
          label="Speed"
          value={`${r.rtf.toFixed(2)}x`}
          hint={`real-time factor (below 1 is faster than the speech) · median ${secs(r.medianSynthMs)} · p90 ${secs(r.p90SynthMs)} per sentence`}
        />
        <Metric label="Audio flags" value={String(flaggedTotal)} hint={flagSummary(r)} tone={r.flagged.silent > 0 ? "bad" : "neutral"} />
        {r.mosLite ? <Metric label="Your ratings (1 to 5)" value={r.mosLite.mean.toFixed(2)} hint={`mean of ${r.mosLite.n} rated sentence${r.mosLite.n === 1 ? "" : "s"} · your opinion, not an automatic score`} /> : null}
      </div>
      {r.errors > 0 ? (
        <div role="alert" className="rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-[12px] text-warning">
          {r.errors} of {r.rows} sentences could not be spoken and transcribed and are not counted
          {run.errorSample ? ` (${run.errorSample})` : ""}. The numbers cover the other {r.scored} sentences.
        </div>
      ) : null}
      <p className="text-[11px] text-ink-soft">
        Round-trip CER measures how intelligible the speech is to the speech recognition model. It does not measure how natural the voice sounds. Text is compared after lower-casing
        and dropping punctuation; numbers are spoken as words but scored as written. To judge naturalness, listen and rate a few sentences.
      </p>
      {run.cases ? <CaseTable run={run} onRate={onRate} /> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------
// Compare
// ---------------------------------------------------------------------------------------------------

const VERDICT: Record<TtsComparison["verdict"], string> = {
  better: "better, beyond the measurement error",
  worse: "worse, beyond the measurement error",
  "no clear difference": "no clear difference (the interval includes zero)",
};

function Pairs({ title, pairs, runId, tone }: { title: string; pairs: TtsCasePair[]; runId: string; tone: "good" | "bad" }) {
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
              <Clip runId={runId} n={p.id} />
              <p><span className="text-ink-faint">sentence </span>{p.text}</p>
              <p><span className="text-ink-faint">A heard ({pct(p.cerA, 0)}) </span>{p.a || "—"}</p>
              <p><span className="text-ink-faint">B heard ({pct(p.cerB, 0)}) </span>{p.b || "—"}</p>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

const mosCell = (r: TtsEvalRun["report"]) => (r?.mosLite ? `${r.mosLite.mean.toFixed(2)} (n = ${r.mosLite.n})` : "not rated");

/** Two runs on the same text set with the same judge (A the baseline, usually the base voice; B the one being judged, usually the fine-tune). */
function Compare({ a, b }: { a: TtsEvalRun; b: TtsEvalRun }) {
  const local = useMemo(() => {
    // The online demo has no per-clip data behind its runs, so the measured comparison comes from the server.
    if (DEMO_MODE) return {} as { cmp?: TtsComparison; error?: string };
    try {
      return { cmp: compareTtsRuns(a, b) };
    } catch (err) {
      return { error: err instanceof TtsCompareError ? err.message : "These runs cannot be compared." };
    }
  }, [a, b]);
  const [remote, setRemote] = useState<{ cmp?: TtsComparison; error?: string }>({});
  useEffect(() => {
    if (!DEMO_MODE) return;
    let cancelled = false;
    fetch(`/api/evals/tts/compare?a=${encodeURIComponent(a.id)}&b=${encodeURIComponent(b.id)}`, { cache: "no-store" })
      .then((r) => r.json() as Promise<{ comparison?: TtsComparison; error?: string }>)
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
              <td className="px-3 py-1.5 font-medium text-ink">CER</td>
              <td className="px-3 py-1.5 tabular-nums">{ra ? pct(ra.cer) : "—"}</td>
              <td className="px-3 py-1.5 tabular-nums">{rb ? pct(rb.cer) : "—"}</td>
              <td className={cn("px-3 py-1.5 tabular-nums", tone)}>
                {signed(cmp.deltaCer)} points
                <span className="block text-[10px]">95% interval {signed(cmp.ci.low)} to {signed(cmp.ci.high)}</span>
                <span className="block text-[10px]">{VERDICT[cmp.verdict]}</span>
              </td>
            </tr>
            <tr className="border-t border-border">
              <td className="px-3 py-1.5 font-medium text-ink">WER</td>
              <td className="px-3 py-1.5 tabular-nums">{ra ? pct(ra.wer) : "—"}</td>
              <td className="px-3 py-1.5 tabular-nums">{rb ? pct(rb.wer) : "—"}</td>
              <td className="px-3 py-1.5 tabular-nums text-ink-soft">{signed(cmp.deltaWer)} points</td>
            </tr>
            <tr className="border-t border-border">
              <td className="px-3 py-1.5 font-medium text-ink">Median time per sentence</td>
              <td className="px-3 py-1.5 tabular-nums">{ra ? secs(ra.medianSynthMs) : "—"}</td>
              <td className="px-3 py-1.5 tabular-nums">{rb ? secs(rb.medianSynthMs) : "—"}</td>
              <td className="px-3 py-1.5 tabular-nums text-ink-soft">
                {ra?.medianSynthMs && rb?.medianSynthMs ? `${(rb.medianSynthMs / ra.medianSynthMs).toFixed(2)}x the median of A` : "—"}
              </td>
            </tr>
            <tr className="border-t border-border">
              <td className="px-3 py-1.5 font-medium text-ink">Your ratings</td>
              <td className="px-3 py-1.5 tabular-nums">{mosCell(ra)}</td>
              <td className="px-3 py-1.5 tabular-nums">{mosCell(rb)}</td>
              <td className="px-3 py-1.5 text-ink-soft">a small personal sample: no interval is given</td>
            </tr>
            <tr className="border-t border-border">
              <td className="px-3 py-1.5 font-medium text-ink">Sentences compared</td>
              <td colSpan={3} className="px-3 py-1.5 text-ink-soft">
                {cmp.rows} sentences scored in both runs: {cmp.better} improved, {cmp.worse} got worse, {cmp.same} unchanged. Both were judged by {a.judgeModel}.
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <Pairs title={`Most improved (${cmp.topImproved.length})`} pairs={cmp.topImproved} runId={b.id} tone="good" />
      <Pairs title={`Most worsened (${cmp.topWorsened.length})`} pairs={cmp.topWorsened} runId={b.id} tone="bad" />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------------------------------

function History({ runs, activeId, onOpen, onDelete }: { runs: TtsEvalRunSummary[]; activeId: string | null; onOpen: (id: string) => void; onDelete: (id: string) => void }) {
  if (runs.length === 0) return null;
  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      <h3 className="mb-2 text-sm font-semibold text-primary">Run history</h3>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-[12px]">
          <thead className="bg-surface-2 text-ink-soft">
            <tr>
              {["Time", "Voice", "Judge", "Text set", "Status", "CER", "WER", "Sentences", "Errors", "Speed", ""].map((h) => (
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
                <td className="max-w-[12rem] truncate px-3 py-1.5 font-mono text-[11px] text-ink" title={r.model}>{r.model}</td>
                <td className="max-w-[12rem] truncate px-3 py-1.5 font-mono text-[11px] text-ink-soft" title={r.judgeModel}>{r.judgeModel}</td>
                <td className="max-w-[10rem] truncate px-3 py-1.5 text-ink-soft" title={r.setName}>{r.setName}</td>
                <td className="whitespace-nowrap px-3 py-1.5">
                  <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-medium", r.status === "done" ? "bg-success-soft text-success" : r.status === "running" ? "bg-primary-soft text-primary" : "bg-danger-soft text-danger")}>
                    {STATUS_LABEL[r.status]}
                    {r.status === "running" ? ` ${r.progress.completed}/${r.progress.total}` : ""}
                  </span>
                </td>
                <td className="px-3 py-1.5 tabular-nums">{r.report ? pct(r.report.cer) : "—"}</td>
                <td className="px-3 py-1.5 tabular-nums">{r.report ? pct(r.report.wer) : "—"}</td>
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
// Text sets
// ---------------------------------------------------------------------------------------------------

const MAX_FILE_KB = 1024;

/** Upload a JSONL file of sentences (one per line). Checked again by the server; the numbers note comes back from it. */
function AddTextSet({ onAdded }: { onAdded: (set: TtsEvalSet, warning: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [language, setLanguage] = useState("id");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canAdd = !busy && name.trim().length > 0 && file !== null;

  const add = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      if (file.size > MAX_FILE_KB * 1024) throw new Error(`The file is larger than ${MAX_FILE_KB} KB.`);
      const form = new FormData();
      form.append("name", name.trim());
      form.append("language", language.trim() || "id");
      form.append("file", file, file.name);
      const res = await fetch("/api/evals/tts/sets", { method: "POST", body: form });
      const data = (await res.json()) as { set?: TtsEvalSet; warning?: string | null; error?: string };
      if (!res.ok || !data.set) throw new Error(data.error || `Could not add the text set (${res.status})`);
      onAdded(data.set, data.warning ?? null);
      setOpen(false);
      setName("");
      setFile(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add the text set");
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1 text-[12px] font-medium text-primary hover:underline">
        <Plus className="size-3.5" aria-hidden /> Add a text set
      </button>
    );
  }
  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-[12px] font-medium text-ink">Text set name</span>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. fleurs-id-tts-100" disabled={busy} />
        </label>
        <label className="block">
          <span className="mb-1 block text-[12px] font-medium text-ink">Language (code)</span>
          <Input value={language} onChange={(e) => setLanguage(e.target.value)} placeholder="id" maxLength={3} disabled={busy} />
        </label>
      </div>
      <label className="block">
        <span className="mb-1 block text-[12px] font-medium text-ink">
          JSONL file, one sentence per line: <code>{`{"text": "Selamat pagi."}`}</code> (2 to 300 characters, up to 500 sentences). The voice speaks every line.
        </span>
        <input
          type="file"
          accept=".jsonl,.json,.txt,application/json,text/plain"
          disabled={busy}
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
          {busy ? "Uploading…" : "Add text set"}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function SetList({ sets, selectedId, onDelete }: { sets: TtsEvalSet[]; selectedId: string; onDelete: (id: string) => void }) {
  if (sets.length === 0) return null;
  return (
    <div className="divide-y divide-border rounded-md border border-border">
      {sets.map((s) => (
        <div key={s.id} className={cn("flex flex-wrap items-center gap-2 px-3 py-1.5 text-[12px]", s.id === selectedId && "bg-primary-soft/30")}>
          <span className="font-medium text-ink">{s.name}</span>
          <span className="text-ink-soft">{s.rows} sentences · {s.chars} characters · {s.language}</span>
          {s.rowsWithDigits ? <span className="text-warning">{s.rowsWithDigits} with numbers</span> : null}
          <button
            type="button"
            aria-label={`Delete text set ${s.name}`}
            onClick={() => {
              if (window.confirm(`Delete the text set "${s.name}"? Its past runs stay.`)) onDelete(s.id);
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
 * Text-to-speech eval: the voice that is served right now speaks every sentence of your text set, a served speech
 * recognition model (the judge) writes down what it heard, and the two texts are compared (character and word
 * error rate). Run it on the base voice and on your fine-tune, then compare them on the same set with the same judge.
 * Runs on the server, so the page can be closed.
 */
export function TtsEval() {
  const { engines, loading: enginesLoading } = useSpeechEngines();
  const [modelSel, setModelSel] = useState("");
  const [judgeSel, setJudgeSel] = useState("");
  const [seedText, setSeedText] = useState("");
  const [sets, setSets] = useState<TtsEvalSet[]>([]);
  const [setSel, setSetSel] = useState("");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [runs, setRuns] = useState<TtsEvalRunSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [active, setActive] = useState<TtsEvalRun | null>(null);
  const [compareId, setCompareId] = useState("");
  const [compareRun, setCompareRun] = useState<TtsEvalRun | null>(null);
  const attached = useRef(false);

  const tts = engines?.tts;
  const asr = engines?.asr;
  const ttsUsable = !!tts && tts.configured && tts.available;
  const asrUsable = !!asr && asr.configured && asr.available;
  const voices = ttsUsable ? tts.models : [];
  const judges = asrUsable ? asr.models : [];
  const model = voices.find((m) => m.id === modelSel)?.id ?? voices[0]?.id ?? "";
  const judge = judges.find((m) => m.id === judgeSel)?.id ?? judges[0]?.id ?? "";
  const setId = sets.find((s) => s.id === setSel)?.id ?? sets[0]?.id ?? "";
  const selectedSet = sets.find((s) => s.id === setId);
  const seedOk = seedText.trim() === "" || /^\d{1,10}$/.test(seedText.trim());

  const loadRuns = useCallback(async () => {
    try {
      const d = (await (await fetch("/api/evals/tts", { cache: "no-store" })).json()) as { runs?: TtsEvalRunSummary[]; sets?: TtsEvalSet[] };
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
        const d = (await (await fetch(`/api/evals/tts/${activeId}`, { cache: "no-store" })).json()) as { run?: TtsEvalRun };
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
    fetch(`/api/evals/tts/${compareId}`, { cache: "no-store" })
      .then((r) => r.json() as Promise<{ run?: TtsEvalRun }>)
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
      const body: Record<string, unknown> = { model, setId, judgeModel: judge };
      if (seedText.trim() !== "") body.seed = Number(seedText.trim());
      const res = await fetch("/api/evals/tts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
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
    await fetch(`/api/evals/tts/${id}`, { method: "DELETE" }).catch(() => {});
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
    const res = await fetch(`/api/evals/tts/sets/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
    if (!res || !res.ok) setError("Could not delete the text set");
    void loadRuns();
  };

  /** Save a rating, then show it: the server answers with the report it rebuilt (the mean of the ratings). */
  const rate = async (caseId: number, rating: TtsRating | null) => {
    if (!active) return;
    const res = await fetch(`/api/evals/tts/${active.id}/cases/${caseId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rating }),
    });
    const data = (await res.json().catch(() => ({}))) as { report?: TtsReport; error?: string };
    if (!res.ok || !data.report) throw new Error(data.error || `Could not save the rating (${res.status})`);
    const report = data.report;
    setActive((cur) =>
      cur && cur.id === active.id
        ? { ...cur, report, cases: cur.cases?.map((c) => (c.id === caseId ? { ...c, rating: rating ?? undefined } : c)) }
        : cur
    );
  };

  const running = active?.status === "running";
  // Only runs on the same text set AND judged by the same speech recognition model can be compared.
  const comparable = runs.filter((r) => r.status === "done" && r.id !== activeId && active && r.setId === active.setId && r.judgeModel === active.judgeModel);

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
          <Volume2 className="size-4 text-primary" aria-hidden />
          <h2 className="text-sm font-semibold text-primary">Text to speech eval (your own sentences)</h2>
          <InfoTip label="About text to speech eval">
            The voice that is <strong>served right now</strong> speaks every sentence of a text set. A speech recognition model, the
            <strong> judge</strong>, writes down what it heard, and that is compared with the sentence: <strong>CER</strong> is the share of
            characters that are wrong, missed or extra, <strong>WER</strong> the same for words. Round-trip CER measures how intelligible the
            speech is to the judge. It does not measure how natural the voice sounds, so you can also listen and rate sentences from 1 to 5.
            Run it on the base voice and on your fine-tune with the same judge, then compare them. Two sentences are sent at a time. A sentence whose request fails is not counted as a mistake.
          </InfoTip>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-[13px] font-medium text-ink">Voice (served)</span>
            <select value={model} onChange={(e) => setModelSel(e.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-2 text-[13px]">
              {enginesLoading ? <option value="">Loading…</option> : null}
              {!enginesLoading && voices.length === 0 ? <option value="">{ttsUsable ? "No voice is served" : "—"}</option> : null}
              {voices.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[13px] font-medium text-ink">Judge (speech recognition, served)</span>
            <select value={judge} onChange={(e) => setJudgeSel(e.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-2 text-[13px]">
              {enginesLoading ? <option value="">Loading…</option> : null}
              {!enginesLoading && judges.length === 0 ? <option value="">{asrUsable ? "No model is served" : "—"}</option> : null}
              {judges.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[13px] font-medium text-ink">Text set</span>
            <select value={setId} onChange={(e) => setSetSel(e.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-2 text-[13px]">
              {sets.length === 0 ? <option value="">No text set yet</option> : null}
              {sets.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} · {s.rows} sentences
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[13px] font-medium text-ink">Seed (optional)</span>
            <Input value={seedText} onChange={(e) => setSeedText(e.target.value)} placeholder="0" inputMode="numeric" aria-invalid={!seedOk} />
            {!seedOk ? <span className="mt-1 block text-[11px] text-danger">Use a whole number, or leave it empty.</span> : null}
          </label>
        </div>

        {!enginesLoading && !ttsUsable ? (
          <p className="mt-2 text-[12px] text-ink-soft">
            {tts?.configured ? "The text-to-speech engine is not answering right now." : "Text to speech is not set up."} Serve a voice in{" "}
            <a href="/deploy?tab=speech" className="font-medium text-primary hover:underline">
              Deploy → Speech
            </a>
            .
          </p>
        ) : null}
        {ttsUsable && voices.length === 0 ? (
          <p className="mt-2 text-[12px] text-ink-soft">
            Nothing to grade yet: serve a voice in{" "}
            <a href="/deploy?tab=speech" className="font-medium text-primary hover:underline">
              Deploy → Speech
            </a>
            .
          </p>
        ) : null}
        {!enginesLoading && !asrUsable ? (
          <p className="mt-2 text-[12px] text-ink-soft">
            {asr?.configured ? "The speech recognition engine is not answering right now." : "Speech recognition is not set up."} The judge listens to the voice, so serve a Whisper model in{" "}
            <a href="/deploy?tab=speech" className="font-medium text-primary hover:underline">
              Deploy → Speech
            </a>
            .
          </p>
        ) : null}
        {asrUsable && judges.length === 0 ? <p className="mt-2 text-[12px] text-ink-soft">No judge is served: serve a Whisper model first.</p> : null}

        <div className="mt-3 space-y-2">
          <AddTextSet
            onAdded={(s, warning) => {
              setSets((cur) => [s, ...cur.filter((x) => x.id !== s.id)]);
              setSetSel(s.id);
              setNotice(warning);
              void loadRuns();
            }}
          />
          <SetList sets={sets} selectedId={setId} onDelete={removeSet} />
        </div>

        {notice ? (
          <p role="status" className="mt-3 rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-[12px] text-warning">
            {notice}
          </p>
        ) : null}
        {error ? (
          <div role="alert" className="mt-3 rounded-md border border-danger-border bg-danger-soft px-3 py-2 text-[13px] text-danger">
            {error}
          </div>
        ) : null}

        <div className="mt-4 flex items-center gap-3">
          <Button type="button" onClick={start} disabled={starting || running || !model || !judge || !setId || !ttsUsable || !asrUsable || !seedOk}>
            {starting || running ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
            {running ? "Running…" : "Run eval"}
          </Button>
          {selectedSet ? <span className="text-[11px] text-ink-soft">Speaks {selectedSet.rows} sentences and sends each to the judge.</span> : null}
        </div>
      </div>

      {active ? (
        <div className="rounded-xl border border-border bg-surface p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-primary">Result</h3>
            <span className="font-mono text-[11px] text-ink-soft">{active.model}</span>
            <span className="text-[11px] text-ink-faint">on {active.setName} · judge {active.judgeModel} · seed {active.seed}</span>
          </div>
          {active.status === "running" ? (
            <div role="status" className="space-y-1">
              <Progress value={active.progress.total ? (active.progress.completed / active.progress.total) * 100 : 0} className="h-1.5" />
              <p className="text-[11px] text-ink-soft">
                {active.progress.completed} of {active.progress.total} sentences spoken and transcribed
                {active.progress.errors > 0 ? ` · ${active.progress.errors} request errors` : ""}…
              </p>
            </div>
          ) : active.status === "done" ? (
            <Report run={active} onRate={rate} />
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
            Compare with another run on the same text set and judge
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
