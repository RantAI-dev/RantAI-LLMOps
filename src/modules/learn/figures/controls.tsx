"use client";

import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** `-0.00` never shows: values that round to zero print as 0. */
export function fmt(x: number, digits = 2): string {
  const s = x.toFixed(digits);
  return /^-0(\.0+)?$/.test(s) ? s.slice(1) : s;
}

/** A labelled range input with a live numeric readout; keyboard operable (arrow keys) like any native slider. */
export function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  digits = 2,
  className,
  labelWidth = "w-14",
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  digits?: number;
  className?: string;
  labelWidth?: string;
}) {
  return (
    <label className={cn("flex items-center gap-2 text-[13px]", className)}>
      <span className={cn("shrink-0 text-ink-soft", labelWidth)}>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 min-w-0 flex-1 cursor-pointer accent-primary"
      />
      <output className="w-12 shrink-0 text-right font-mono text-[12px] text-ink tabular-nums">{fmt(value, digits)}</output>
    </label>
  );
}

/** A small preset or action button inside a figure. */
export function FigButton({ children, onClick, pressed, label }: { children: ReactNode; onClick: () => void; pressed?: boolean; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      aria-label={label}
      className={cn(
        "rounded-md border px-2.5 py-1 text-[12px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring",
        pressed ? "border-ink bg-ink font-semibold text-background" : "border-border bg-background text-ink hover:bg-surface-2",
      )}
    >
      {children}
    </button>
  );
}

/** A labelled native select, styled like the other figure controls. */
export function Select<T extends string>({
  label,
  value,
  options,
  onChange,
  labelWidth = "w-16",
}: {
  label: string;
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
  labelWidth?: string;
}) {
  return (
    <label className="flex items-center gap-2 text-[13px]">
      <span className={cn("shrink-0 text-ink-soft", labelWidth)}>{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        aria-label={label}
        className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-[13px] text-ink"
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A labelled checkbox. */
export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-[13px] text-ink">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-4 accent-primary" />
      {label}
    </label>
  );
}
