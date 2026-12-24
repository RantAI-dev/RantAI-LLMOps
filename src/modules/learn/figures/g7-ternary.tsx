"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { FigButton, Select, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { LinePlot } from "@/modules/learn/figures/line-plot";
import { css, mix, useThemeColors, type Palette } from "@/modules/learn/figures/use-theme-colors";
import { useFrameLoop } from "@/modules/learn/figures/use-frame-loop";
import { DATASET_NAMES, type DatasetName } from "@/modules/learn/lib/datasets2d";
import type { Net } from "@/modules/learn/lib/nn";
import { TernarySession, accuracy, ternaryShare } from "@/modules/learn/lib/ternary";

const RES = 36;
const BUDGET_MS = 40;
const MAX_EPOCH = 1500;

function Field({ net, session, pal, label }: { net: Net; session: TernarySession; pal: Palette; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    const img = ctx.createImageData(RES, RES);
    for (let q = 0; q < RES; q++)
      for (let p = 0; p < RES; p++) {
        const v = net.forward([(p / (RES - 1)) * 2 - 1, 1 - (q / (RES - 1)) * 2]);
        const c = mix(pal.card, v >= 0 ? pal.info : pal.danger, Math.min(1, Math.abs(v)) * 0.85);
        const o = (q * RES + p) * 4;
        img.data[o] = c[0];
        img.data[o + 1] = c[1];
        img.data[o + 2] = c[2];
        img.data[o + 3] = 255;
      }
    ctx.putImageData(img, 0, 0);
  });
  return (
    <div className="relative aspect-square w-full overflow-hidden rounded-md border border-hairline">
      <canvas ref={ref} width={RES} height={RES} className="absolute inset-0 size-full" style={{ imageRendering: "auto" }} role="img" aria-label={label} />
      <svg viewBox="-1 -1 2 2" className="absolute inset-0 size-full" aria-hidden>
        {session.pts.map((p, i) => (
          <circle key={i} cx={p.x} cy={-p.y} r={0.03} fill={css(p.label > 0 ? pal.info : pal.danger)} stroke={css(pal.card)} strokeWidth={0.012} />
        ))}
      </svg>
    </div>
  );
}

/** Three networks on one problem: full precision, the same weights rounded afterwards, and one trained with the rounding in the loop (lesson G7). */
export default function G7Ternary() {
  const [data, setData] = useState<DatasetName>("circle");
  const [session, setSession] = useState(() => new TernarySession("circle"));
  const [running, setRunning] = useState(false);
  const [, setFrame] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const pal = useThemeColors();
  const tick = useCallback(() => {
    const t0 = performance.now();
    do session.train(5);
    while (performance.now() - t0 < BUDGET_MS && session.epoch < MAX_EPOCH);
    if (session.epoch >= MAX_EPOCH) setRunning(false);
    setFrame((f) => f + 1);
  }, [session]);
  useFrameLoop(running, tick, root);
  const restart = (d: DatasetName) => {
    setRunning(false);
    setSession(new TernarySession(d));
  };
  const panels: [string, Net, string, string][] = [
    ["full precision", session.full, "text-info", "stroke-info"],
    ["rounded after", session.rounded, "text-danger", "stroke-danger"],
    ["trained ternary", session.tern.net, "text-success", "stroke-success"],
  ];
  const sh = ternaryShare(session.tern.shadow[1]);
  const h = session.hist;
  const maxE = Math.max(50, session.epoch);
  return (
    <FigureFrame
      id="g7-ternary"
      title="Rounded afterwards, against trained that way"
      tag="Computed live"
      caption="Three networks on the same problem, all trained in your browser. **Left:** full precision. **Middle:** the same trained weights rounded to −1, 0, +1 afterwards — it collapses. **Right:** trained *with* the rounding in the loop from the start, and it works. That difference is BitNet's entire claim, and it is why its weights are not a quantisation of anything."
    >
      <div ref={root} className="space-y-4">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <FigButton onClick={() => setRunning((r) => !r && session.epoch < MAX_EPOCH)} pressed={running} label={running ? "Pause" : "Train"}>
            {running ? "Pause" : "Train"}
          </FigButton>
          <FigButton onClick={() => restart(data)} label="Reset">
            Reset
          </FigButton>
          <div className="w-52">
            <Select label="data" value={data} options={DATASET_NAMES} onChange={(d) => { setData(d); restart(d); }} labelWidth="w-10" />
          </div>
          <span className="font-mono text-[12px] text-ink-soft" data-testid="ternary-epoch">
            epoch {session.epoch}
          </span>
        </div>
        <div className="mx-auto grid max-w-[640px] grid-cols-3 gap-3">
          {panels.map(([nm, net, text]) => (
            <div key={nm}>
              <p className={`mb-1 text-[12px] font-semibold ${text}`}>{nm}</p>
              <Field net={net} session={session} pal={pal} label={`Decision field of the ${nm} network`} />
              <p className={`mt-1 text-center font-mono text-[13px] font-bold ${text}`} data-testid={`acc-${nm.split(" ")[0]}`}>
                {session.epoch ? `${fmt(100 * accuracy(net, session.X, session.Y), 1)} %` : "–"}
              </p>
            </div>
          ))}
        </div>
        <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          <div>
            <p className="mb-2 text-[12.5px] font-semibold text-ink">where the trained ternary weights land</p>
            {([["−1", sh.minus, "bg-warning"], ["0", sh.zero, "bg-ink-faint"], ["+1", sh.plus, "bg-info"]] as const).map(([nm, v, c]) => (
              <div key={nm} className="mb-1.5 flex items-center gap-2 text-[11.5px]">
                <span className="w-5 text-right font-mono text-ink">{nm}</span>
                <div className="h-3 min-w-0 flex-1">
                  <div className={`h-full rounded-sm ${c}`} style={{ width: `${Math.max(1, v * 100)}%` }} />
                </div>
                <span className="w-9 text-right font-mono text-ink-soft">{fmt(100 * v, 0)} %</span>
              </div>
            ))}
          </div>
          <div className="min-w-0">
            <LinePlot
              frame={{ w: 460, h: 220, l: 44, r: 12, t: 14, b: 32 }}
              x={[0, maxE]}
              y={[0.4, 1.02]}
              xTicks={[0, maxE / 2, maxE].map((v) => Math.round(v))}
              yTicks={[0.4, 0.6, 0.8, 1]}
              yFormat={(v) => `${Math.round(100 * v)}%`}
              xLabel="epoch"
              yLabel="accuracy"
              label="Accuracy of the three networks against epoch"
              series={[
                { points: h.full, className: "stroke-info" },
                { points: h.rounded, className: "stroke-danger" },
                { points: h.tern, className: "stroke-success" },
              ]}
            />
            <ul className="mt-1 flex flex-wrap gap-x-4 text-[11px] text-ink-soft">
              <li><span className="mr-1.5 inline-block size-2.5 rounded-sm bg-info" />full precision</li>
              <li><span className="mr-1.5 inline-block size-2.5 rounded-sm bg-danger" />rounded after</li>
              <li><span className="mr-1.5 inline-block size-2.5 rounded-sm bg-success" />trained ternary</li>
            </ul>
            {!session.epoch ? <p className="mt-2 text-center text-[12.5px] font-semibold text-ink">press Train</p> : null}
          </div>
        </div>
        <p className="text-[11px] leading-5 text-ink-soft">The rounding is absolute-mean: divide by the mean absolute weight, round to the nearest of −1, 0, +1, keep the scale. Training through it uses a straight-through estimator.</p>
      </div>
    </FigureFrame>
  );
}
