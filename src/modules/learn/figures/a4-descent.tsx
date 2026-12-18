"use client";

import { useEffect, useState } from "react";

import { FigButton, Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";

const W = 520;
const H = 250;
const PAD = { l: 30, r: 14, t: 14, b: 26 };
const X0 = -3;
const X1 = 3;
const Y0 = 0;
const Y1 = 6;
const sx = (x: number) => PAD.l + ((x - X0) / (X1 - X0)) * (W - PAD.l - PAD.r);
const sy = (y: number) => H - PAD.b - ((y - Y0) / (Y1 - Y0)) * (H - PAD.t - PAD.b);
const STEPS = 22;

const smooth = { f: (x: number) => 0.55 * x * x + 0.3, d: (x: number) => 1.1 * x };
const bumpy = { f: (x: number) => 0.35 * x * x + 0.9 * Math.sin(2.6 * x) + 1.6, d: (x: number) => 0.7 * x + 2.34 * Math.cos(2.6 * x) };

/** A single weight, a loss curve, and a walker that only ever feels the slope under its feet. */
export default function A4Descent() {
  const [lr, setLr] = useState(0.35);
  const [start, setStart] = useState(-2.2);
  const [hard, setHard] = useState(false);
  const [path, setPath] = useState<number[]>([-2.2]);
  const [running, setRunning] = useState(false);
  const c = hard ? bumpy : smooth;

  const reset = (s = start) => {
    setPath([s]);
    setRunning(false);
  };
  const stepOnce = () =>
    setPath((p) => {
      if (p.length > STEPS) return p;
      const x = p[p.length - 1];
      return [...p, x - lr * c.d(x)];
    });

  const finished = path.length > STEPS;
  const active = running && !finished;
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => {
      setPath((p) => {
        if (p.length > STEPS) return p;
        const x = p[p.length - 1];
        return [...p, x - lr * c.d(x)];
      });
    }, 320);
    return () => clearInterval(t);
  }, [active, lr, c]);

  const x = path[path.length - 1];
  const off = Math.abs(x) > X1;
  const xs = Array.from({ length: 121 }, (_, k) => X0 + (k * (X1 - X0)) / 120);
  const slope = c.d(x);
  const status = off
    ? "The weight has left the chart: the step was so big it overshot the valley by more each time."
    : path.length > 6 && Math.abs(path[path.length - 1] - path[path.length - 2]) < 0.005
      ? "It has settled."
      : "";

  return (
    <FigureFrame
      id="a4-descent"
      title="Rolling downhill, and the step that is too big"
      tag="Computed live"
      caption="The curve is the loss as one weight changes. Gradient descent reads the slope where it stands and moves downhill by the learning rate times that slope. With a small rate it crawls, with a big one it overshoots, and with a bigger one it climbs out the other side and never settles. The walker knows nothing about the shape of the curve, only the slope underfoot."
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_220px]">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Loss against one weight, with the path of gradient descent" className="w-full">
          <line x1={PAD.l} x2={W - PAD.r} y1={sy(0)} y2={sy(0)} className="stroke-ink-faint" />
          {[-2, 0, 2].map((v) => (
            <text key={v} x={sx(v)} y={H - 8} textAnchor="middle" className="fill-ink-soft text-[10px]">
              {v}
            </text>
          ))}
          <text x={W - PAD.r} y={H - 8} textAnchor="end" className="fill-ink-soft text-[10px]">
            weight
          </text>
          <text x={PAD.l + 4} y={PAD.t + 4} className="fill-ink-soft text-[10px]">
            loss
          </text>
          <polyline
            fill="none"
            strokeWidth="2.2"
            className="stroke-ink"
            points={xs
              .map((v) => `${sx(v).toFixed(1)},${sy(Math.min(Y1, c.f(v))).toFixed(1)}`)
              .join(" ")}
          />
          {path.slice(0, -1).map((p, i) => {
            const q = path[i + 1];
            if (Math.abs(p) > X1 || Math.abs(q) > X1) return null;
            return <line key={i} x1={sx(p)} y1={sy(c.f(p))} x2={sx(q)} y2={sy(c.f(q))} className="stroke-info" strokeWidth="1.5" strokeDasharray="3 3" />;
          })}
          {path.map((p, i) =>
            Math.abs(p) <= X1 && c.f(p) <= Y1 ? <circle key={i} cx={sx(p)} cy={sy(c.f(p))} r={i === path.length - 1 ? 6 : 3} className={i === path.length - 1 ? "fill-danger" : "fill-info"} /> : null,
          )}
        </svg>
        <div className="space-y-2">
          <Slider label="rate" value={lr} min={0.02} max={2.2} step={0.02} onChange={(v) => { setLr(v); reset(); }} labelWidth="w-12" />
          <Slider label="start" value={start} min={-2.6} max={2.6} step={0.05} onChange={(v) => { setStart(v); reset(v); }} labelWidth="w-12" />
          <div className="flex flex-wrap gap-1.5">
            <FigButton onClick={stepOnce}>Step</FigButton>
            <FigButton pressed={active} onClick={() => (finished ? (setPath([start]), setRunning(true)) : setRunning((r) => !r))}>
              {active ? "Pause" : "Run"}
            </FigButton>
            <FigButton onClick={() => reset()}>Reset</FigButton>
            <FigButton pressed={hard} onClick={() => { setHard((v) => !v); reset(); }}>
              A harder curve
            </FigButton>
          </div>
          <div className="rounded-md bg-surface-2 px-3 py-2 font-mono text-[12px] leading-5 text-ink" aria-live="polite" data-testid="descent-readout">
            step {path.length - 1} · weight {fmt(x)} · slope {fmt(slope)}
            {off ? "" : ` · loss ${fmt(c.f(x))}`}
          </div>
          {status ? <p className="text-[12px] leading-5 text-ink-soft">{status}</p> : null}
        </div>
      </div>
    </FigureFrame>
  );
}
