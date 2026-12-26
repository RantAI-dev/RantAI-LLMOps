"use client";

import { useMemo, useRef, useState } from "react";

import { Check, Seg, Slider, Timeline, useTimeline } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { LinePlot } from "@/modules/learn/figures/line-plot";
import { ARC, SCHEDULES, T_TRAIN, dataset, guidedEps, landing, sampleDiffusion, type Sampler, type Schedule } from "@/modules/learn/lib/diffusion";

const DURATION = 12;
const DOM = 3;
const SIDE = 400;
const X = (v: number) => ((v + DOM) / (2 * DOM)) * SIDE;
const Y = (v: number) => ((DOM - v) / (2 * DOM)) * SIDE;
const M = 400;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Noise in, two moons out: the forward process, then DDPM or DDIM with the exact denoiser (lesson M5). */
export default function M5Diffusion() {
  const [sched, setSched] = useState<Schedule>("linear");
  const [steps, setSteps] = useState<"5" | "10" | "50" | "200">("50");
  const [sampler, setSampler] = useState<Sampler>("ddpm");
  const [cond, setCond] = useState<"-1" | "0">("-1");
  const [w, setW] = useState(2);
  const [field, setField] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  const tl = useTimeline(DURATION, root, false, DURATION);
  const data = useMemo(() => dataset(M, 5), []);
  const S = Number(steps);
  const cnd = Number(cond);
  const run = useMemo(() => sampleDiffusion({ sched, S, sampler, cond: cnd, w, M, seed: 77 }), [sched, S, sampler, cnd, w]);
  const land = useMemo(() => landing(run), [run]);
  const ab = SCHEDULES[sched];
  const f = tl.t / DURATION;
  const forward = f < 0.5;
  let abNow = 1;
  let tIndex = 0;
  let stepTxt: string;
  let phase: string;
  let stepNo = 0;
  let frac = 0;
  let done = false;
  if (forward) {
    const g = f / 0.5;
    tIndex = Math.round(g * (T_TRAIN - 1));
    abNow = g === 0 ? 1 : ab[tIndex];
    phase = "forward: adding noise";
    stepTxt = g === 0 ? "t = 0 (data)" : `t = ${tIndex + 1} of ${T_TRAIN}`;
  } else {
    const rr = (f - 0.5) / 0.5;
    const pos = rr * S;
    stepNo = Math.min(S - 1, Math.floor(pos));
    done = rr >= 1;
    frac = done ? 1 : pos - stepNo;
    tIndex = run.taus[stepNo];
    abNow = done ? 1 : ab[tIndex];
    phase = "reverse: sampling";
    stepTxt = done ? `done: ${S} of ${S} steps` : `step ${stepNo + 1} of ${S}, at t = ${tIndex + 1}`;
  }
  const activeCond = forward ? -1 : cnd;
  const arrows = (() => {
    if (!field || abNow >= 1) return [];
    const G = 15;
    const out: { x: number; y: number; dx: number; dy: number }[] = [];
    for (let i = 0; i < G; i++)
      for (let j = 0; j < G; j++) {
        const gx = -DOM + ((j + 0.5) * 2 * DOM) / G;
        const gy = -DOM + ((i + 0.5) * 2 * DOM) / G;
        const e = guidedEps(gx, gy, abNow, activeCond, w);
        const mg = Math.hypot(e[0], e[1]);
        if (mg < 1e-6) continue;
        const len = (SIDE / G) * 0.44 * Math.min(1, mg / 1.2);
        out.push({ x: X(gx), y: Y(gy), dx: (-e[0] / mg) * len, dy: (e[1] / mg) * len });
      }
    return out;
  })();
  const pts: [number, number][] = [];
  for (let i = 0; i < T_TRAIN; i += 10) pts.push([i + 1, ab[i]]);
  pts.push([T_TRAIN, ab[T_TRAIN - 1]]);
  const marker = abNow >= 1 ? 0 : tIndex + 1;
  const A = stepNo * M * 2;
  const B = (stepNo + 1) * M * 2;
  const rows: [string, string][] = [
    ["where", stepTxt],
    ["ᾱ at this step", abNow.toFixed(4)],
    ["signal √ᾱ / noise √(1−ᾱ)", `${Math.sqrt(abNow).toFixed(3)} / ${Math.sqrt(1 - abNow).toFixed(3)}`],
    ["denoiser calls to sample", String(S * (cnd >= 0 ? 2 : 1))],
    ["samples on the moons", `${(100 * land.on).toFixed(0)} %`],
    ["of those, on the upper moon", `${(100 * land.up).toFixed(0)} %`],
  ];
  const moon = (m: number) => ARC.filter((p) => p[2] === m).map((p, j) => `${j ? "L" : "M"}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join("");
  return (
    <FigureFrame
      id="m5-diffusion"
      title="Noise in, two moons out"
      tag="Computed live"
      caption="The first half of the timeline is the **forward** process: 400 samples of the data are mixed with Gaussian noise by the closed form $x_t = \sqrt{\bar\alpha_t}\,x_0 + \sqrt{1-\bar\alpha_t}\,\varepsilon$ until nothing of the moons is left. The second half is **sampling**: fresh noise is walked back by the denoiser, here the *exact* one for this mixture. The arrows are the score field at the current noise level; guidance pushes samples towards one class."
    >
      <div ref={root} className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Seg label="schedule" value={sched} onChange={setSched} options={[{ id: "linear", label: "linear" }, { id: "cosine", label: "cosine" }]} labelWidth="w-28" />
          <Seg label="sampling steps" value={steps} onChange={setSteps} options={(["5", "10", "50", "200"] as const).map((v) => ({ id: v, label: v }))} labelWidth="w-28" />
          <Seg label="sampler" value={sampler} onChange={setSampler} options={[{ id: "ddpm", label: "DDPM" }, { id: "ddim", label: "DDIM" }]} labelWidth="w-28" />
          <Seg label="condition" value={cond} onChange={setCond} options={[{ id: "-1", label: "none" }, { id: "0", label: "upper moon" }]} labelWidth="w-28" />
          <Slider label="guidance w" value={w} min={0} max={4} step={0.5} digits={1} onChange={setW} labelWidth="w-28" />
          <Check label="score field" checked={field} onChange={setField} />
        </div>
        <Timeline t={tl.t} duration={DURATION} playing={tl.playing} onToggle={tl.toggle} onSeek={tl.seek} reduced={tl.reduced} label="Time" />
        <div className="grid items-start gap-5 md:grid-cols-[minmax(0,400px)_minmax(0,1fr)]">
          <div>
            <p className="mb-1 text-[11px] font-semibold text-ink" data-testid="m5-phase">{phase}</p>
            <svg viewBox={`0 0 ${SIDE} ${SIDE}`} role="img" aria-label="Samples as points on a plane; two half-moons are the data" className="w-full rounded border border-border bg-surface-2">
              <defs>
                <clipPath id="m5-clip">
                  <rect x={0} y={0} width={SIDE} height={SIDE} />
                </clipPath>
              </defs>
              <path d={moon(0)} fill="none" className="stroke-ink-soft" strokeOpacity={0.3} strokeWidth={6} strokeLinecap="round" />
              <path d={moon(1)} fill="none" className="stroke-ink-soft" strokeOpacity={0.3} strokeWidth={6} strokeLinecap="round" />
              {arrows.map((a, i) => {
                const ang = Math.atan2(a.dy, a.dx);
                const hd = Math.min(4, Math.hypot(a.dx, a.dy) * 0.45);
                const x1 = a.x + a.dx;
                const y1 = a.y + a.dy;
                return (
                  <path key={i} d={`M${a.x.toFixed(1)},${a.y.toFixed(1)}L${x1.toFixed(1)},${y1.toFixed(1)}M${x1.toFixed(1)},${y1.toFixed(1)}L${(x1 - hd * Math.cos(ang - 0.5)).toFixed(1)},${(y1 - hd * Math.sin(ang - 0.5)).toFixed(1)}M${x1.toFixed(1)},${y1.toFixed(1)}L${(x1 - hd * Math.cos(ang + 0.5)).toFixed(1)},${(y1 - hd * Math.sin(ang + 0.5)).toFixed(1)}`} fill="none" className="stroke-ink-soft" strokeOpacity={0.7} strokeWidth={1} />
                );
              })}
              <g clipPath="url(#m5-clip)" data-testid="m5-points">
                {forward
                  ? Array.from({ length: M }, (_, m) => {
                      const sa = Math.sqrt(abNow);
                      const sn = Math.sqrt(1 - abNow);
                      return <rect key={m} x={X(sa * data.x0[2 * m] + sn * data.eps[2 * m]) - 1.5} y={Y(sa * data.x0[2 * m + 1] + sn * data.eps[2 * m + 1]) - 1.5} width={3} height={3} className={data.cls[m] ? "fill-warning" : "fill-info"} />;
                    })
                  : Array.from({ length: M }, (_, m) => {
                      const tr = run.traj;
                      const px = lerp(tr[A + 2 * m], tr[B + 2 * m], frac);
                      const py = lerp(tr[A + 2 * m + 1], tr[B + 2 * m + 1], frac);
                      const k = land.cls[m];
                      return <rect key={m} x={X(px) - 1.5} y={Y(py) - 1.5} width={3} height={3} className={k === 0 ? "fill-info" : k === 1 ? "fill-warning" : "fill-danger"} />;
                    })}
              </g>
            </svg>
          </div>
          <div className="space-y-3">
            <LinePlot
              frame={{ w: 320, h: 150, l: 40, r: 10, t: 12, b: 34 }}
              x={[0, T_TRAIN]}
              y={[0, 1]}
              xTicks={[0, 500, 1000]}
              yTicks={[0, 0.5, 1]}
              xLabel="training step t"
              yLabel="ᾱ"
              label="Alpha-bar against the training step for the chosen noise schedule"
              series={[{ points: pts, className: "stroke-purple", width: 2 }]}
            >
              {(sc) => <circle cx={sc.X(marker)} cy={sc.Y(abNow)} r={4} className="fill-primary" />}
            </LinePlot>
            <dl className="space-y-1 text-[12px]" data-testid="m5-rows">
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
