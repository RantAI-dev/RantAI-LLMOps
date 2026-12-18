"use client";

import { useState } from "react";

import { FigButton, Select, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { PRESETS, countParams, headDimOf, kvBytesPerToken, type ModelShape } from "@/modules/learn/lib/param-count";

const int = (n: number) => n.toLocaleString("en-US");
const gb = (bytes: number) => bytes / 1024 ** 3;

function NumberField({ label, value, onChange, min = 1 }: { label: string; value: number; onChange: (n: number) => void; min?: number }) {
  return (
    <label className="flex items-center gap-2 text-[12px]">
      <span className="w-20 shrink-0 text-ink-soft">{label}</span>
      <input
        type="number"
        min={min}
        value={value}
        onChange={(e) => onChange(Math.max(min, Math.floor(Number(e.target.value) || min)))}
        aria-label={label}
        className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 font-mono text-[12px] text-ink"
      />
    </label>
  );
}

/** A real model's shape in a form: parameter count by line, and the cache of keys and values per token. */
export default function C11Shape() {
  const [presetId, setPresetId] = useState(PRESETS[0].id);
  const [shape, setShape] = useState<ModelShape>(PRESETS[0].shape);
  const [bytes, setBytes] = useState<"2" | "1" | "4">("2");
  const [context, setContext] = useState(8192);
  const preset = PRESETS.find((p) => p.id === presetId) ?? null;
  const count = countParams(shape);
  const kv = kvBytesPerToken(shape, Number(bytes));
  const mha = kvBytesPerToken({ ...shape, kvHeads: shape.heads }, Number(bytes));
  const set = (patch: Partial<ModelShape>) => {
    setPresetId("");
    setShape((s) => ({ ...s, ...patch }));
  };
  const valid = shape.heads % shape.kvHeads === 0;
  return (
    <FigureFrame
      id="c11-shape"
      title="From a model's shape to its parameter count"
      tag="Computed live"
      bodyClassName="leading-5"
      caption="The shapes of the four presets were read from each model's published configuration file, and the totals the hub reports for them are shown next to the count computed here. Edit any number to see where the parameters go. The keys and values of every earlier word are kept in memory while generating; grouped-query attention shares them between several query heads, which is what shrinks that cache."
    >
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Model presets">
        <span className="text-[12px] text-ink-soft">Preset</span>
        {PRESETS.map((p) => (
          <FigButton
            key={p.id}
            pressed={presetId === p.id}
            onClick={() => {
              setPresetId(p.id);
              setShape(p.shape);
            }}
          >
            {p.label}
          </FigButton>
        ))}
      </div>
      <div className="mt-3 grid gap-x-4 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-4">
        <NumberField label="Vocabulary" value={shape.vocab} onChange={(n) => set({ vocab: n })} />
        <NumberField label="Hidden size" value={shape.hidden} onChange={(n) => set({ hidden: n, headDim: undefined })} />
        <NumberField label="Layers" value={shape.layers} onChange={(n) => set({ layers: n })} />
        <NumberField label="Query heads" value={shape.heads} onChange={(n) => set({ heads: n })} />
        <NumberField label="Key-value heads" value={shape.kvHeads} onChange={(n) => set({ kvHeads: n })} />
        <NumberField label="MLP width" value={shape.ffn} onChange={(n) => set({ ffn: n })} />
        <label className="flex items-center gap-2 text-[12px] text-ink">
          <input type="checkbox" checked={shape.tied} onChange={(e) => set({ tied: e.target.checked })} className="size-4 accent-primary" />
          Output head tied to the embedding
        </label>
        <p className="text-[12px] text-ink-soft">Width of one head: {headDimOf(shape)}</p>
      </div>
      {!valid ? <p className="mt-2 text-[12px] text-danger dark:text-danger-solid">The number of query heads should be a multiple of the key-value heads.</p> : null}
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[520px] text-left text-[12px]" data-testid="shape-table">
          <thead className="text-ink-soft">
            <tr>
              <th className="py-1 pr-2 font-medium">Part</th>
              <th className="py-1 pr-2 text-right font-medium">Each</th>
              <th className="py-1 pr-2 text-right font-medium">Times</th>
              <th className="py-1 pr-2 text-right font-medium">Total</th>
              <th className="py-1 font-medium">Where it comes from</th>
            </tr>
          </thead>
          <tbody>
            {count.lines.map((l) => (
              <tr key={l.id} className="border-t border-hairline text-ink">
                <td className="py-1 pr-2">{l.label}</td>
                <td className="py-1 pr-2 text-right font-mono tabular-nums">{int(l.perLayer)}</td>
                <td className="py-1 pr-2 text-right font-mono tabular-nums">{l.times}</td>
                <td className="py-1 pr-2 text-right font-mono tabular-nums">{int(l.total)}</td>
                <td className="py-1 text-ink-soft">{l.note}</td>
              </tr>
            ))}
            <tr className="border-t border-border font-semibold text-ink">
              <td className="py-1 pr-2">Total</td>
              <td />
              <td />
              <td className="py-1 pr-2 text-right font-mono tabular-nums" data-testid="shape-total">
                {int(count.total)}
              </td>
              <td className="py-1 text-ink-soft">
                {preset
                  ? preset.published === count.total
                    ? `the hub reports ${int(preset.published)}, the same`
                    : `the hub reports ${int(preset.published)}, ${int(preset.published - count.total)} more (probably 64 stored rotation numbers in each of 32 layers, which are not learned)`
                  : "your own shape"}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[13px] text-ink">
        About {fmt(count.total / 1e9, 2)} billion parameters; {fmt((count.embedding / count.total) * 100, 1)} % of them are in the embedding and the output head.
      </p>
      <div className="mt-3 grid items-center gap-2 sm:grid-cols-2">
        <Select label="Bytes per number" value={bytes} options={[{ id: "4", label: "4 (32-bit)" }, { id: "2", label: "2 (16-bit)" }, { id: "1", label: "1 (8-bit)" }]} onChange={setBytes} labelWidth="w-32" />
        <NumberField label="Context length" value={context} onChange={setContext} />
      </div>
      <p className="mt-2 rounded-md bg-surface-2 px-3 py-2 text-[13px] text-ink" aria-live="polite" data-testid="shape-kv">
        Keys and values for one word: {int(kv)} bytes ({fmt(kv / 1024, 0)} KiB). For {int(context)} words: {fmt(gb(kv * context), 2)} GiB. With one key-value head per query head it would be {fmt(gb(mha * context), 2)} GiB.
      </p>
    </FigureFrame>
  );
}
