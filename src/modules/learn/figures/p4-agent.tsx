"use client";

import { useMemo, useRef, useState } from "react";

import { Check, Seg, Slider, Timeline, useTimeline } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { REPLY, agentRun, type AgentMsg, type AgentTone, type Episode } from "@/modules/learn/lib/applied";

const DURATION = 14;
const ROLE: Record<AgentMsg["role"], string> = { system: "text-ink-soft", user: "text-info", assistant: "text-primary", tool: "text-purple", note: "text-warning" };
const TONE: Record<AgentTone, string> = { muted: "text-ink", accent: "text-primary", green: "text-success", red: "text-danger", c7: "text-warning", blue: "text-info" };
const BAR: Record<AgentTone, string> = { muted: "fill-ink-soft", accent: "fill-primary", green: "fill-success", red: "fill-danger", c7: "fill-warning", blue: "fill-info" };
const msgText = (m: AgentMsg) => (m.cleared ? "[old tool result cleared]" : m.tier === 2 ? `[cut to head and tail] ${m.text}` : m.tier === 3 ? `[digested to one line] ${m.text}` : m.text);
const kfmt = (v: number) => (v >= 1000 ? `${(v / 1024).toFixed(v % 1024 ? 1 : 0)}k` : String(v));

/** An agent loop, one message at a time: a scripted episode run through one loop's rules (lesson P4). */
export default function P4Agent() {
  const [sc, setSc] = useState<Episode>("healthy");
  const [win, setWin] = useState<"2048" | "4096" | "8192">("4096");
  const [limit, setLimit] = useState(8);
  const [compaction, setCompaction] = useState(true);
  const [guard, setGuard] = useState(true);
  const [warn, setWarn] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  const tl = useTimeline(DURATION, root, false, DURATION);
  const W = Number(win);
  const run = useMemo(() => agentRun(sc, { win: W, limit, compaction, guard, warn }), [sc, W, limit, compaction, guard, warn]);
  const F = run.frames;
  const N = F.length;
  const ix = Math.min(N - 1, Math.floor((tl.t / DURATION) * N));
  const fr = F[ix];
  const rounds = fr.msgs.filter((m) => m.role === "assistant" && m.call).length;
  // the chart
  const bw = 330;
  const bh = 190;
  const ymax = W * 1.12;
  const Y = (v: number) => bh - (v / ymax) * bh;
  const gap = 2;
  const colW = Math.max(3, (bw - gap * N) / N);
  return (
    <FigureFrame
      id="p4-agent"
      title="An agent loop, one message at a time"
      tag="Schematic"
      caption="A scripted episode run through **one loop's rules** (an illustration, not a standard): the request budget is min(0.7 × window, window − reply − 256); before each request the context is compacted cheapest tier first (clear old tool results but the newest three, cut long older messages, digest the rest); an identical failing call gets a warning note the second time and stops the loop the third; the loop ends after a set number of tool rounds. Scrub to step through it."
    >
      <div ref={root} className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Seg label="episode" value={sc} onChange={setSc} options={[{ id: "healthy", label: "five tool calls" }, { id: "loop", label: "a failing call" }, { id: "long", label: "long outputs" }]} labelWidth="w-32" />
          <Seg label="window" value={win} onChange={setWin} options={[{ id: "2048", label: "2k" }, { id: "4096", label: "4k" }, { id: "8192", label: "8k" }]} labelWidth="w-32" />
          <Slider label="tool-round limit" value={limit} min={2} max={8} step={1} digits={0} onChange={setLimit} labelWidth="w-32" />
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            <Check label="compaction" checked={compaction} onChange={setCompaction} />
            <Check label="loop guard" checked={guard} onChange={setGuard} />
            <Check label="last-call notice" checked={warn} onChange={setWarn} />
          </div>
        </div>
        <Timeline t={tl.t} duration={DURATION} playing={tl.playing} onToggle={tl.toggle} onSeek={tl.seek} reduced={tl.reduced} label="Step" />
        <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <div>
            <div className="mb-1 flex items-baseline justify-between text-[11px]">
              <span className="font-semibold text-ink" data-testid="p4-step">{`the context at step ${ix + 1} of ${N}`}</span>
              <span className="text-ink-soft">tokens</span>
            </div>
            <ul className="space-y-0.5 rounded-md border border-border bg-surface-2 p-2" data-testid="p4-msgs">
              {fr.msgs.map((m, i) => (
                <li key={i} className={`flex items-baseline gap-2 rounded px-1 text-[11px] ${i === fr.msgs.length - 1 && ix > 0 ? "bg-card" : ""}`}>
                  <span className={`w-16 shrink-0 font-semibold ${ROLE[m.role]}`}>{m.role}</span>
                  <span className={`min-w-0 flex-1 truncate ${m.call ? "font-mono" : ""} ${m.cleared || m.tier ? "text-ink-soft" : "text-ink"}`} title={msgText(m)}>{msgText(m)}</span>
                  <span className={`shrink-0 font-mono ${m.tier ? "text-warning" : "text-ink"}`}>{m.tok}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="space-y-3">
            <svg viewBox={`0 0 ${bw + 56} ${bh + 28}`} role="img" aria-label="Tokens in the context at each step of the episode, against the budget and the window" className="w-full">
              {[0, W / 2, W].map((v) => (
                <text key={v} x={46} y={Y(v) + 3} textAnchor="end" className="fill-ink-soft font-mono text-[9.5px]">{kfmt(v)}</text>
              ))}
              <g transform="translate(52 6)">
                <line x1={0} x2={bw} y1={Y(W)} y2={Y(W)} className="stroke-danger" strokeDasharray="4 3" />
                <line x1={0} x2={bw} y1={Y(run.budget)} y2={Y(run.budget)} className="stroke-warning" strokeDasharray="4 3" />
                <line x1={0} x2={bw} y1={Y(0)} y2={Y(0)} className="stroke-border" />
                {F.map((f, i) => (
                  <rect key={i} x={i * (colW + gap)} y={Y(f.tok)} width={colW} height={Y(0) - Y(f.tok)} className={i === ix ? "fill-primary" : "fill-info"} opacity={i === ix ? 1 : i < ix ? 0.55 : 0.2} />
                ))}
                {F.map((f, i) => (f.tone === "red" || f.tone === "c7" || f.tone === "blue" ? <circle key={`d${i}`} cx={i * (colW + gap) + colW / 2} cy={Y(f.tok) - 6} r={2.6} className={BAR[f.tone]} /> : null))}
                <text x={bw} y={Y(W) - 4} textAnchor="end" className="fill-danger text-[9.5px]">{`window ${W}`}</text>
                <text x={4} y={Y(run.budget) - 4} className="fill-warning text-[9.5px]">{`budget ${run.budget}`}</text>
                {Y(W - REPLY) - Y(W) >= 16 ? <text x={bw} y={(Y(W) + Y(W - REPLY)) / 2 + 3} textAnchor="end" className="fill-danger text-[9.5px]">reply room</text> : null}
                <text x={bw} y={bh + 16} textAnchor="end" className="fill-ink-soft text-[9.5px]">step →</text>
              </g>
            </svg>
            <dl className="space-y-1 text-[12px]" data-testid="p4-readout">
              <div className="flex justify-between gap-3">
                <dt className="text-ink-soft">tokens in the context</dt>
                <dd className="font-mono font-semibold text-ink">{`${fr.tok} (${((100 * fr.tok) / W).toFixed(0)} % of the window)`}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-ink-soft">tool rounds used</dt>
                <dd className="font-mono font-semibold text-ink">{`${rounds} of ${limit}`}</dd>
              </div>
            </dl>
            <p className={`text-[11.5px] font-semibold ${TONE[fr.tone]}`} data-testid="p4-event">{fr.ev}</p>
          </div>
        </div>
      </div>
    </FigureFrame>
  );
}
