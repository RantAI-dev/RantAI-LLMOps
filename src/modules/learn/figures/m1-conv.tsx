"use client";

import { useMemo, useRef, useState } from "react";

import { Select, Seg, Timeline, useTimeline } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { useThemeColors } from "@/modules/learn/figures/use-theme-colors";
import { PixelCanvas, grayOf, signOf, toRgba } from "@/modules/learn/figures/vision-parts";
import { IMG, KERNELS, conv2d, makeImage, type KernelId } from "@/modules/learn/lib/vision";

const DURATION = 14;
const num = (v: number) => (v === 0 ? "0" : Number.isInteger(v) ? String(v) : v.toFixed(2)).replace("-", "−");
const count = (v: number) => Math.round(v).toLocaleString("en-GB");

/** A 3×3 kernel slid across 784 pixels (lesson M1). */
export default function M1Conv() {
  const [kern, setKern] = useState<KernelId>("sobelx");
  const [stride, setStride] = useState<"1" | "2">("1");
  const [padS, setPadS] = useState<"0" | "1">("1");
  const root = useRef<HTMLDivElement>(null);
  const tl = useTimeline(DURATION, root, false, DURATION);
  const pal = useThemeColors();
  const img = useMemo(() => makeImage(), []);
  const k = KERNELS[kern].k;
  const s = Number(stride);
  const pad = Number(padS);
  const res = useMemo(() => conv2d(img, IMG, k, s, pad), [img, k, s, pad]);
  const { P, m, padded, out } = res;
  const best = useMemo(() => {
    let b = 0;
    for (let i = 0; i < out.length; i++) if (Math.abs(out[i]) > Math.abs(out[b])) b = i;
    return b;
  }, [out]);
  const inRgba = useMemo(() => toRgba(P * P, (i) => grayOf(pal)(padded[i])), [P, padded, pal]);
  const outRgba = useMemo(() => {
    const mx = Math.abs(out[best]) || 1e-9;
    return toRgba(m * m, (i) => {
      const u = out[i] / mx;
      return signOf(pal)(Math.sign(u) * Math.abs(u) ** 0.6);
    });
  }, [out, best, m, pal]);
  const Npos = m * m;
  const done = tl.t >= 0.92 * DURATION;
  const pos = done ? best : Math.min(Npos - 1, Math.floor((tl.t / (0.92 * DURATION)) * Npos));
  const oi = Math.floor(pos / m);
  const oj = pos % m;
  const cells = Array.from({ length: 9 }, (_, q) => padded[(oi * s + Math.floor(q / 3)) * P + oj * s + (q % 3)]);
  const sum = cells.reduce((a, px, q) => a + px * k[q], 0);
  const kmax = Math.max(...k.map(Math.abs));
  const gray = grayOf(pal);
  const sign = signOf(pal);
  const rgb = (c: number[]) => `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
  const dense = IMG * IMG * m * m + m * m;
  const clip = `polygon(0 0, 100% 0, 100% ${(oi / m) * 100}%, ${((oj + 1) / m) * 100}% ${(oi / m) * 100}%, ${((oj + 1) / m) * 100}% ${((oi + 1) / m) * 100}%, 0 ${((oi + 1) / m) * 100}%)`;
  return (
    <FigureFrame
      id="m1-conv"
      title="A 3×3 kernel, slid across 784 pixels"
      tag="Computed live"
      caption="The image on the left is a 28×28 array made in this page. At every position the kernel's nine weights multiply the nine pixels under the window and are summed into **one** number of the feature map. Scrub the timeline to move the window; change the kernel and every number is recomputed on the pixels. Blue is positive, orange negative."
    >
      <div ref={root} className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-3">
          <Select label="kernel" value={kern} onChange={setKern} options={(Object.keys(KERNELS) as KernelId[]).map((id) => ({ id, label: KERNELS[id].name }))} labelWidth="w-14" className="md:col-span-3" />
          <Seg label="stride" value={stride} onChange={setStride} options={[{ id: "1", label: "1" }, { id: "2", label: "2" }]} labelWidth="w-14" />
          <Seg label="padding" value={padS} onChange={setPadS} options={[{ id: "0", label: "none" }, { id: "1", label: "1 px of zeros" }]} labelWidth="w-14" />
        </div>
        <Timeline t={tl.t} duration={DURATION} playing={tl.playing} onToggle={tl.toggle} onSeek={tl.seek} reduced={tl.reduced} label="Window" />
        <div className="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_150px_minmax(0,1fr)]">
          <div>
            <p className="mb-1 text-[11px] font-semibold text-ink">{pad ? `input 28×28, padded to ${P}×${P}` : "input 28×28"}</p>
            <div className="relative mx-auto aspect-square w-full max-w-[300px] border border-border">
              <PixelCanvas w={P} h={P} rgba={inRgba} label="The 28 by 28 input image" className="absolute inset-0 h-full w-full" />
              <svg viewBox={`0 0 ${P} ${P}`} className="absolute inset-0 h-full w-full" aria-hidden="true">
                {pad ? <rect x={pad} y={pad} width={IMG} height={IMG} fill="none" className="stroke-ink-soft" strokeWidth={0.15} strokeDasharray="0.6 0.6" /> : null}
                <rect x={oj * s} y={oi * s} width={3} height={3} fill="none" className="stroke-primary" strokeWidth={0.35} data-testid="m1-window" />
              </svg>
            </div>
          </div>
          <div className="space-y-1.5 text-center" data-testid="m1-arith">
            <p className="text-[10px] text-ink-soft">{done ? `strongest, at (${oi * s}, ${oj * s})` : `window at (${oi * s}, ${oj * s})`}</p>
            <div className="mx-auto grid w-[102px] grid-cols-3 gap-px">
              {cells.map((px, q) => {
                const c = gray(px);
                return (
                  <span key={q} className={`flex h-[34px] items-center justify-center font-mono text-[9px] ${px > 0.55 ? "text-card" : "text-ink"}`} style={{ background: rgb(c) }}>
                    {px.toFixed(2)}
                  </span>
                );
              })}
            </div>
            <p className="text-[9.5px] text-ink-soft">× kernel, element by element</p>
            <div className="mx-auto grid w-[102px] grid-cols-3 gap-px">
              {k.map((kv, q) => (
                <span key={q} className="flex h-[34px] items-center justify-center font-mono text-[9px] text-ink" style={{ background: rgb(sign(kv / kmax)) }}>
                  {num(kv)}
                </span>
              ))}
            </div>
            <p className="font-mono text-[12.5px] font-bold text-primary" data-testid="m1-sum">{`sum = ${sum.toFixed(2).replace("-", "−")}`}</p>
          </div>
          <div>
            <p className="mb-1 text-[11px] font-semibold text-ink">{`feature map ${m}×${m}`}</p>
            <div className="relative mx-auto aspect-square w-full max-w-[300px] border border-border bg-surface-2">
              <PixelCanvas w={m} h={m} rgba={outRgba} label="The feature map: the kernel's response at every position" className="absolute inset-0 h-full w-full" style={{ opacity: done ? 1 : 0.35 }} />
              {done ? null : <PixelCanvas w={m} h={m} rgba={outRgba} label="" className="absolute inset-0 h-full w-full" style={{ clipPath: clip }} />}
              <svg viewBox={`0 0 ${m} ${m}`} className="absolute inset-0 h-full w-full" aria-hidden="true">
                <rect x={oj} y={oi} width={1} height={1} fill="none" className="stroke-primary" strokeWidth={Math.max(0.12, m / 150)} />
              </svg>
            </div>
          </div>
        </div>
        <p className="text-[11px] leading-5 text-ink-soft" data-testid="m1-account">
          {`output side = ⌊(28 + 2·${pad} − 3) / ${s}⌋ + 1 = ${m}. The same 9 weights (+1 bias) are used at all ${count(Npos)} positions; a dense layer from the 784 pixels to ${count(m * m)} outputs would need ${count(dense)}.`}
        </p>
      </div>
    </FigureFrame>
  );
}
