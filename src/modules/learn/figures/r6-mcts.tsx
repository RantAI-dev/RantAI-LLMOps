"use client";

import { useMemo, useRef, useState } from "react";

import { FigButton, Slider, Timeline, useTimeline } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { Row } from "@/modules/learn/figures/rl-grid";
import { css, mix, useThemeColors } from "@/modules/learn/figures/use-theme-colors";
import { gameTree, mcts, minimax, randomValue, uct } from "@/modules/learn/lib/rl";

const DURATION = 6;
const TW = 560;
const TH = 300;
const TREE = gameTree();
const MM = TREE.map((_, id) => minimax(TREE, id));
const RV = TREE.map((_, id) => randomValue(TREE, id));
const seg = (f: number, a: number, b: number) => Math.max(0, Math.min(1, (f - a) / (b - a)));

/** The tree's node positions: leaves evenly spaced, parents centred over their children. */
const POS: [number, number][] = (() => {
  const pos = new Array<[number, number]>(TREE.length);
  const lv = (d: number) => 26 + (d * (TH - 26 - 52)) / 3;
  const leaves = TREE.filter((n) => !n.kids.length);
  leaves.forEach((n, i) => {
    pos[n.id] = [18 + ((i + 0.5) * (TW - 36)) / leaves.length, lv(3)];
  });
  for (let d = 2; d >= 0; d--) {
    for (const n of TREE.filter((m) => m.depth === d)) {
      const xs = n.kids.map((k) => pos[k][0]);
      pos[n.id] = [(Math.min(...xs) + Math.max(...xs)) / 2, lv(d)];
    }
  }
  return pos;
})();

/** Monte Carlo tree search on a three-move game, one iteration at a time (lesson R6). */
export default function R6Mcts() {
  const [iters, setIters] = useState(12);
  const [c, setC] = useState(1.4);
  const [seed, setSeed] = useState(17);
  const root = useRef<HTMLDivElement>(null);
  const tl = useTimeline(DURATION, root, false, DURATION);
  const pal = useThemeColors();
  const res = useMemo(() => mcts(TREE, iters, c, seed), [iters, c, seed]);
  const f = tl.t / DURATION;
  const phase = f < 0.24 ? 0 : f < 0.49 ? 1 : f < 0.74 ? 2 : 3;
  const st = phase === 3 ? res.after : res.before;
  const L = res.last;
  const sel = L.added >= 0 ? L.path.slice(0, -1) : L.path;
  const nroot = Math.max(1, st.N[0]);
  const kids = TREE[0].kids;
  const most = kids.reduce((b, k) => (st.N[k] > st.N[b] ? k : b), kids[0]);
  const nm = (id: number) => TREE[id].name;
  const pathD = (ids: number[]) => ids.map((id, i) => `${i ? "L" : "M"}${POS[id][0].toFixed(1)},${POS[id][1].toFixed(1)}`).join("");
  const words = [
    "Selecting: " + sel.map(nm).join(" → "),
    L.added >= 0 ? "Expanding: " + nm(L.added) + " joins the tree" : "Expanding: nothing — the game is over at " + nm(sel[sel.length - 1]),
    "Rolling out: " + L.roll.map(nm).join(" → ") + " — " + (L.result ? "A" : "B") + " wins",
    "Backing up: +1 visit" + (L.result ? " and +1 win for A" : "") + " on " + L.path.length + " node" + (L.path.length === 1 ? "" : "s"),
  ][phase];
  const phaseLabels = ["selection", "expansion", "rollout", "backup"];
  return (
    <FigureFrame
      id="r6-mcts"
      title="Monte Carlo tree search, one iteration at a time"
      tag="Computed live"
      caption="A three-move game: A picks a, b or c, B replies, A moves again, and each leaf says who won. Circles are nodes in the search tree, labelled with their visit count N; colour is A's win rate Q (blue good for A, orange good for B). Step through the latest iteration: selection by UCT, expansion of one new node, a random rollout, and the backup of the result along the path."
    >
      <div ref={root} className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="iterations" value={iters} min={1} max={300} step={1} digits={0} onChange={setIters} labelWidth="w-28" />
          <Slider label="exploration c" value={c} min={0} max={2.5} step={0.05} onChange={setC} labelWidth="w-28" />
          <div>
            <FigButton onClick={() => setSeed((s) => s + 1)}>New seed</FigButton>
          </div>
        </div>
        <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,270px)]">
          <svg viewBox={`0 0 ${TW} ${TH}`} role="img" aria-label="The search tree: visit counts and win rates of every node, and the path of the latest iteration" className="w-full" data-testid="r6-tree">
            {TREE.filter((n) => n.parent >= 0).map((n) => {
              const [x1, y1] = POS[n.parent];
              const [x2, y2] = POS[n.id];
              const inT = st.inTree[n.id];
              return <line key={n.id} x1={x1} y1={y1} x2={x2} y2={y2} className={inT ? "stroke-ink-soft" : "stroke-border"} strokeWidth={inT ? 1 + 4 * Math.sqrt(st.N[n.id] / nroot) : 1} strokeDasharray={inT ? undefined : "3 4"} />;
            })}
            {sel.length > 1 ? <path d={pathD(sel)} pathLength={1} fill="none" strokeWidth={3.2} strokeDasharray={`${phase === 0 ? seg(f, 0, 0.2) : 1} 1`} className="stroke-primary" /> : null}
            {phase >= 1 && L.added >= 0 ? <path d={pathD([sel[sel.length - 1], L.added])} pathLength={1} fill="none" strokeWidth={3.2} strokeDasharray={`${phase === 1 ? seg(f, 0.25, 0.45) : 1} 1`} className="stroke-primary" /> : null}
            {phase >= 2 && L.roll.length > 1 ? <path d={pathD(L.roll)} pathLength={1} fill="none" strokeWidth={3.2} strokeDasharray="0.012 0.012" opacity={phase === 2 ? 0.4 + 0.6 * seg(f, 0.5, 0.7) : 1} className="stroke-purple" /> : null}
            {kids.map((k) => (
              <text key={k} x={(POS[0][0] + POS[k][0]) / 2 + (POS[k][0] < POS[0][0] ? -11 : 11)} y={(POS[0][1] + POS[k][1]) / 2 - 3} textAnchor="middle" className="fill-ink text-[12px] font-bold">{TREE[k].name}</text>
            ))}
            {TREE.map((n) => {
              const [x, y] = POS[n.id];
              const inT = st.inTree[n.id];
              const N = st.N[n.id];
              const Q = N ? st.W[n.id] / N : 0.5;
              const onPath = phase === 3 && L.path.includes(n.id);
              if (!n.kids.length) {
                const hot = onPath || (phase === 2 && n.id === L.roll[L.roll.length - 1]);
                return (
                  <g key={n.id}>
                    <rect x={x - 8} y={y - 8} width={16} height={16} rx={3} fill={css(mix(pal.card, n.value ? pal.info : pal.warning, inT ? 0.55 : 0.22))} className={hot ? (phase === 2 ? "stroke-purple" : "stroke-primary") : "stroke-transparent"} strokeWidth={2} />
                    <text x={x} y={y + 3.5} textAnchor="middle" className="fill-ink text-[10px] font-bold">{n.value ? "A" : "B"}</text>
                    {N ? <text x={x} y={y + 21} textAnchor="middle" className="fill-ink-soft font-mono text-[9px]">×{N}</text> : null}
                  </g>
                );
              }
              const fresh = n.id === L.added && phase >= 1;
              return (
                <g key={n.id} data-node={n.id}>
                  <circle cx={x} cy={y} r={13} fill={inT ? (N ? css(mix(pal.card, Q >= 0.5 ? pal.info : pal.warning, 0.65 * Math.abs(2 * Q - 1))) : css(pal.surface2)) : css(pal.card)} strokeDasharray={inT ? undefined : "2 3"} className="stroke-ink-soft" />
                  {onPath || fresh ? <circle cx={x} cy={y} r={16.5} fill="none" strokeWidth={2.4} className="stroke-primary" /> : null}
                  {inT ? <text x={x} y={y + 3.5} textAnchor="middle" className="fill-ink font-mono text-[10px] font-bold">{N}</text> : null}
                  {inT && N && n.depth > 0 ? (
                    <text x={x} y={y + 26} textAnchor="middle" className="fill-ink-soft font-mono text-[9px]">{`Q ${Q.toFixed(2)}`}</text>
                  ) : null}
                  {n.depth === 0 ? <text x={x + 22} y={y + 3.5} className="fill-ink-soft text-[10px]">A to move</text> : null}
                </g>
              );
            })}
          </svg>
          <div className="space-y-3 text-[12.5px]">
            <p className="font-semibold text-ink">{`root moves ${phase === 3 ? "after" : "before"} iteration ${iters}`}</p>
            <table className="w-full text-[12px]" data-testid="r6-table">
              <thead>
                <tr className="text-right text-[10.5px] text-ink-soft">
                  <th className="text-left font-normal">move</th>
                  <th className="font-normal">N</th>
                  <th className="font-normal">Q</th>
                  <th className="font-normal">UCT</th>
                  <th className="font-normal">minimax</th>
                </tr>
              </thead>
              <tbody className="font-mono">
                {kids.map((k) => {
                  const N = st.N[k];
                  const u = N && st.N[0] ? uct(TREE, st, 0, k, c) : Infinity;
                  return (
                    <tr key={k} className="text-right">
                      <td className={`text-left font-sans font-bold ${k === most && N ? "text-primary" : "text-ink"}`}>{TREE[k].name}</td>
                      <td>{N}</td>
                      <td>{N ? (st.W[k] / N).toFixed(2) : "–"}</td>
                      <td>{Number.isFinite(u) ? u.toFixed(2) : "∞"}</td>
                      <td className={`font-sans ${MM[k] ? "text-info" : "text-warning"}`}>{MM[k] ? "A wins" : "B wins"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="space-y-0.5" data-testid="r6-readout">
              <Row k="MCTS would play" v={st.N[most] ? `${nm(most)} (most visited)` : "–"} strong tone="text-primary" />
              <Row k="minimax best move" v="b" strong tone="text-info" />
              <Row k="random play rates c" v={`${RV[kids[2]].toFixed(2)} vs b ${RV[kids[1]].toFixed(2)}`} />
            </div>
            <p className="rounded-md border border-hairline bg-surface-2/50 p-2 text-[11.5px] leading-5 text-ink" data-testid="r6-phase">
              <b>{phaseLabels[phase]}.</b> {words}
            </p>
          </div>
        </div>
        <Timeline t={tl.t} duration={DURATION} playing={tl.playing} onToggle={tl.toggle} onSeek={tl.seek} reduced={tl.reduced} />
      </div>
    </FigureFrame>
  );
}
