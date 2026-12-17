"use client";

import { useId, useState } from "react";

import { Textarea } from "@/components/ui/textarea";
import type { CompareSettings } from "@/modules/playground/lib/compare";

const FIELD = "w-full rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50";
const LABEL = "text-[13px] font-medium text-ink";
const HELP = "text-[12px] text-ink-soft";

/** The settings every compared model shares: system prompt, temperature, output cap, run order. */
export function CompareSettingsPanel({
  value,
  onChange,
  disabled,
}: {
  value: CompareSettings;
  onChange: (next: CompareSettings) => void;
  disabled: boolean;
}) {
  const id = useId();
  // Keep what is typed as text so "0." or an empty box does not fight the number.
  const [temp, setTemp] = useState(String(value.temperature));
  const [max, setMax] = useState(value.maxTokens === null ? "" : String(value.maxTokens));

  return (
    <div className="grid grid-cols-1 gap-3 rounded-md border border-hairline bg-surface-2 p-3 md:grid-cols-2">
      <div className="space-y-1 md:col-span-2">
        <label htmlFor={`${id}-system`} className={LABEL}>
          System prompt
        </label>
        <Textarea
          id={`${id}-system`}
          value={value.system}
          onChange={(e) => onChange({ ...value, system: e.target.value })}
          placeholder="Optional. Sent to every model."
          rows={2}
          disabled={disabled}
          className="min-h-[56px] text-sm"
        />
      </div>
      <div className="space-y-1">
        <label htmlFor={`${id}-temp`} className={LABEL}>
          Temperature
        </label>
        <input
          id={`${id}-temp`}
          type="number"
          min={0}
          max={2}
          step={0.1}
          value={temp}
          disabled={disabled}
          onChange={(e) => {
            setTemp(e.target.value);
            const n = Number(e.target.value);
            if (e.target.value !== "" && Number.isFinite(n)) onChange({ ...value, temperature: Math.min(2, Math.max(0, n)) });
          }}
          className={FIELD}
        />
        <p className={HELP}>Same for every model.</p>
      </div>
      <div className="space-y-1">
        <label htmlFor={`${id}-max`} className={LABEL}>
          Max output tokens
        </label>
        <input
          id={`${id}-max`}
          type="number"
          min={1}
          max={32768}
          step={1}
          value={max}
          disabled={disabled}
          placeholder="Engine default"
          onChange={(e) => {
            setMax(e.target.value);
            const n = Number(e.target.value);
            if (e.target.value === "") onChange({ ...value, maxTokens: null });
            else if (Number.isFinite(n) && n >= 1) onChange({ ...value, maxTokens: Math.min(32768, Math.floor(n)) });
          }}
          className={FIELD}
        />
      </div>
      <div className="space-y-1 md:col-span-2">
        <label className="flex items-center gap-2 text-sm text-ink">
          <input
            type="checkbox"
            checked={value.oneAtATime}
            disabled={disabled}
            onChange={(e) => onChange({ ...value, oneAtATime: e.target.checked })}
            className="size-4 accent-[var(--primary)]"
          />
          Run one model at a time
        </label>
        <p className={HELP}>Slower overall, but timings are not affected by models sharing the GPU.</p>
      </div>
    </div>
  );
}
