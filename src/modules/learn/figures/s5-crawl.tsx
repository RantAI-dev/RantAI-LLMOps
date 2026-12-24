"use client";

import { useMemo, useState } from "react";

import { Check, Seg, Slider } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { DEFAULT_SETTINGS, STAGES, makeCrawl, runPipeline, type PipelineSettings, type StageKey } from "@/modules/learn/lib/minhash";

const PS = { w: 380, h: 300, l: 38, r: 10, t: 10, b: 36 };
const pct = (v: number) => `${Math.round(100 * v)}%`;
const HASHES = ["16", "64", "128", "256"] as const;

/** A toy crawl of 360 pages run through the stages of a real pipeline, with MinHash against the exact Jaccard (lesson S5). */
export default function S5Crawl() {
  const [s, setS] = useState<PipelineSettings>(DEFAULT_SETTINGS);
  const crawl = useMemo(() => makeCrawl(), []);
  const res = useMemo(() => runPipeline(crawl, s), [crawl, s]);
  const near = res.near;
  const max = res.counts[0].docs;
  const fin = res.counts[res.counts.length - 1];
  const X = (v: number) => PS.l + v * (PS.w - PS.l - PS.r);
  const Y = (v: number) => PS.h - PS.b - v * (PS.h - PS.t - PS.b);
  return (
    <FigureFrame
      id="s5-crawl"
      title="From a crawl to a corpus"
      tag="Computed live"
      caption="A toy crawl of 360 pages run through the stages of a real pipeline. Every filter is computed on the words: a language score, repetition and symbol ratios, a classifier, a hash for exact copies, MinHash signatures for near ones. In the scatter, each dot is a pair of documents: its true Jaccard similarity against MinHash's estimate of it."
    >
      <div className="space-y-4">
        <div className="grid gap-x-5 gap-y-2 sm:grid-cols-2 md:grid-cols-4">
          {STAGES.map((st) => (
            <Check key={st.key} label={st.name} checked={s[st.key]} onChange={(v) => setS((p) => ({ ...p, [st.key as StageKey]: v }))} />
          ))}
        </div>
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="near-dup threshold" value={s.thr} min={0.4} max={0.95} step={0.05} onChange={(v) => setS((p) => ({ ...p, thr: v }))} labelWidth="w-36" />
          <Seg label="hashes" value={String(s.k)} onChange={(v) => setS((p) => ({ ...p, k: Number(v) }))} options={HASHES.map((h) => ({ id: h, label: h }))} labelWidth="w-36" />
        </div>
        <div className="grid gap-6 md:grid-cols-2">
          <div>
            <p className="mb-1.5 text-[12.5px] font-semibold text-ink">documents left after each stage</p>
            <ul className="space-y-1.5" data-testid="s5-funnel">
              {res.counts.map((r, i) => (
                <li key={r.name}>
                  <div className="flex justify-between text-[11.5px]">
                    <span className={r.on ? "text-ink" : "text-ink-soft"}>{r.name}</span>
                    <span className={`font-mono ${r.on ? "text-ink" : "text-ink-soft"}`}>{r.docs}</span>
                  </div>
                  <div className="h-3 bg-surface-2">
                    <div className={`h-full ${!r.on ? "bg-border" : i === 0 ? "bg-ink-faint" : i === res.counts.length - 1 ? "bg-success" : "bg-info"}`} style={{ width: `${(100 * r.docs) / max}%` }} />
                  </div>
                  {r.what ? <p className="text-[10px] text-ink-soft">{r.on ? r.what : "switched off"}</p> : null}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[11px] leading-5 text-ink-soft" data-testid="s5-final">{`Kept ${fin.docs} of ${max} pages (${pct(fin.docs / max)}) and ${pct(fin.words / res.counts[0].words)} of the words; ${res.masked} emails or phone numbers masked.`}</p>
          </div>
          <div>
            <p className="mb-1 text-[12.5px] font-semibold text-ink">pairs entering near-dedup: MinHash estimate vs exact Jaccard</p>
            <svg viewBox={`0 0 ${PS.w} ${PS.h}`} role="img" aria-label="Each dot is a pair of pages: its exact Jaccard similarity on the horizontal axis, the MinHash estimate on the vertical axis" className="w-full">
              {[0, 0.25, 0.5, 0.75, 1].map((v) => (
                <g key={v}>
                  <line x1={X(v)} x2={X(v)} y1={Y(0)} y2={Y(1)} className="stroke-border" opacity={0.5} />
                  <line x1={X(0)} x2={X(1)} y1={Y(v)} y2={Y(v)} className="stroke-border" opacity={0.5} />
                  <text x={X(v)} y={Y(0) + 13} textAnchor="middle" className="fill-ink-soft font-mono text-[9.5px]">{v.toFixed(2)}</text>
                  <text x={X(0) - 5} y={Y(v) + 3.5} textAnchor="end" className="fill-ink-soft font-mono text-[9.5px]">{v.toFixed(2)}</text>
                </g>
              ))}
              <rect x={X(0)} y={Y(1)} width={X(1) - X(0)} height={Y(0) - Y(1)} fill="none" className="stroke-ink-faint" />
              <line x1={X(0)} y1={Y(0)} x2={X(1)} y2={Y(1)} strokeDasharray="3 3" className="stroke-ink-faint" />
              <line x1={X(s.thr)} x2={X(s.thr)} y1={Y(0)} y2={Y(1)} strokeDasharray="3 3" className="stroke-primary" />
              <line x1={X(0)} x2={X(1)} y1={Y(s.thr)} y2={Y(s.thr)} strokeDasharray="3 3" className="stroke-primary" />
              {near
                ? near.pts.map(([J, E, fl], i) => <circle key={i} cx={X(J)} cy={Y(E)} r={fl ? 3.2 : 2.4} opacity={fl ? 0.9 : 0.5} className={fl ? "fill-danger" : "fill-info"} />)
                : null}
              <text x={X(0) + 8} y={Y(1) + 12} className="fill-ink-soft text-[9.5px]">↑ estimate</text>
              <text x={(X(0) + X(1)) / 2} y={PS.h - 5} textAnchor="middle" className="fill-ink-soft text-[10px]">exact Jaccard (3-word shingles)</text>
            </svg>
            <p className="flex flex-wrap gap-x-4 text-[11px] text-ink-soft">
              <span><span className="mr-1 inline-block size-2 rounded-full bg-danger" />flagged by LSH + estimate</span>
              <span><span className="mr-1 inline-block size-2 rounded-full bg-info" />not flagged</span>
            </p>
            {near ? (
              <p className="mt-1.5 text-[11px] leading-5 text-ink-soft" data-testid="s5-near">{`${near.bands.b} bands × ${near.bands.r} rows (S-curve midpoint ${near.bands.at.toFixed(2)}). ${near.truePairs} pairs truly ≥ ${s.thr.toFixed(2)}; flagged ${near.found}: ${near.truePairs - near.agree} missed, ${near.found - near.agree} false alarms — out of ${near.pairs.toLocaleString("en-GB")} pairs, none compared one by one.`}</p>
            ) : null}
          </div>
        </div>
        <p className="text-[11px] leading-5 text-ink-soft">The pages are generated from a fixed seed: 12 sites with their own navigation menus, five languages, spam, symbol soup, a few toxic and personal-data tokens, exact and near copies, and a handful of pages that quote the test set. None of it is web data.</p>
      </div>
    </FigureFrame>
  );
}
