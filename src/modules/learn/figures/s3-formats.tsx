"use client";

import { useState } from "react";

import { Seg, Slider } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { FORMATS, FORMAT_IDS, GRADIENTS, encode, formatNumber, gradientShares, valueAt, type FormatId } from "@/modules/learn/lib/floatfmt";
import { count, sci, sup } from "@/modules/learn/lib/systems";

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const LO = -12;
const HI = 6;
const SW = 400;
const SH = 190;
const pct = (v: number, d = 1) => `${(100 * v).toFixed(d)}%`;

/** A number, stored in five formats: the real encoding, its neighbours, and where a population of gradients falls (lesson S3). */
export default function S3Formats() {
  const [fmt, setFmt] = useState<FormatId>("bf16");
  const [lg, setLg] = useState(Math.log10(Math.PI));
  const [ls, setLs] = useState(0);
  const f = FORMATS[fmt];
  const x = 10 ** lg;
  const r = encode(x, f);
  const lim = r.lim;
  const nb = 1 + f.E + f.M;
  const bits: number[] = [0];
  for (let i = f.E - 1; i >= 0; i--) bits.push((r.field >> i) & 1);
  for (let i = f.M - 1; i >= 0; i--) bits.push(Math.floor(r.mant / 2 ** i) % 2);
  const e = r.field - f.bias;
  const decoded =
    r.kind === "overflow"
      ? f.ieee
        ? "overflow → +∞"
        : "overflow → NaN (no ∞ in e4m3; frameworks saturate to 448)"
      : r.kind === "zero"
        ? "flushed to zero: below half the smallest subnormal"
        : r.kind === "subnormal"
          ? `subnormal: 0.${r.mant.toString(2).padStart(f.M, "0")}₂ × 2${sup(1 - f.bias)} = ${formatNumber(r.value)}`
          : `exponent ${r.field} − ${f.bias} = ${e}  ·  2${sup(e)} × ${String(+(1 + r.mant / 2 ** f.M).toPrecision(Math.min(9, Math.ceil(f.M * 0.31) + 2)))} = ${formatNumber(r.value)}`;
  // the grid near the value: ten representable numbers either side of the stored one
  const maxIdx = lim.topField * 2 ** f.M + lim.topMant;
  const i0 = clamp(r.idx - 5, 0, maxIdx);
  const i1 = clamp(r.idx + 5, 0, maxIdx);
  const vlo = valueAt(f, i0);
  const vhi = valueAt(f, i1);
  const lo = Math.min(vlo, x);
  const hi = Math.max(vhi, Math.min(x, vhi * 2));
  const GX = (v: number) => 12 + ((v - lo) / (hi - lo || 1)) * 376;
  const ulp = r.kind === "overflow" ? Number.NaN : r.idx < maxIdx ? valueAt(f, r.idx + 1) - valueAt(f, r.idx) : r.value - valueAt(f, r.idx - 1);
  const err = Number.isFinite(r.value) ? Math.abs(r.value - x) : Number.NaN;
  const rows: [string, string][] = [
    ["you asked for", formatNumber(x)],
    ["stored", r.kind === "overflow" ? (f.ieee ? "+∞" : "NaN") : formatNumber(r.value)],
    ["error (relative)", Number.isFinite(err) ? (err / x === 0 ? "exact" : sci(err / x, 1)) : "∞"],
    ["spacing here (1 ulp)", Number.isFinite(ulp) ? formatNumber(ulp) : "–"],
    ["2⁻ᴹ: precision anywhere", sci(lim.eps, 2)],
  ];
  // the gradients, shifted by the loss scale
  const zero = Math.log10(lim.minSub / 2);
  const sub = Math.log10(lim.minNormal);
  const top = Math.log10(lim.max);
  const SX = (v: number) => ((v - LO) / (HI - LO)) * SW;
  const shift = ls * Math.log10(2);
  const bins = 72;
  const hist = new Array<number>(bins).fill(0);
  for (const g of GRADIENTS) {
    const b = Math.floor(((g + shift - LO) / (HI - LO)) * bins);
    if (b >= 0 && b < bins) hist[b]++;
  }
  const hmax = Math.max(...hist, 1);
  const sh = gradientShares(f, ls);
  const band = (a0: number, a1: number, cls: string) => {
    const x0 = SX(clamp(a0, LO, HI));
    const x1 = SX(clamp(a1, LO, HI));
    return x1 > x0 ? <rect x={x0} y={0} width={x1 - x0} height={SH - 30} className={cls} /> : null;
  };
  return (
    <FigureFrame
      id="s3-formats"
      title="A number, stored in five formats"
      tag="Computed live"
      caption="The value is encoded for real: rounded to nearest-even into the chosen format, and the bits drawn are the bits that result. Exponent bits buy range; mantissa bits buy precision. The bottom strip is a population of gradients: slide the loss scale and watch how many fall off the bottom of fp16 or fp8 and become exactly zero."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Seg label="format" value={fmt} onChange={setFmt} options={FORMAT_IDS.map((id) => ({ id, label: FORMATS[id].name }))} labelWidth="w-14" />
          <Slider label="value" value={lg} min={-10} max={6} step={0.01} format={(v) => formatNumber(10 ** v)} onChange={setLg} labelWidth="w-14" />
          <Slider label="loss scale" value={ls} min={0} max={24} step={1} digits={0} format={(v) => `2${sup(v)} = ${count(2 ** v)}`} onChange={setLs} labelWidth="w-14" />
        </div>
        <div>
          <div className="flex justify-center gap-4 text-[9.5px]">
            <span className="text-danger">sign</span>
            <span className="text-info">{`exponent · ${f.E} bits`}</span>
            <span className="text-purple">{`mantissa · ${f.M} bits`}</span>
          </div>
          <div className="mt-1 flex justify-center gap-px" data-testid="s3-bits" aria-label={`The ${nb} stored bits`}>
            {bits.map((b, i) => (
              <span
                key={i}
                className={`flex h-7 min-w-0 max-w-[26px] flex-1 items-center justify-center rounded-[3px] border font-mono text-[11px] ${i === 0 ? "border-danger" : i <= f.E ? "border-info" : "border-purple"} ${b ? (i === 0 ? "bg-danger text-background" : i <= f.E ? "bg-info text-background" : "bg-purple text-background") : "bg-surface-2 text-ink-soft"}`}
              >
                {b}
              </span>
            ))}
          </div>
          <p className="mt-2 text-center font-mono text-[11.5px] text-ink" data-testid="s3-decoded">{decoded}</p>
        </div>
        <div className="grid gap-5 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)]">
          <div>
            <p className="text-[12.5px] font-semibold text-ink">the representable numbers nearest your value</p>
            <svg viewBox="0 0 400 78" role="img" aria-label="Ten representable numbers either side of the stored value, and where the requested value falls among them" className="w-full">
              <line x1={4} x2={396} y1={40} y2={40} className="stroke-border" strokeWidth={1.5} />
              {Array.from({ length: i1 - i0 + 1 }, (_, n) => {
                const i = i0 + n;
                const on = i === r.idx && r.kind !== "overflow";
                const px = GX(valueAt(f, i));
                return <line key={i} x1={px} x2={px} y1={40 - (on ? 11 : 7)} y2={40 + (on ? 11 : 7)} strokeWidth={on ? 2.4 : 1.2} className={on ? "stroke-primary" : "stroke-ink-soft"} />;
              })}
              <path d={`M${clamp(GX(x), 4, 396)},26 l-5,-8 h10 z`} className="fill-danger" />
              <text x={4} y={64} className="fill-ink-soft font-mono text-[9.5px]">{formatNumber(vlo)}</text>
              <text x={396} y={64} textAnchor="end" className="fill-ink-soft font-mono text-[9.5px]">{formatNumber(vhi)}</text>
              <text x={194} y={64} textAnchor="end" className="fill-danger text-[9.5px]">▼ your value</text>
              <text x={206} y={64} className="fill-primary text-[9.5px]">┃ stored</text>
            </svg>
            <div className="space-y-0.5 text-[12px]" data-testid="s3-readout">
              {rows.map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3">
                  <span className="text-ink-soft">{k}</span>
                  <span className="font-mono text-ink">{v}</span>
                </div>
              ))}
            </div>
          </div>
          <div>
            <p className="text-[12.5px] font-semibold text-ink">{`range of ${f.name}, and 4,000 gradients × the loss scale`}</p>
            <div className="flex justify-between text-[9.5px] text-success">
              {Math.log10(lim.minNormal) < -12 ? <span>{`← and down to ${sci(lim.minSub, 1)}`}</span> : <span />}
              {Math.log10(lim.max) > 6 ? <span>{`normal range runs on to ${sci(lim.max, 1)} →`}</span> : null}
            </div>
            <svg viewBox={`0 0 ${SW} ${SH}`} role="img" aria-label="Histogram of the scaled gradients against the zero, subnormal, normal and overflow ranges of the chosen format" className="mt-1 w-full">
              {band(LO, zero, "fill-danger/20")}
              {band(zero, sub, "fill-primary/20")}
              {band(sub, top, "fill-success/10")}
              {band(top, HI, "fill-danger/20")}
              {hist.map((n, b) => {
                if (!n) return null;
                const v = LO + ((b + 0.5) * (HI - LO)) / bins;
                const h = (n / hmax) * (SH - 38);
                return <rect key={b} x={SX(LO + (b * (HI - LO)) / bins) + 0.5} y={SH - 30 - h} width={SW / bins - 1} height={h} className={v < zero || v > top ? "fill-danger" : v < sub ? "fill-primary" : "fill-info"} />;
              })}
              {lg >= LO && lg <= HI ? <line x1={SX(lg)} x2={SX(lg)} y1={0} y2={SH - 30} strokeDasharray="3 2" strokeWidth={1.5} className="stroke-ink" /> : null}
              <rect x={0.5} y={0.5} width={SW - 1} height={SH - 30} fill="none" className="stroke-border" />
              {[-12, -9, -6, -3, 0, 3, 6].map((k) => (
                <text key={k} x={SX(k)} y={SH - 17} textAnchor={k === LO ? "start" : k === HI ? "end" : "middle"} className="fill-ink-soft font-mono text-[9px]">{`10${sup(k)}`}</text>
              ))}
            </svg>
            <p className="mt-1 flex flex-wrap gap-x-4 text-[11px] text-ink-soft" data-testid="s3-shares">
              <span><span className="mr-1 inline-block size-2 rounded-full bg-danger" />{`zero / overflow ${pct(sh.zeroOrOverflow)}`}</span>
              <span><span className="mr-1 inline-block size-2 rounded-full bg-primary" />{`subnormal ${pct(sh.subnormal)}`}</span>
              <span><span className="mr-1 inline-block size-2 rounded-full bg-info" />{`normal ${pct(sh.normal)}`}</span>
            </p>
          </div>
        </div>
        <p className="text-[11px] leading-5 text-ink-soft">e4m3 is the OCP &quot;FN&quot; variant: no infinity, largest value 448. bf16 keeps fp32&apos;s eight exponent bits, which is why it needs no loss scaling.</p>
      </div>
    </FigureFrame>
  );
}
