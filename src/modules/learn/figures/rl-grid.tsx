"use client";

import { css, mix, useThemeColors } from "@/modules/learn/figures/use-theme-colors";
import { ARROWS, GH, GOAL, GW, START, WALLS, isTerminal } from "@/modules/learn/lib/rl";

const CS = 62;
const W = GW * CS;
const H = GH * CS;

/**
 * The 5 x 4 gridworld of lessons R1 and R2: a coloured cell per state (blue above zero, orange below), its number, the greedy arrow,
 * the goal and the pit, two hatched walls, and optionally the path of one episode. Shared by both figures; not a figure itself.
 */
export function GridView({ value, pi, path, label }: { value: (s: number) => number; pi?: ArrayLike<number>; path?: readonly number[] | null; label: string }) {
  const pal = useThemeColors();
  const centre = (s: number): [number, number] => [(s % GW) * CS + CS / 2, Math.floor(s / GW) * CS + CS / 2];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="w-full max-w-[420px]" data-testid="rl-grid">
      <defs>
        <pattern id="rl-hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="7" className="stroke-border" strokeWidth={1} />
        </pattern>
      </defs>
      {Array.from({ length: GW * GH }, (_, s) => {
        const x = (s % GW) * CS;
        const y = Math.floor(s / GW) * CS;
        if (WALLS.has(s)) {
          return (
            <g key={s}>
              <rect x={x + 1.5} y={y + 1.5} width={CS - 3} height={CS - 3} rx={5} className="fill-surface-2" />
              <rect x={x + 1.5} y={y + 1.5} width={CS - 3} height={CS - 3} rx={5} fill="url(#rl-hatch)" />
            </g>
          );
        }
        const term = isTerminal(s);
        const v = value(s);
        const fill = term ? css(mix(pal.card, s === GOAL ? pal.success : pal.danger, 0.38)) : css(mix(pal.card, v >= 0 ? pal.info : pal.warning, 0.65 * Math.min(1, Math.abs(v))));
        const act = pi ? pi[s] : -1;
        return (
          <g key={s} data-cell={s}>
            <rect x={x + 1.5} y={y + 1.5} width={CS - 3} height={CS - 3} rx={5} fill={fill} />
            {term ? (
              <>
                <text x={x + CS / 2} y={y + CS * 0.47} textAnchor="middle" className="fill-ink font-mono text-[15px] font-bold">
                  {s === GOAL ? "+1" : "−1"}
                </text>
                <text x={x + CS / 2} y={y + CS * 0.72} textAnchor="middle" className="fill-ink text-[11px]">
                  {s === GOAL ? "goal" : "pit"}
                </text>
              </>
            ) : (
              <>
                {s === START ? (
                  <text x={x + 7} y={y + CS - 8} className="fill-primary text-[10px] font-bold">
                    S
                  </text>
                ) : null}
                <text x={x + CS / 2} y={y + CS * 0.34} textAnchor="middle" className="fill-ink font-mono text-[11px]">
                  {(Math.abs(v) < 0.005 ? 0 : v).toFixed(2)}
                </text>
                {act >= 0 ? (
                  <text x={x + CS / 2} y={y + CS * 0.78} textAnchor="middle" className="fill-ink text-[20px] font-semibold">
                    {ARROWS[act]}
                  </text>
                ) : null}
              </>
            )}
            {s === START ? <rect x={x + 3} y={y + 3} width={CS - 6} height={CS - 6} rx={4} className="fill-none stroke-primary" strokeWidth={1.5} /> : null}
          </g>
        );
      })}
      {path && path.length > 1 ? (
        <polyline
          points={path.map((s, i) => { const [px, py] = centre(s); const j = (((i * 7) % 5) - 2) * CS * 0.025; return `${(px + j).toFixed(1)},${(py + j).toFixed(1)}`; }).join(" ")}
          fill="none"
          strokeLinejoin="round"
          strokeWidth={1.8}
          opacity={0.45}
          className="stroke-primary"
        />
      ) : null}
    </svg>
  );
}

/** One "label ........ value" row of a readout. */
export function Row({ k, v, strong, tone }: { k: string; v: string; strong?: boolean; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-[12.5px]">
      <span className="text-ink-soft">{k}</span>
      <span className={`font-mono tabular-nums ${strong ? "font-bold" : ""} ${tone ?? "text-ink"}`}>{v}</span>
    </div>
  );
}
