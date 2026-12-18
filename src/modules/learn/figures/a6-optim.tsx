"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { FigButton, Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { mix, useThemeColors } from "@/modules/learn/figures/use-theme-colors";
import { RULES, RULE_LABEL, SURFACES, runPath, type Rule, type SurfaceId } from "@/modules/learn/lib/optim";

const COLOR: Record<Rule, string> = { sgd: "stroke-info fill-info", momentum: "stroke-success fill-success", rmsprop: "stroke-warning fill-warning", adam: "stroke-danger fill-danger" };
const SWATCH: Record<Rule, string> = { sgd: "bg-info", momentum: "bg-success", rmsprop: "bg-warning", adam: "bg-danger" };
const N = 150;

/** Four update rules started from one point on one surface; the contour bands are drawn from the surface itself. */
export default function A6Optim() {
  const [sid, setSid] = useState<SurfaceId>("valley");
  const [lr, setLr] = useState(SURFACES.valley.lr);
  const [steps, setSteps] = useState(110);
  const pal = useThemeColors();
  const canvas = useRef<HTMLCanvasElement>(null);
  const S = SURFACES[sid];
  const [x0, x1, y0, y1] = S.box;

  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const img = ctx.createImageData(N, N);
    const [a0, a1, b0, b1] = S.box;
    let lo = Infinity;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) lo = Math.min(lo, S.f(a0 + ((i + 0.5) / N) * (a1 - a0), b1 - ((j + 0.5) / N) * (b1 - b0)));
    for (let j = 0; j < N; j++) {
      const y = b1 - ((j + 0.5) / N) * (b1 - b0);
      for (let i = 0; i < N; i++) {
        const x = a0 + ((i + 0.5) / N) * (a1 - a0);
        // Bands of equal log-height make the contours; every other band is a touch darker.
        const h = Math.log1p(Math.max(0, S.f(x, y) - lo) * 2) * 3.2;
        const band = Math.floor(h);
        const shade = 0.06 + 0.5 * Math.exp(-h / 6);
        const col = mix(pal.card, pal.info, shade * (band % 2 === 0 ? 1 : 0.7));
        const o = (j * N + i) * 4;
        img.data[o] = col[0];
        img.data[o + 1] = col[1];
        img.data[o + 2] = col[2];
        img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [S, pal]);

  const paths = useMemo(() => RULES.map((r) => ({ r, p: runPath(S, r, lr, steps) })), [S, lr, steps]);
  const px = (x: number) => ((x - x0) / (x1 - x0)) * 100;
  const py = (y: number) => ((y1 - y) / (y1 - y0)) * 100;
  const aspect = (x1 - x0) / (y1 - y0);

  return (
    <FigureFrame
      id="a6-optim"
      title="Four rules, one surface"
      tag="Computed live"
      caption="The shading follows the surface itself, in bands of equal height. The four paths start from the same point with the same learning rate; they differ only in what each one divides its step by. Momentum divides by nothing and accumulates, RMSProp divides by the recent size of each coordinate's gradient, and Adam does both."
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_230px]">
        <div className="relative w-full overflow-hidden rounded-md border border-hairline" style={{ aspectRatio: String(aspect) }}>
          <canvas ref={canvas} width={N} height={N} className="absolute inset-0 size-full" style={{ imageRendering: "auto" }} role="img" aria-label={`Contour shading of the ${S.label.toLowerCase()} surface`} />
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full" aria-hidden>
            {S.minima.map(([mx, my], i) => (
              <circle key={i} cx={px(mx)} cy={py(my)} r="1.4" className="fill-none stroke-ink" strokeWidth="0.5" vectorEffect="non-scaling-stroke" />
            ))}
            {paths.map(({ r, p }) => (
              <polyline key={r} fill="none" strokeWidth="2" vectorEffect="non-scaling-stroke" className={COLOR[r].split(" ")[0]} points={p.map(([x, y]) => `${px(x).toFixed(2)},${py(y).toFixed(2)}`).join(" ")} />
            ))}
            <circle cx={px(S.start[0])} cy={py(S.start[1])} r="1.6" className="fill-ink" />
          </svg>
        </div>
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(SURFACES) as SurfaceId[]).map((id) => (
              <FigButton key={id} pressed={sid === id} onClick={() => { setSid(id); setLr(SURFACES[id].lr); }}>
                {SURFACES[id].label}
              </FigButton>
            ))}
          </div>
          <Slider label="rate" value={lr} min={0.005} max={0.3} step={0.005} digits={3} onChange={setLr} labelWidth="w-12" />
          <Slider label="steps" value={steps} min={10} max={200} step={5} digits={0} onChange={setSteps} labelWidth="w-12" />
          <ul className="space-y-1 pt-1 text-[12px]" aria-live="polite" data-testid="optim-readout">
            {paths.map(({ r, p }) => {
              const end = p[p.length - 1];
              const out = p.length < steps + 1;
              return (
                <li key={r} className="flex items-center gap-2">
                  <span className={`size-2.5 shrink-0 rounded-full ${SWATCH[r]}`} aria-hidden />
                  <span className="w-20 text-ink">{RULE_LABEL[r]}</span>
                  <span className="font-mono text-ink-soft">{out ? "left the chart" : `loss ${fmt(S.f(end[0], end[1]), 4)}`}</span>
                </li>
              );
            })}
          </ul>
          <p className="text-[12px] leading-5 text-ink-soft">The large filled dot is the start. A ring marks a lowest point.</p>
        </div>
      </div>
    </FigureFrame>
  );
}
