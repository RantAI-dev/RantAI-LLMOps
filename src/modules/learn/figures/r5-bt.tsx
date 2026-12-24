"use client";

import { useMemo, useState } from "react";

import { FigButton, Slider } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { LinePlot } from "@/modules/learn/figures/line-plot";
import { Row } from "@/modules/learn/figures/rl-grid";
import { css, mix, useThemeColors } from "@/modules/learn/figures/use-theme-colors";
import { BT_NAMES, BT_TRUE, btData, btFit } from "@/modules/learn/lib/rl";

const K = BT_TRUE.length;
const LAB = 18;
const CS = 38;
const MS = LAB + K * CS;

/** A reward model from nothing but "this one is better": a Bradley-Terry fit (lesson R5). */
export default function R5Bt() {
  const [M, setM] = useState(120);
  const [flip, setFlip] = useState(0.1);
  const [seed, setSeed] = useState(4);
  const pal = useThemeColors();
  const pairs = useMemo(() => btData(BT_TRUE, M, flip, seed), [M, flip, seed]);
  const fit = useMemo(() => btFit(K, pairs), [pairs]);
  const mT = BT_TRUE.reduce<number>((p, q) => p + q, 0) / K;
  const tc = BT_TRUE.map((v) => v - mT);
  const win = useMemo(() => {
    const w = Array.from({ length: K }, () => new Array<number>(K).fill(0));
    const t = Array.from({ length: K }, () => new Array<number>(K).fill(0));
    for (const [a, b] of pairs) {
      w[a][b]++;
      t[a][b]++;
      t[b][a]++;
    }
    return { w, t };
  }, [pairs]);
  let ok = 0;
  let all = 0;
  for (let i = 0; i < K; i++) for (let j = i + 1; j < K; j++) {
    all++;
    if (Math.sign(fit.r[j] - fit.r[i]) === Math.sign(BT_TRUE[j] - BT_TRUE[i])) ok++;
  }
  const clampY = (v: number) => Math.max(-2.2, Math.min(2.2, v));
  return (
    <FigureFrame
      id="r5-bt"
      title="A reward model from nothing but ‘this one is better’"
      tag="Computed live"
      caption="Six answers have hidden rewards (rings). A rater is shown two and prefers i with probability sigma(r_i - r_j); with probability equal to the label noise the recorded winner is then flipped. The dots are the rewards that maximise the likelihood of the recorded choices (a Bradley-Terry fit), centred on zero because only differences count."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="comparisons" value={M} min={10} max={2000} step={10} digits={0} onChange={setM} labelWidth="w-28" />
          <Slider label="label noise" value={flip} min={0} max={0.45} step={0.01} format={(v) => `${Math.round(v * 100)} %`} onChange={setFlip} labelWidth="w-28" />
          <div>
            <FigButton onClick={() => setSeed((s) => s + 1)}>New raters</FigButton>
          </div>
        </div>
        <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,300px)]">
          <div>
            <LinePlot
              frame={{ w: 480, h: 280, l: 50, r: 12, t: 22, b: 30 }}
              x={[-0.5, K - 0.5]}
              y={[-2.2, 2.2]}
              xTicks={[]}
              yTicks={[-2, -1, 0, 1, 2]}
              yLabel="reward (centred)"
              label="Hidden reward of each of six answers (rings) and the reward the fit recovers (dots)"
              series={[]}
            >
              {(s) => (
                <g>
                  {BT_TRUE.map((_, i) => (
                    <g key={i}>
                      <line x1={s.X(i)} x2={s.X(i)} y1={s.Y(clampY(tc[i]))} y2={s.Y(clampY(fit.r[i]))} strokeWidth={1.5} opacity={0.55} className="stroke-primary" />
                      <circle cx={s.X(i)} cy={s.Y(clampY(tc[i]))} r={6} fill="none" strokeWidth={2} className="stroke-ink-soft" />
                      <circle cx={s.X(i)} cy={s.Y(clampY(fit.r[i]))} r={4.5} className="fill-primary" />
                      <text x={s.X(i)} y={s.Y(-2.2) + 14} textAnchor="middle" className="fill-ink text-[11px] font-bold">{BT_NAMES[i]}</text>
                    </g>
                  ))}
                  <circle cx={s.X(-0.2)} cy={s.Y(2.0)} r={5} fill="none" strokeWidth={2} className="stroke-ink-soft" />
                  <text x={s.X(-0.2) + 9} y={s.Y(2.0) + 3.5} className="fill-ink-soft text-[10px]">hidden reward</text>
                  <circle cx={s.X(1.6)} cy={s.Y(2.0)} r={4.5} className="fill-primary" />
                  <text x={s.X(1.6) + 9} y={s.Y(2.0) + 3.5} className="fill-ink-soft text-[10px]">fitted</text>
                </g>
              )}
            </LinePlot>
          </div>
          <div>
            <p className="mb-1 text-[12.5px] font-semibold text-ink">% of the time row beat column</p>
            <svg viewBox={`0 0 ${MS} ${MS}`} role="img" aria-label="For every pair of answers, the percentage of comparisons that the row answer won" className="w-full max-w-[300px]" data-testid="r5-matrix">
              {BT_NAMES.map((n, i) => (
                <g key={n}>
                  <text x={LAB / 2 - 2} y={LAB + i * CS + CS / 2 + 4} textAnchor="middle" className="fill-ink text-[10px] font-bold">{n}</text>
                  <text x={LAB + i * CS + CS / 2} y={LAB / 2 + 3} textAnchor="middle" className="fill-ink text-[10px] font-bold">{n}</text>
                  {BT_NAMES.map((_, j) => {
                    const tot = win.t[i][j];
                    const v = i === j || !tot ? null : win.w[i][j] / tot;
                    const x = LAB + j * CS;
                    const y = LAB + i * CS;
                    return (
                      <g key={j}>
                        <rect x={x + 1} y={y + 1} width={CS - 2} height={CS - 2} fill={v == null ? css(pal.surface2) : css(mix(pal.card, v >= 0.5 ? pal.info : pal.warning, 0.7 * Math.abs(2 * v - 1)))} />
                        {v != null ? (
                          <text x={x + CS / 2} y={y + CS / 2 + 3.5} textAnchor="middle" className="fill-ink font-mono text-[9.5px]">{(100 * v).toFixed(0)}</text>
                        ) : null}
                      </g>
                    );
                  })}
                </g>
              ))}
            </svg>
            <div className="mt-2 space-y-0.5" data-testid="r5bt-readout">
              <Row k="comparisons" v={String(M)} />
              <Row k="log-lik. / comparison" v={(fit.ll / pairs.length).toFixed(3)} />
              <Row k="pairs in the right order" v={`${ok} of ${all}`} strong tone="text-primary" />
              <Row k="fitted spread / true" v={((Math.max(...fit.r) - Math.min(...fit.r)) / (Math.max(...tc) - Math.min(...tc))).toFixed(2)} />
            </div>
          </div>
        </div>
      </div>
    </FigureFrame>
  );
}
