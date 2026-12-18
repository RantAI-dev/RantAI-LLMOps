"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { FigButton, Slider, fmt } from "@/modules/learn/figures/controls";
import { paintGrid } from "@/modules/learn/figures/field";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { useFrameLoop } from "@/modules/learn/figures/use-frame-loop";
import { useThemeColors } from "@/modules/learn/figures/use-theme-colors";
import { GAP_DEFAULT, GAP_NETS, GapModel, type GapConfig } from "@/modules/learn/lib/gap";

const GRID = 40;
const CW = 300;
const CH = 130;
const EPOCHS_PER_FRAME = 4;
const pct = (v: number) => ((v + 1) / 2) * 100;

/** A small and a large network on the same noisy points: the training loss keeps falling for both, the held-out loss does not. */
export default function A7Gap() {
  const [cfg, setCfg] = useState<GapConfig>(GAP_DEFAULT);
  const [m, setM] = useState(() => new GapModel(GAP_DEFAULT));
  const [running, setRunning] = useState(false);
  const [, setFrame] = useState(0);
  const pal = useThemeColors();
  const root = useRef<HTMLDivElement>(null);
  const canv = [useRef<HTMLCanvasElement>(null), useRef<HTMLCanvasElement>(null)];

  const paint = useCallback(() => {
    GAP_NETS.forEach((_, k) => {
      const g = new Float32Array(GRID * GRID);
      for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) g[j * GRID + i] = m.predict(k, -1 + ((i + 0.5) / GRID) * 2, 1 - ((j + 0.5) / GRID) * 2);
      paintGrid(canv[k].current, g, pal);
    });
    // The canvas refs are stable objects; only the model and the palette matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m, pal]);

  const tick = useCallback(() => {
    m.run(EPOCHS_PER_FRAME);
    paint();
    setFrame((f) => f + 1);
  }, [m, paint]);
  useFrameLoop(running, tick, root);
  useEffect(() => {
    paint();
  }, [paint]);

  const rebuild = (next: GapConfig) => {
    setCfg(next);
    setRunning(false);
    setM(new GapModel(next));
  };
  const xmax = Math.max(100, m.epoch);
  const cx = (e: number) => 30 + (e / xmax) * (CW - 40);
  const cy = (v: number) => CH - 18 - (Math.min(1.5, v) / 1.5) * (CH - 30);
  const stride = Math.max(1, Math.ceil((m.epoch + 1) / 200));
  const line = (a: number[]) => {
    const out: string[] = [];
    for (let i = 0; i <= m.epoch; i += stride) out.push(`${cx(i).toFixed(1)},${cy(a[i]).toFixed(1)}`);
    if ((m.epoch % stride) !== 0) out.push(`${cx(m.epoch).toFixed(1)},${cy(a[m.epoch]).toFixed(1)}`);
    return out.join(" ");
  };

  return (
    <FigureFrame
      id="a7-gap"
      title="Fitting, and over-fitting"
      tag="Computed live"
      caption="Two networks see the same noisy points and are scored on the same held-out half. The small one cannot memorise the noise, so its two curves stay fairly close. After a few hundred epochs the large one fits the training points closely while its held-out curve turns back up. The gap between the two curves is what to watch, not the training loss."
    >
      <div ref={root} className="space-y-4">
        <div className="grid gap-5 md:grid-cols-2">
          {GAP_NETS.map((net, k) => {
            const h = m.hist[k];
            const tr = h.train[m.epoch];
            const he = h.held[m.epoch];
            return (
              <div key={net.id} data-testid={`gap-${net.id}`}>
                <p className="mb-1 text-[13px] font-semibold text-ink">{net.label}</p>
                <div className="flex items-start gap-3">
                  <div className="relative aspect-square w-[42%] shrink-0 overflow-hidden rounded-md border border-hairline">
                    <canvas ref={canv[k]} width={GRID} height={GRID} className="absolute inset-0 size-full" role="img" aria-label={`Prediction of the ${net.label} network, with the training points`} />
                    <svg viewBox="0 0 100 100" className="absolute inset-0 size-full" aria-hidden>
                      {m.train.map((p, i) => (
                        <circle key={i} cx={pct(p.x)} cy={100 - pct(p.y)} r="2" className={p.label === 1 ? "fill-info stroke-card" : "fill-danger stroke-card"} strokeWidth="0.5" />
                      ))}
                    </svg>
                  </div>
                  <svg viewBox={`0 0 ${CW} ${CH}`} role="img" aria-label={`Loss curves of the ${net.label} network`} className="min-w-0 flex-1">
                    <line x1="30" x2={CW - 10} y1={cy(0)} y2={cy(0)} className="stroke-ink-faint" />
                    <line x1="30" x2={CW - 10} y1={cy(1)} y2={cy(1)} className="stroke-border" strokeDasharray="3 3" />
                    <text x="26" y={cy(1) + 3} textAnchor="end" className="fill-ink-soft text-[10px]">1</text>
                    <text x="26" y={cy(0) + 3} textAnchor="end" className="fill-ink-soft text-[10px]">0</text>
                    <text x={CW - 10} y={CH - 4} textAnchor="end" className="fill-ink-soft text-[10px]">epoch {xmax}</text>
                    <polyline fill="none" strokeWidth="2" className="stroke-warning" points={line(h.train)} />
                    <polyline fill="none" strokeWidth="2" className="stroke-purple" points={line(h.held)} />
                  </svg>
                </div>
                <p className="mt-1 font-mono text-[12px] text-ink" aria-live="off" data-testid={`gap-readout-${net.id}`}>
                  train {fmt(tr, 3)} · held-out {fmt(he, 3)} · gap {fmt(he - tr, 3)}
                </p>
              </div>
            );
          })}
        </div>
        <p className="flex flex-wrap items-center gap-x-4 text-[11px] text-ink-soft">
          <span><span className="mr-1 inline-block h-0.5 w-4 bg-warning align-middle" />loss on the training points</span>
          <span><span className="mr-1 inline-block h-0.5 w-4 bg-purple align-middle" />loss on held-out points</span>
          <span data-testid="gap-epoch">epoch {m.epoch}</span>
        </p>
        {GAP_NETS.some((_, k) => m.hist[k].held[m.epoch] < m.hist[k].train[m.epoch]) ? (
          <p className="text-[12px] leading-5 text-ink-soft" data-testid="gap-note">
            A negative gap this early only means the held-out points happen to be scored a little better than the training points while both losses are still falling fast. The gap becomes meaningful after a few hundred epochs.
          </p>
        ) : null}
        <div className="grid gap-x-8 gap-y-1.5 md:grid-cols-2">
          <Slider label="Noise" value={cfg.noise} min={0} max={0.9} step={0.05} onChange={(noise) => rebuild({ ...cfg, noise })} labelWidth="w-24" />
          <Slider label="Training points" value={cfg.points} min={20} max={300} step={10} digits={0} onChange={(points) => rebuild({ ...cfg, points })} labelWidth="w-24" />
        </div>
        <div className="flex gap-1.5">
          <FigButton pressed={running} onClick={() => setRunning((r) => !r)}>
            {running ? "Pause" : m.epoch > 0 ? "Resume" : "Train"}
          </FigButton>
          <FigButton onClick={() => rebuild(cfg)}>Reset</FigButton>
        </div>
      </div>
    </FigureFrame>
  );
}
