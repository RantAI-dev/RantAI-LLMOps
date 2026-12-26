"use client";

import { useState } from "react";

import { FigButton, Seg, Slider } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { LinePlot } from "@/modules/learn/figures/line-plot";
import { css, mix, useThemeColors } from "@/modules/learn/figures/use-theme-colors";
import { clipInit, clipLoss, clipTrain, type ClipState } from "@/modules/learn/lib/vision";

type View = "cos" | "p" | "g";
const SIZES = ["4", "8", "16", "24"] as const;
const R = 110;
const C0 = 130;

/** A contrastive batch on the unit circle: pull the pairs together, push the rest apart (lesson M3). */
export default function M3Clip() {
  const [n, setN] = useState<(typeof SIZES)[number]>("8");
  const [tau, setTau] = useState(0.1);
  const [view, setView] = useState<View>("cos");
  const [st, setSt] = useState<ClipState>(() => clipInit(8, 0.1));
  const pal = useThemeColors();
  const N = st.phi.length;
  const r = clipLoss(st.phi, st.psi, tau);
  const lnN = Math.log(N);
  const S = 240;
  const cell = S / N;
  let gmax = 1e-12;
  if (view === "g") for (let i = 0; i < N * N; i++) gmax = Math.max(gmax, Math.abs(r.G[i]));
  const colour = (i: number, j: number): string => {
    if (view === "p") return css(mix(pal.card, pal.info, Math.min(1, r.P[i * N + j]) * 0.95));
    const v = view === "cos" ? r.cos[i * N + j] : r.G[i * N + j] / gmax;
    return css(mix(pal.card, v < 0 ? pal.warning : pal.info, Math.min(1, Math.abs(v)) * 0.9));
  };
  let posC = 0;
  let negC = 0;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      if (i === j) posC += r.cos[i * N + j];
      else negC += r.cos[i * N + j];
    }
  const ymax = Math.max(lnN * 1.15, ...st.hist.map((p) => p[1])) * 1.05;
  const xmax = Math.max(50, st.step);
  const mt = view === "cos" ? "cosine similarity" : view === "p" ? "softmax over each row" : "∂L/∂logit (blue +, orange −)";
  const rows: [string, string][] = [
    ["InfoNCE loss", r.loss.toFixed(3)],
    ["chance (ln N)", lnN.toFixed(3)],
    ["image → right text", `${r.acc} of ${N}`],
    ["mean cos: pairs / others", `${(posC / N).toFixed(2)} / ${(negC / (N * N - N)).toFixed(2)}`],
    ["negatives per pair", String(2 * (N - 1))],
  ];
  const pick = (v: (typeof SIZES)[number]) => {
    setN(v);
    setSt(clipInit(Number(v), tau));
  };
  return (
    <FigureFrame
      id="m3-clip"
      title="A contrastive batch: pull the pairs together, push the rest apart"
      tag="Computed live"
      caption="N image embeddings (blue dots) and their N captions (yellow squares) on the unit circle — two dimensions instead of CLIP's 512, so they can be drawn. The matrix holds every image-text similarity; the **diagonal** is the true pairs and every other cell is a negative. **Train** takes 50 Adam steps down the exact gradient of the symmetric InfoNCE loss; the loss falls and the pairs line up."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Seg label="batch N" value={n} onChange={pick} options={SIZES.map((v) => ({ id: v, label: v }))} labelWidth="w-24" />
          <Slider label="temperature τ" value={tau} min={0.03} max={1} step={0.01} onChange={setTau} labelWidth="w-24" />
          <Seg label="matrix shows" value={view} onChange={setView} options={[{ id: "cos", label: "cosine" }, { id: "p", label: "softmax" }, { id: "g", label: "gradient" }]} labelWidth="w-24" />
          <div className="flex gap-2">
            <FigButton onClick={() => setSt((s) => clipTrain(s, tau, 50))}>Train 50 steps</FigButton>
            <FigButton onClick={() => setSt(clipInit(N, tau))}>Reset</FigButton>
          </div>
        </div>
        <div className="grid items-start gap-5 md:grid-cols-[260px_260px_minmax(0,1fr)]">
          <div>
            <p className="mb-1 text-[11px] font-semibold text-ink">embeddings (outer: image, inner: text)</p>
            <svg viewBox="0 0 260 260" role="img" aria-label="Image embeddings on the outer circle and text embeddings on the inner circle, joined by a line for each true pair" className="w-full">
              <circle cx={C0} cy={C0} r={R} fill="none" className="stroke-border" />
              <circle cx={C0} cy={C0} r={R * 0.78} fill="none" className="stroke-border" />
              {Array.from({ length: N }, (_, i) => (
                <line key={`l${i}`} x1={C0 + R * Math.cos(st.phi[i])} y1={C0 - R * Math.sin(st.phi[i])} x2={C0 + R * 0.78 * Math.cos(st.psi[i])} y2={C0 - R * 0.78 * Math.sin(st.psi[i])} className="stroke-ink-soft" strokeOpacity={0.6} />
              ))}
              {Array.from({ length: N }, (_, i) => (
                <g key={i}>
                  <circle cx={C0 + R * Math.cos(st.phi[i])} cy={C0 - R * Math.sin(st.phi[i])} r={4} className="fill-info" />
                  <rect x={C0 + R * 0.78 * Math.cos(st.psi[i]) - 3.5} y={C0 - R * 0.78 * Math.sin(st.psi[i]) - 3.5} width={7} height={7} className="fill-warning" />
                </g>
              ))}
            </svg>
          </div>
          <div>
            <p className="mb-1 text-[11px] font-semibold text-ink">{mt}</p>
            <svg viewBox={`0 0 ${S} ${S}`} role="img" aria-label="Similarity matrix: images in rows, texts in columns; the diagonal holds the true pairs" className="w-full" data-testid="m3-matrix">
              {Array.from({ length: N * N }, (_, q) => {
                const i = Math.floor(q / N);
                const j = q % N;
                return <rect key={q} x={j * cell} y={i * cell} width={cell} height={cell} fill={colour(i, j)} />;
              })}
              {Array.from({ length: N }, (_, i) => (
                <rect key={i} x={i * cell + 0.75} y={i * cell + 0.75} width={cell - 1.5} height={cell - 1.5} fill="none" className="stroke-primary" strokeWidth={1.5} />
              ))}
            </svg>
            <p className="mt-1 text-[9.5px] text-ink-soft">rows: images · columns: texts</p>
          </div>
          <div className="space-y-3">
            <LinePlot
              frame={{ w: 300, h: 170, l: 40, r: 10, t: 12, b: 34 }}
              x={[0, xmax]}
              y={[0, ymax]}
              xTicks={[0, Math.round(xmax / 2), xmax]}
              yTicks={[0, Math.round(ymax / 2), Math.round(ymax)]}
              xLabel="Adam steps"
              yLabel="loss"
              label="InfoNCE loss against the number of Adam steps, with the chance level ln N dashed"
              series={[{ points: st.hist, className: "stroke-primary", width: 2 }]}
            >
              {(sc) => (
                <g>
                  <line x1={sc.X(0)} x2={sc.X(xmax)} y1={sc.Y(lnN)} y2={sc.Y(lnN)} className="stroke-ink-soft" strokeDasharray="4 3" />
                  <text x={sc.X(xmax) - 3} y={sc.Y(lnN) - 4} textAnchor="end" className="fill-ink-soft text-[9.5px]">ln N</text>
                </g>
              )}
            </LinePlot>
            {st.hist.length === 1 ? <p className="text-[10.5px] text-ink-soft">press Train 50 steps to run the gradient</p> : null}
            <dl className="space-y-1 text-[12px]" data-testid="m3-readout">
              {rows.map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3">
                  <dt className="text-ink-soft">{k}</dt>
                  <dd className="font-mono font-semibold text-ink">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </div>
    </FigureFrame>
  );
}
