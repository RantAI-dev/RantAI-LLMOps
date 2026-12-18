"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Check, FigButton, Select, Slider, fmt } from "@/modules/learn/figures/controls";
import { paintGrid } from "@/modules/learn/figures/field";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { css, useThemeColors, type Palette } from "@/modules/learn/figures/use-theme-colors";
import { useFrameLoop } from "@/modules/learn/figures/use-frame-loop";
import { DATASET_NAMES, FEATURES, FEATURE_SETS } from "@/modules/learn/lib/datasets2d";
import { DEFAULT_CONFIG, SHAPES, THUMB_GRID, PlaygroundModel, type FeatureSet, type PlaygroundConfig, type ShapeId } from "@/modules/learn/lib/playground";

const NW = 560;
const NH = 300;
/** Epochs trained per animation frame at most: slow enough to watch the boundary move. */
const EPOCHS_PER_FRAME = 3;

function drawNetwork(canvas: HTMLCanvasElement | null, m: PlaygroundModel, pal: Palette, grad: boolean, thumbs: HTMLCanvasElement[]) {
  const ctx = canvas?.getContext("2d");
  if (!canvas || !ctx) return;
  const sizes = m.net.sizes;
  const cols = sizes.length;
  const maxN = Math.max(...sizes);
  const S = Math.min(40, (NH - 16) / maxN - 6);
  const xOf = (c: number) => 56 + (c * (NW - 112)) / (cols - 1);
  const yOf = (c: number, i: number) => {
    const n = sizes[c];
    const span = n * (S + 6);
    return (NH - span) / 2 + i * (S + 6) + S / 2 + 3;
  };
  const k = canvas.width / NW;
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.clearRect(0, 0, NW, NH);

  const step = grad ? m.lastStep() : [];
  let off = 0;
  for (let l = 0; l < m.net.layers; l++) {
    const nin = sizes[l];
    const nout = sizes[l + 1];
    for (let j = 0; j < nout; j++) {
      for (let i = 0; i < nin; i++) {
        const w = m.net.W[l][j * nin + i];
        ctx.beginPath();
        ctx.moveTo(xOf(l) + S / 2, yOf(l, i));
        ctx.lineTo(xOf(l + 1) - S / 2, yOf(l + 1, j));
        ctx.strokeStyle = css(w >= 0 ? pal.info : pal.warning, 0.5);
        ctx.lineWidth = Math.max(0.4, Math.min(5, Math.abs(w) * 1.6));
        ctx.stroke();
        if (grad) {
          const d = step[off + j * nin + i] ?? 0;
          const a = Math.min(1, Math.abs(d) / 0.04);
          if (a > 0.05) {
            ctx.beginPath();
            ctx.moveTo(xOf(l) + S / 2, yOf(l, i));
            ctx.lineTo(xOf(l + 1) - S / 2, yOf(l + 1, j));
            ctx.strokeStyle = css(d > 0 ? pal.success : pal.danger, a);
            ctx.lineWidth = 1.6;
            ctx.stroke();
          }
        }
      }
    }
    off += nin * nout;
  }
  let t = 0;
  ctx.imageSmoothingEnabled = true;
  for (let c = 0; c < cols; c++) {
    for (let i = 0; i < sizes[c]; i++) {
      const x = xOf(c) - S / 2;
      const y = yOf(c, i) - S / 2;
      const th = thumbs[t++];
      if (th) ctx.drawImage(th, x, y, S, S);
      ctx.strokeStyle = css(pal.border, 1);
      ctx.lineWidth = 1;
      ctx.strokeRect(x, y, S, S);
      if (c === 0) {
        ctx.fillStyle = css(pal.inkSoft, 1);
        ctx.font = "11px ui-sans-serif, system-ui, sans-serif";
        ctx.textAlign = "right";
        ctx.fillText(FEATURES[i]?.label ?? "", x - 6, y + S / 2 + 4);
      }
    }
  }
}

/** A small network trained in the browser on a 2-D dataset: watch the boundary bend, and the loss curves part or fall. */
export default function A3Playground() {
  const [cfg, setCfg] = useState<PlaygroundConfig>(DEFAULT_CONFIG);
  const [running, setRunning] = useState(false);
  const [showGrad, setShowGrad] = useState(false);
  const [showHeld, setShowHeld] = useState(false);
  const [, setFrame] = useState(0);
  const pal = useThemeColors();
  const root = useRef<HTMLDivElement>(null);
  const bigRef = useRef<HTMLCanvasElement>(null);
  const netRef = useRef<HTMLCanvasElement>(null);
  const [m, setModel] = useState(() => new PlaygroundModel(DEFAULT_CONFIG));
  const thumbs = useRef<HTMLCanvasElement[]>([]);

  const paint = useCallback(() => {
    const mm = m;
    paintGrid(bigRef.current, mm.outputField(), pal);
    const fields = mm.nodeFields();
    const flat = fields.flat();
    while (thumbs.current.length < flat.length) {
      const c = document.createElement("canvas");
      c.width = THUMB_GRID;
      c.height = THUMB_GRID;
      thumbs.current.push(c);
    }
    flat.forEach((f, i) => paintGrid(thumbs.current[i], f, pal));
    drawNetwork(netRef.current, mm, pal, showGrad, thumbs.current);
  }, [m, pal, showGrad]);

  const tick = useCallback(() => {
    m.tick(performance.now() + 10, EPOCHS_PER_FRAME);
    paint();
    setFrame((f) => f + 1);
  }, [m, paint]);

  useFrameLoop(running, tick, root);
  useEffect(() => {
    paint();
  }, [paint]);

  const rebuild = (next: PlaygroundConfig) => {
    setCfg(next);
    setRunning(false);
    setModel(new PlaygroundModel(next));
    setFrame((f) => f + 1);
  };
  const change = (patch: Partial<PlaygroundConfig>) => rebuild({ ...cfg, ...patch });
  const setLr = (lr: number) => {
    setCfg((c) => ({ ...c, lr }));
    m.setLr(lr);
  };

  const last = m.trainLoss[m.epoch];
  const heldLast = m.heldLoss[m.epoch];
  const hist = useMemo(() => {
    const n = m.epoch + 1;
    const stride = Math.max(1, Math.ceil(n / 220));
    const idx: number[] = [];
    for (let i = 0; i < n; i += stride) idx.push(i);
    if (idx[idx.length - 1] !== n - 1) idx.push(n - 1);
    return idx;
    // `m.epoch` changes every frame, which is what re-derives this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m, m.epoch]);
  const CW = 260;
  const CH = 120;
  const xmax = Math.max(100, m.epoch);
  const cx = (e: number) => 28 + (e / xmax) * (CW - 36);
  const cy = (v: number) => CH - 16 - (Math.min(1.4, v) / 1.4) * (CH - 26);
  const line = (a: number[]) => hist.map((i) => `${cx(i).toFixed(1)},${cy(a[i]).toFixed(1)}`).join(" ");
  const pct = (v: number) => ((v + 1) / 2) * 100;

  return (
    <FigureFrame
      id="a3-playground"
      title="The playground: train one yourself"
      tag="Computed live"
      caption="Press Train. Each small square is one neuron's own picture of the plane, the lines between them are the weights (thick for large, orange for negative), and the big square is what the whole network currently believes. Switch on the gradients to see which way the last epoch nudged each connection, and on the held-out points to see the half of the data that is never trained on."
    >
      <div ref={root} className="space-y-4">
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,300px)]">
          <div className="space-y-2">
            <canvas ref={netRef} width={NW * 2} height={NH * 2} className="aspect-[560/300] w-full rounded-md border border-hairline bg-background" role="img" aria-label="The network: its inputs, hidden neurons and output, each drawn as a small picture of the plane" />
            <svg viewBox={`0 0 ${CW} ${CH}`} role="img" aria-label="Loss on the training points and on the held-out points, by epoch" className="h-auto w-full">
              <line x1="28" x2={CW - 8} y1={cy(0)} y2={cy(0)} className="stroke-ink-faint" />
              <line x1="28" x2={CW - 8} y1={cy(1)} y2={cy(1)} className="stroke-border" strokeDasharray="3 3" />
              <text x="24" y={cy(1) + 3} textAnchor="end" className="fill-ink-soft text-[9px]">1</text>
              <text x="24" y={cy(0) + 3} textAnchor="end" className="fill-ink-soft text-[9px]">0</text>
              <text x={CW - 8} y={CH - 3} textAnchor="end" className="fill-ink-soft text-[9px]">epoch {xmax}</text>
              <polyline fill="none" strokeWidth="1.8" className="stroke-warning" points={line(m.trainLoss)} />
              <polyline fill="none" strokeWidth="1.8" className="stroke-purple" points={line(m.heldLoss)} />
            </svg>
            <p className="flex flex-wrap items-center gap-x-3 text-[11px] text-ink-soft">
              <span><span className="mr-1 inline-block h-0.5 w-4 bg-warning align-middle" />train</span>
              <span><span className="mr-1 inline-block h-0.5 w-4 bg-purple align-middle" />held-out</span>
            </p>
          </div>
          <div className="space-y-2">
            <div className="relative aspect-square w-full max-w-[300px] overflow-hidden rounded-md border border-hairline">
              <canvas ref={bigRef} width={56} height={56} className="absolute inset-0 size-full" role="img" aria-label="What the whole network predicts over the plane, with the data points" />
              <svg viewBox="0 0 100 100" className="absolute inset-0 size-full" aria-hidden>
                {m.train.map((p, i) => (
                  <circle key={i} cx={pct(p.x)} cy={100 - pct(p.y)} r="1.7" className={p.label === 1 ? "fill-info stroke-card" : "fill-danger stroke-card"} strokeWidth="0.5" />
                ))}
                {showHeld
                  ? m.held.map((p, i) => <circle key={`h${i}`} cx={pct(p.x)} cy={100 - pct(p.y)} r="1.9" className={p.label === 1 ? "fill-none stroke-info" : "fill-none stroke-danger"} strokeWidth="0.8" />)
                  : null}
              </svg>
            </div>
          </div>
        </div>
        <p className="rounded-md bg-surface-2 px-3 py-2 font-mono text-[12px] text-ink" aria-live="off" data-testid="play-readout">
          epoch <span data-testid="play-epoch">{m.epoch}</span> · train loss <span data-testid="play-loss">{fmt(last, 3)}</span> · held-out loss <span data-testid="play-held">{fmt(heldLast, 3)}</span>
        </p>
        <div className="grid gap-x-8 gap-y-2 md:grid-cols-2">
          <Select label="Dataset" value={cfg.data} options={DATASET_NAMES} onChange={(data) => change({ data })} />
          <Slider label="Noise" value={cfg.noise} min={0} max={1} step={0.05} onChange={(noise) => change({ noise })} labelWidth="w-16" />
          <Select label="Inputs" value={cfg.feat} options={[{ id: "plain", label: "x₁, x₂" }, { id: "squares", label: "+ squares (x₁², x₂², x₁x₂)" }, { id: "sines", label: "+ squares and sines" }] satisfies { id: FeatureSet; label: string }[]} onChange={(feat) => change({ feat })} />
          <Select label="Activation" value={cfg.act} options={[{ id: "tanh", label: "tanh" }, { id: "relu", label: "ReLU" }, { id: "sigmoid", label: "sigmoid" }]} onChange={(act) => change({ act })} />
          <Slider label="Learning rate" value={cfg.lr} min={0.005} max={0.3} step={0.005} digits={3} onChange={setLr} labelWidth="w-16" />
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Network shape">
            <span className="w-16 shrink-0 text-[13px] text-ink-soft">Shape</span>
            {(Object.keys(SHAPES) as ShapeId[]).map((s) => (
              <FigButton key={s} pressed={cfg.shape === s} onClick={() => change({ shape: s })}>
                {SHAPES[s].label}
              </FigButton>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <FigButton pressed={running} onClick={() => setRunning((r) => !r)}>
            {running ? "Pause" : m.epoch > 0 ? "Resume" : "Train"}
          </FigButton>
          <FigButton onClick={() => rebuild(cfg)}>Reset</FigButton>
          <Check label="Gradients" checked={showGrad} onChange={setShowGrad} />
          <Check label="Held-out points" checked={showHeld} onChange={setShowHeld} />
          <span className="text-[12px] text-ink-soft">{FEATURE_SETS[cfg.feat]} inputs, {m.net.paramCount()} parameters</span>
        </div>
      </div>
    </FigureFrame>
  );
}
