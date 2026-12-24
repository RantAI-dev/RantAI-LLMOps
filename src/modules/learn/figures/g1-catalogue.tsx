"use client";

import { useMemo, useState } from "react";

import { MODELS } from "@/modules/learn/figures/data";
import { Check, FigButton, Select } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import type { FigureProps } from "@/modules/learn/figures/ids";
import { FAMILY, LICENCE, fmtB, fmtCtx, placeModels, type Model } from "@/modules/learn/lib/catalog";

const W = 760;
const H = 400;
const BOX = { x: 52, y: 16, w: 690, h: 340 };
const NAME_MAX = 104;

const lg = (v: number) => Math.log10(v);
const ticks = [1, 10, 100, 1000];
const tickLabel = (v: number) => (v >= 1000 ? `${v / 1000} T` : String(v));

/** Total parameters against parameters used per token for every model in the snapshot (lesson G1, and G11 coloured by licence). */
export default function G1Catalogue({ variant }: FigureProps) {
  const [colour, setColour] = useState<"family" | "licence">(variant === "licence" ? "licence" : "family");
  const [names, setNames] = useState(true);
  const [hideHuge, setHideHuge] = useState(false);
  const [sel, setSel] = useState<string>("kimi-k3");
  const { placed, unplaced } = useMemo(() => placeModels(MODELS, hideHuge), [hideHuge]);
  const xmax = Math.max(...placed.map((m) => m.params_b)) * 1.6;
  const ymax = Math.max(...placed.map((m) => m.active_b ?? 0)) * 1.6;
  const X = (v: number) => BOX.x + ((lg(v) - lg(0.2)) / (lg(xmax) - lg(0.2))) * BOX.w;
  const Y = (v: number) => BOX.y + BOX.h - ((lg(v) - lg(0.2)) / (lg(ymax) - lg(0.2))) * BOX.h;
  const keys = colour === "family" ? FAMILY : LICENCE;
  const keyOf = (m: Model) => (colour === "family" ? m.family : m.licence_class);
  const present = (Object.keys(keys) as (keyof typeof keys)[]).filter((k) => placed.some((m) => keyOf(m) === k));
  const cls = (m: Model) => (keys as Record<string, { cls: string }>)[keyOf(m)]?.cls ?? "fill-ink-faint";
  const radius = (m: Model) => 4 + 4 * Math.min(1, Math.max(0, Math.log10((m.context || 4096) / 4096) / 2.4));
  // names go on biggest first, and only where they would cover neither a name already drawn nor any dot (their own aside):
  // right of the dot first, left of it when the right is taken
  const labels = useMemo(() => {
    type Label = { id: string; x: number; x0: number; y: number; text: string; w: number; end: boolean };
    if (!names) return [] as Label[];
    const dots = placed.map((m) => ({ id: m.id, cx: X(m.params_b), cy: Y(m.active_b ?? 0), r: radius(m) }));
    const covers = (id: string, x0: number, x1: number, y: number) =>
      dots.some((d) => {
        if (d.id === id) return false;
        const nx = Math.max(x0, Math.min(d.cx, x1));
        const ny = Math.max(y - 5, Math.min(d.cy, y + 5));
        return (d.cx - nx) ** 2 + (d.cy - ny) ** 2 < (d.r + 1.5) ** 2;
      });
    const out: Label[] = [];
    for (const m of [...placed].sort((a, b) => b.params_b - a.params_b)) {
      const text = m.name.replace(/ Instruct| IT$| Open$/i, "");
      const w = Math.min(NAME_MAX, text.length * 5);
      const cx = X(m.params_b);
      const y = Y(m.active_b ?? 0);
      const free = (x0: number) => {
        if (x0 < BOX.x + 2 || x0 + w > BOX.x + BOX.w - 2) return false;
        if (out.some((p) => Math.abs(p.y - y) < 11 && x0 < p.x0 + p.w + 4 && p.x0 < x0 + w + 4)) return false;
        return !covers(m.id, x0, x0 + w, y);
      };
      const right = cx + radius(m) + 3;
      const left = cx - radius(m) - 3 - w;
      if (free(right)) out.push({ id: m.id, x: right, x0: right, y, text, w, end: false });
      else if (free(left)) out.push({ id: m.id, x: left + w, x0: left, y, text, w, end: true });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [names, placed]);
  const shown = MODELS.find((m) => m.id === sel) ?? MODELS[0];
  const frac = shown.active_b == null ? null : (100 * shown.active_b) / shown.params_b;
  return (
    <FigureFrame
      id="g1-catalogue"
      title="Every model in the snapshot, on two axes"
      tag="Precomputed"
      caption="Thirty-three models across twenty-two architectures and nearly four orders of magnitude (catalogue snapshot, Dec 2026). **Total size on the horizontal axis, what is active per token on the vertical** — a dense model sits on the diagonal, and everything below it is sparse."
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <div className="flex items-center gap-1.5" role="group" aria-label="colour by">
            <span className="text-[13px] text-ink-soft">colour by</span>
            <FigButton pressed={colour === "family"} onClick={() => setColour("family")}>
              family
            </FigButton>
            <FigButton pressed={colour === "licence"} onClick={() => setColour("licence")}>
              licence
            </FigButton>
          </div>
          <Check label="names" checked={names} onChange={setNames} />
          <Check label="hide the ones that need a datacentre" checked={hideHuge} onChange={setHideHuge} />
        </div>
        <div className="space-y-4">
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Total parameters against active parameters per token, one dot per model" className="w-full" data-testid="catalogue-plot">
            <clipPath id="g1-clip">
              <rect x={BOX.x + 1} y={BOX.y + 1} width={BOX.w - 2} height={BOX.h - 2} />
            </clipPath>
            {ticks.map((v) => (
              <g key={v}>
                {v <= xmax ? (
                  <>
                    <line x1={X(v)} x2={X(v)} y1={BOX.y} y2={BOX.y + BOX.h} className="stroke-border" strokeDasharray="3 3" />
                    <text x={X(v)} y={BOX.y + BOX.h + 14} textAnchor="middle" className="fill-ink-soft text-[10px]">
                      {tickLabel(v)}
                    </text>
                  </>
                ) : null}
                {v <= ymax ? (
                  <>
                    <line x1={BOX.x} x2={BOX.x + BOX.w} y1={Y(v)} y2={Y(v)} className="stroke-border" strokeDasharray="3 3" />
                    <text x={BOX.x - 6} y={Y(v) + 3.5} textAnchor="end" className="fill-ink-soft text-[10px]">
                      {tickLabel(v)}
                    </text>
                  </>
                ) : null}
              </g>
            ))}
            <rect x={BOX.x} y={BOX.y} width={BOX.w} height={BOX.h} className="fill-none stroke-ink-faint" />
            <text x={BOX.x + BOX.w / 2} y={H - 8} textAnchor="middle" className="fill-ink-soft text-[10px]">
              total parameters (B)
            </text>
            <text x={BOX.x} y={BOX.y - 3} className="fill-ink-soft text-[10px]">
              active per token (B)
            </text>
            <g clipPath="url(#g1-clip)">
              <rect x={BOX.x} y={BOX.y} width={Math.max(0, X(Math.min(xmax, 60)) - BOX.x)} height={BOX.h} className="fill-success" opacity={0.08} />
              <line x1={X(0.2)} y1={Y(0.2)} x2={X(xmax)} y2={Y(xmax)} className="stroke-ink-faint" strokeDasharray="4 3" strokeWidth={1.2} />
              <text x={X(Math.min(xmax, 60)) - 6} y={BOX.y + 14} textAnchor="end" className="fill-success text-[9.5px]">
                fits in 32 GB at four bits
              </text>
              {placed.map((m) => (
                <circle key={m.id} cx={X(m.params_b)} cy={Y(m.active_b ?? 0)} r={radius(m)} className={`${cls(m)} stroke-card cursor-pointer`} opacity={m.id === sel ? 1 : 0.85} strokeWidth={m.id === sel ? 2 : 1} onMouseEnter={() => setSel(m.id)} onClick={() => setSel(m.id)}>
                  <title>{`${m.name}: ${fmtB(m.params_b)} total, ${fmtB(m.active_b)} active`}</title>
                </circle>
              ))}
              {labels.map((l) => (
                <text key={l.id} x={l.x} y={l.y + 3} textAnchor={l.end ? "end" : "start"} className="fill-ink-soft text-[8.8px]">
                  {l.text}
                </text>
              ))}
            </g>
            {unplaced.length ? (
              <text x={BOX.x + 8} y={BOX.y + 30} className="fill-ink-soft text-[9px]">
                {`not drawn, active count not stated: ${unplaced.map((m) => m.name).join(", ")}`}
              </text>
            ) : null}
          </svg>
          <div className="grid gap-5 text-[12px] md:grid-cols-2">
            <div>
              <p className="mb-1.5 text-[12.5px] font-semibold text-ink">{colour === "family" ? "families" : "what you may do with it"}</p>
              <ul className="space-y-1" data-testid="catalogue-key">
                {present.map((k) => (
                  <li key={k} className="flex items-center gap-2">
                    <span className={`size-2.5 shrink-0 rounded-full ${(keys as Record<string, { swatch: string }>)[k].swatch}`} />
                    <span className="flex-1 text-ink">{(keys as Record<string, { label: string }>)[k].label}</span>
                    <span className="font-mono text-ink-soft" data-testid={`key-count-${k}`}>
                      {placed.filter((m) => keyOf(m) === k).length}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 leading-5 text-ink-soft">Dot size is the context window. On the dashed line, every parameter works on every token. Below it, most of the model sits idle for any given token — that is what sparse means. The shaded band is roughly what a 32 GB machine can hold at four bits a weight.</p>
            </div>
            <div className="rounded-md border border-hairline bg-surface-2/50 p-2.5" data-testid="catalogue-detail">
              <Select label="inspect" value={sel} options={MODELS.map((m) => ({ id: m.id, label: m.name }))} onChange={setSel} labelWidth="w-12" />
              <p className="mt-2 text-[12.5px] font-semibold text-ink">{shown.name}</p>
              <p className="text-ink-soft">
                {shown.publisher} · {shown.arch}
              </p>
              <p className="mt-1 text-ink">
                {fmtB(shown.params_b)} total · <b>{fmtB(shown.active_b)}</b> active{frac != null ? ` (${frac.toFixed(frac < 10 ? 1 : 0)} %)` : ""} · {fmtCtx(shown.context)} context
              </p>
              <p className="text-ink">
                {FAMILY[shown.family].label} · {shown.licence}
              </p>
              {shown.notes[0] ? <p className="mt-1 italic text-ink-soft">{shown.notes[0]}</p> : null}
            </div>
          </div>
        </div>
      </div>
    </FigureFrame>
  );
}
