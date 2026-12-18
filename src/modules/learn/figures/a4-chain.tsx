"use client";

import { useMemo, useState } from "react";

import { FigButton, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { Net } from "@/modules/learn/lib/nn";

const W = 560;
const H = 270;
const X = { in: 70, hid: 250, out: 420 };
const IN_Y = [95, 175];
const HID_Y = [75, 195];
const OUT_Y = 135;
const INPUT = [1, 0.5];
const TARGET = 1;
const STEPS = ["Forward", "The loss's slope", "Through tanh", "Into the weights", "One layer further"];

/** A 2-2-1 network with fixed weights, run forwards and then backwards one rule at a time. */
export default function A4Chain() {
  const [step, setStep] = useState(0);
  const t = useMemo(() => {
    const net = Net.fromWeights([2, 2, 1], [[0.8, -0.4, 0.3, 0.9], [0.9, -0.5]], [[0, 0], [0]]);
    return { net, tr: net.trace(INPUT, TARGET) };
  }, []);
  const { net, tr } = t;
  const out = tr.out;
  const dOut = 2 * (out - TARGET); // dLoss/d(out)
  const w1 = [net.W[1][0], net.W[1][1]];
  const nodeFill = "fill-card stroke-ink";
  const sign = (v: number) => (v < 0 ? "−" : "") + Math.abs(v).toFixed(3);

  const text = [
    `Values flow left to right. The hidden values are tanh(${fmt(tr.z[0][0], 3)}) = ${fmt(tr.a[1][0], 3)} and tanh(${fmt(tr.z[0][1], 3)}) = ${fmt(tr.a[1][1], 3)}; the output is ${fmt(out, 3)} and, against the target ${TARGET}, the loss is (${fmt(out, 3)} − ${TARGET})² = ${fmt(tr.loss, 3)}.`,
    `The loss's own slope is the first number of the backward pass: ∂loss/∂ŷ = 2(ŷ − y) = 2(${fmt(out, 3)} − ${TARGET}) = ${fmt(dOut, 3)}.`,
    `Through the output tanh, multiply by its local slope 1 − ŷ² = ${fmt(1 - out * out, 3)}: the signal arriving at the output's score is δ = ${fmt(dOut, 3)} × ${fmt(1 - out * out, 3)} = ${fmt(tr.delta[1][0], 3)}.`,
    `A weight's gradient is what came back times what went in: ∂loss/∂w = δ × a. For the two weights into the output that is ${fmt(tr.delta[1][0], 3)} × ${fmt(tr.a[1][0], 3)} = ${fmt(tr.gW[1][0], 3)} and ${fmt(tr.delta[1][0], 3)} × ${fmt(tr.a[1][1], 3)} = ${fmt(tr.gW[1][1], 3)}.`,
    `The same two steps once more. Each hidden node is handed δ × its outgoing weight (${fmt(tr.delta[1][0], 3)} × ${fmt(w1[0], 2)} and × ${fmt(w1[1], 2)}), times its own tanh slope, giving ${fmt(tr.delta[0][0], 3)} and ${fmt(tr.delta[0][1], 3)}. Each first-layer weight's gradient is that δ times the input it carried.`,
  ];

  const edge = (x1: number, y1: number, x2: number, y2: number, w: number, label: string, grad: string | null, key: string) => {
    const mx = x1 + (x2 - x1) * 0.55;
    const my = y1 + (y2 - y1) * 0.55;
    return (
      <g key={key}>
        <line x1={x1 + 18} y1={y1} x2={x2 - 18} y2={y2} className={w >= 0 ? "stroke-info" : "stroke-warning"} strokeWidth={1 + Math.abs(w) * 2} strokeOpacity="0.6" />
        <text x={mx} y={my - 5} textAnchor="middle" className="fill-ink-soft stroke-card stroke-[3] font-mono text-[10px] [paint-order:stroke]">
          w={label}
        </text>
        {grad ? (
          <text x={mx} y={my + 8} textAnchor="middle" className="fill-success stroke-card stroke-[3] font-mono text-[10px] font-semibold [paint-order:stroke]">
            ∂={grad}
          </text>
        ) : null}
      </g>
    );
  };

  return (
    <FigureFrame
      id="a4-chain"
      title="Backpropagation, with the numbers"
      tag="Computed live"
      caption="The same tiny network, forwards and then backwards. Going forward, each node computes a value. Going back, each node is handed how much the loss changes per unit of its output, multiplies that by its own local slope, and passes the result on. A weight's gradient is always the same product: what came back, times what went in."
    >
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="A network with two inputs, two hidden units and one output, annotated with values and gradients" className="w-full">
        {edge(X.in, IN_Y[0], X.hid, HID_Y[0], net.W[0][0], fmt(net.W[0][0], 1), step >= 4 ? sign(tr.gW[0][0]) : null, "e00")}
        {edge(X.in, IN_Y[1], X.hid, HID_Y[0], net.W[0][1], fmt(net.W[0][1], 1), step >= 4 ? sign(tr.gW[0][1]) : null, "e01")}
        {edge(X.in, IN_Y[0], X.hid, HID_Y[1], net.W[0][2], fmt(net.W[0][2], 1), step >= 4 ? sign(tr.gW[0][2]) : null, "e10")}
        {edge(X.in, IN_Y[1], X.hid, HID_Y[1], net.W[0][3], fmt(net.W[0][3], 1), step >= 4 ? sign(tr.gW[0][3]) : null, "e11")}
        {edge(X.hid, HID_Y[0], X.out, OUT_Y, w1[0], fmt(w1[0], 1), step >= 3 ? sign(tr.gW[1][0]) : null, "o0")}
        {edge(X.hid, HID_Y[1], X.out, OUT_Y, w1[1], fmt(w1[1], 1), step >= 3 ? sign(tr.gW[1][1]) : null, "o1")}
        {IN_Y.map((y, i) => (
          <g key={`in${i}`}>
            <circle cx={X.in} cy={y} r="18" className={nodeFill} />
            <text x={X.in} y={y + 4} textAnchor="middle" className="fill-ink font-mono text-[12px]">{INPUT[i]}</text>
            <text x={X.in - 28} y={y + 4} textAnchor="end" className="fill-ink-soft text-[11px]">x{i + 1}</text>
          </g>
        ))}
        {HID_Y.map((y, i) => (
          <g key={`h${i}`}>
            <circle cx={X.hid} cy={y} r="18" className={nodeFill} />
            <text x={X.hid} y={y + 4} textAnchor="middle" className="fill-ink font-mono text-[11px]">{fmt(tr.a[1][i], 3)}</text>
            <text x={X.hid} y={y - 24} textAnchor="middle" className="fill-ink-soft text-[10px]">hidden {i + 1} (tanh)</text>
            {step >= 4 ? (
              <text x={X.hid} y={y + 34} textAnchor="middle" className="fill-danger font-mono text-[10px] font-semibold">δ={sign(tr.delta[0][i])}</text>
            ) : null}
          </g>
        ))}
        <g>
          <circle cx={X.out} cy={OUT_Y} r="20" className={nodeFill} />
          <text x={X.out} y={OUT_Y + 4} textAnchor="middle" className="fill-ink font-mono text-[11px]">{fmt(out, 3)}</text>
          <text x={X.out} y={OUT_Y - 28} textAnchor="middle" className="fill-ink-soft text-[10px]">output ŷ (tanh)</text>
          {step >= 1 ? <text x={X.out} y={OUT_Y + 38} textAnchor="middle" className="fill-danger font-mono text-[10px] font-semibold">∂L/∂ŷ={sign(dOut)}</text> : null}
          {step >= 2 ? <text x={X.out} y={OUT_Y + 51} textAnchor="middle" className="fill-danger font-mono text-[10px] font-semibold">δ={sign(tr.delta[1][0])}</text> : null}
        </g>
        <g>
          <rect x="490" y={OUT_Y - 24} width="62" height="48" rx="6" className="fill-surface-2 stroke-border" />
          <text x="521" y={OUT_Y - 8} textAnchor="middle" className="fill-ink-soft text-[10px]">loss</text>
          <text x="521" y={OUT_Y + 10} textAnchor="middle" className="fill-ink font-mono text-[12px]">{fmt(tr.loss, 3)}</text>
          <text x="521" y={OUT_Y + 40} textAnchor="middle" className="fill-ink-soft text-[10px]">target {TARGET}</text>
        </g>
      </svg>
      <div className="mt-1 flex flex-wrap gap-1.5" role="group" aria-label="Backpropagation steps">
        {STEPS.map((s, i) => (
          <FigButton key={s} pressed={step === i} onClick={() => setStep(i)}>
            {i + 1}. {s}
          </FigButton>
        ))}
        <FigButton onClick={() => setStep((s) => Math.min(STEPS.length - 1, s + 1))}>Next</FigButton>
      </div>
      <p className="mt-3 rounded-md bg-surface-2 px-3 py-2 text-[13px] leading-6 text-ink" aria-live="polite" data-testid="chain-text">
        {text[step]}
      </p>
    </FigureFrame>
  );
}
