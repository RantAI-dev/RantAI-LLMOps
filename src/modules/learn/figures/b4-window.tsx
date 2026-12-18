"use client";

import { useState } from "react";

import { Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";

/** Key and value storage per token for the example model: layers, key/value heads, head width, bytes per number. */
const KV = { layers: 36, kvHeads: 8, headDim: 128, bytes: 2 } as const;
const kvBytesPerToken = 2 * KV.layers * KV.kvHeads * KV.headDim * KV.bytes;

const W = 520;
const H = 190;
const PAD = { l: 40, r: 46, t: 12, b: 26 };
const LO = 512;
const HI = 131072;
const sx = (n: number) => PAD.l + ((Math.log(n) - Math.log(LO)) / (Math.log(HI) - Math.log(LO))) * (W - PAD.l - PAD.r);
const share = (n: number, d: number) => n / (6 * d + n);
const kvGB = (n: number) => (n * kvBytesPerToken) / 1e9;
const KVMAX = kvGB(HI);
const label = (n: number) => (n >= 1024 ? `${Math.round(n / 1024)}k` : String(n));
const grid = Array.from({ length: 40 }, (_, k) => Math.round(Math.exp(Math.log(LO) + (k / 39) * (Math.log(HI) - Math.log(LO)))));

/** A conversation against a context window: what is re-sent, what is dropped, and the two costs of length. */
export default function B4Window() {
  const [windowSize, setWindow] = useState(8192);
  const [perTurn, setPerTurn] = useState(400);
  const [turns, setTurns] = useState(30);
  const [d, setD] = useState(2560);
  const total = turns * perTurn;
  const keptTurns = Math.min(turns, Math.floor(windowSize / perTurn));
  const dropped = turns - keptTurns;
  const sent = keptTurns * perTurn; // whole turns only
  const sy = (v: number) => H - PAD.b - v * (H - PAD.t - PAD.b);
  const attPts = grid.map((n) => `${sx(n).toFixed(1)},${sy(share(n, d)).toFixed(1)}`).join(" ");
  const kvPts = grid.map((n) => `${sx(n).toFixed(1)},${sy(kvGB(n) / KVMAX).toFixed(1)}`).join(" ");
  const cells = Array.from({ length: Math.min(turns, 100) }, (_, i) => i);
  return (
    <FigureFrame
      id="b4-window"
      title="What the model can see, and what it costs"
      tag="Computed live"
      caption={`A model reads a fixed number of positions and keeps nothing between calls, so every call re-sends the conversation, and when it no longer fits the oldest turns are dropped without a word to the model. Below, the two costs of length against the window, whose axis is logarithmic: attention's share of the work per token (left axis, for the width you pick) and the memory of the key-value cache (right axis, for a model with ${KV.layers} layers and ${KV.kvHeads} key-value heads of width ${KV.headDim}, stored with ${KV.bytes} bytes per number).`}
    >
      <div className="grid gap-x-8 gap-y-1.5 md:grid-cols-2">
        <Slider label="Window" value={windowSize} min={LO} max={HI} step={512} digits={0} onChange={setWindow} labelWidth="w-28" />
        <Slider label="Model width" value={d} min={512} max={4096} step={256} digits={0} onChange={setD} labelWidth="w-28" />
        <Slider label="Tokens per turn" value={perTurn} min={50} max={2000} step={50} digits={0} onChange={setPerTurn} labelWidth="w-28" />
        <Slider label="Turns so far" value={turns} min={1} max={100} step={1} digits={0} onChange={setTurns} labelWidth="w-28" />
      </div>
      <div className="mt-3 flex flex-wrap gap-1" role="img" aria-label={`${turns} turns of conversation: ${dropped} dropped, ${keptTurns} kept`} data-testid="window-turns">
        {cells.map((i) => (
          <span key={i} className={"h-4 w-4 rounded-sm border " + (i < dropped ? "border-dashed border-ink-faint bg-transparent" : "border-solid border-ink-soft bg-primary-soft")} />
        ))}
        {turns > 100 ? <span className="text-[11px] text-ink-soft">…</span> : null}
      </div>
      <p className="mt-1 rounded-md bg-surface-2 px-3 py-2 text-[12px] leading-5 text-ink" aria-live="polite" data-testid="window-readout">
        The window holds {label(windowSize)} ({windowSize.toLocaleString("en-US")}) tokens.{" "}
        {keptTurns === 0
          ? `The conversation is ${total.toLocaleString("en-US")} tokens, and the newest turn alone (${perTurn.toLocaleString("en-US")} tokens) does not fit, so no whole turn can be sent here; a real application would cut that turn short or refuse it, and the model would see nothing of the chat`
          : `The conversation is ${total.toLocaleString("en-US")} tokens, so the model is sent ${sent.toLocaleString("en-US")} of them: ${keptTurns} of ${turns} turns kept and ${dropped} oldest ${dropped === 1 ? "turn" : "turns"} dropped${dropped > 0 ? ", which it is not told about" : ""}`}. At this window, attention is {fmt(share(windowSize, d) * 100, 0)} % of the work for each new token, one head of one layer scores {((windowSize * (windowSize + 1)) / 2).toLocaleString("en-US")} pairs while reading a full window, and the cache takes {fmt(kvGB(windowSize))} GB.
      </p>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Attention's share of the work and the cache size against the window" className="mt-2 w-full">
        {[0, 0.5, 1].map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={sy(v)} y2={sy(v)} className={v === 0 ? "stroke-ink-faint" : "stroke-border"} strokeDasharray={v === 0 ? undefined : "3 3"} />
            <text x={PAD.l - 5} y={sy(v) + 3} textAnchor="end" className="fill-warning text-[9px] dark:fill-warning-solid">
              {Math.round(v * 100)}%
            </text>
            <text x={W - PAD.r + 5} y={sy(v) + 3} className="fill-info text-[9px] dark:fill-info-bright">
              {fmt(v * KVMAX, 0)} GB
            </text>
          </g>
        ))}
        {[512, 2048, 8192, 32768, 131072].map((n) => (
          <text key={n} x={sx(n)} y={H - 8} textAnchor="middle" className="fill-ink-soft text-[9px]">
            {label(n)}
          </text>
        ))}
        <polyline fill="none" strokeWidth="2" className="stroke-warning" points={attPts} />
        <polyline fill="none" strokeWidth="2" className="stroke-info" points={kvPts} />
        <line x1={sx(windowSize)} x2={sx(windowSize)} y1={PAD.t} y2={H - PAD.b} className="stroke-ink-soft" strokeDasharray="4 3" />
        <circle cx={sx(windowSize)} cy={sy(share(windowSize, d))} r="4" className="fill-warning" />
        <circle cx={sx(windowSize)} cy={sy(kvGB(windowSize) / KVMAX)} r="4" className="fill-info" />
        <text x={PAD.l + 4} y={PAD.t + 10} className="fill-warning text-[10px] dark:fill-warning-solid">
          share of the work spent on attention
        </text>
        <text x={PAD.l + 4} y={PAD.t + 23} className="fill-info text-[10px] dark:fill-info-bright">
          key-value cache
        </text>
      </svg>
    </FigureFrame>
  );
}
