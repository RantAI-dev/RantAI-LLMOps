"use client";

import { useCallback, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";

import { cn } from "@/lib/utils";
import { useFrameLoop } from "@/modules/learn/figures/use-frame-loop";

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
  format,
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
  /** How the value reads in the readout (for a slider on a log scale or one that counts in thousands); the default is `fmt(value, digits)`. */
  format?: (v: number) => string;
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
      <output className={cn("shrink-0 text-right font-mono text-[12px] text-ink tabular-nums", format ? "w-20" : "w-12")}>{format ? format(value) : fmt(value, digits)}</output>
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
  className,
}: {
  label: string;
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
  labelWidth?: string;
  /** For a select whose longest option needs a whole row of the control grid (e.g. `md:col-span-3`). */
  className?: string;
}) {
  return (
    <label className={cn("flex items-center gap-2 text-[13px]", className)}>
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

/** A labelled row of buttons of which exactly one is pressed (a segmented choice). */
export function Seg<T extends string>({
  label,
  value,
  options,
  onChange,
  labelWidth = "w-14",
}: {
  label: string;
  value: T;
  options: readonly { id: T; label: string }[];
  onChange: (v: T) => void;
  labelWidth?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={label}>
      <span className={cn("shrink-0 text-[13px] text-ink-soft", labelWidth)}>{label}</span>
      {options.map((o) => (
        <FigButton key={o.id} pressed={value === o.id} onClick={() => onChange(o.id)}>
          {o.label}
        </FigButton>
      ))}
    </div>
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

// ---------------------------------------------------------------------------------------------------------------
// Timeline: Play / Pause and a scrubber for the figures that animate (docs/RENCANA-LEARN-2.md section 2.2)
// ---------------------------------------------------------------------------------------------------------------

/** Moves a playhead forward by `dt` seconds. At the end it wraps to the start (`loop`) or stops there (`done`). */
export function advanceTime(t: number, dt: number, duration: number, loop: boolean): { t: number; done: boolean } {
  const next = t + dt;
  if (next < duration) return { t: next, done: false };
  return loop && duration > 0 ? { t: next % duration, done: false } : { t: duration, done: true };
}

const REDUCED = "(prefers-reduced-motion: reduce)";

/** True when the visitor asked their system for less motion. */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    (cb) => {
      if (typeof window === "undefined" || !window.matchMedia) return () => {};
      const mq = window.matchMedia(REDUCED);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => typeof window !== "undefined" && Boolean(window.matchMedia?.(REDUCED).matches),
    () => false,
  );
}

/**
 * The playhead of an animated figure. It never starts by itself: `play()` starts it, it pauses when the figure scrolls out of
 * view (see `useFrameLoop`), and with reduced motion on `play()` jumps to the end instead of animating (the scrubber still
 * shows every moment in between). `initial` is where the playhead rests before the first Play (a figure that is worth reading
 * finished starts at its end).
 */
export function useTimeline(duration: number, watch: RefObject<Element | null>, loop = false, initial = 0) {
  const [t, setT] = useState(initial);
  const [playing, setPlaying] = useState(false);
  const tRef = useRef(initial);
  const last = useRef(0);
  const reduced = usePrefersReducedMotion();

  useFrameLoop(
    playing,
    () => {
      const now = performance.now();
      const dt = last.current ? Math.min((now - last.current) / 1000, 0.1) : 0;
      last.current = now;
      const r = advanceTime(tRef.current, dt, duration, loop);
      tRef.current = r.t;
      setT(r.t);
      if (r.done) setPlaying(false);
    },
    watch,
  );

  const seek = useCallback(
    (v: number) => {
      const c = Math.min(Math.max(v, 0), duration);
      tRef.current = c;
      setT(c);
      setPlaying(false);
    },
    [duration],
  );
  const play = useCallback(() => {
    if (reduced) {
      tRef.current = duration;
      setT(duration);
      return;
    }
    if (tRef.current >= duration) {
      tRef.current = 0;
      setT(0);
    }
    last.current = 0;
    setPlaying(true);
  }, [duration, reduced]);
  const pause = useCallback(() => setPlaying(false), []);
  return { t, playing, play, pause, toggle: () => (playing ? pause() : play()), seek, reduced };
}

/** Play / Pause button, a scrubber and the time read-out. Feed it the values of `useTimeline`. */
export function Timeline({
  t,
  duration,
  playing,
  onToggle,
  onSeek,
  reduced,
  label = "Time",
}: {
  t: number;
  duration: number;
  playing: boolean;
  onToggle: () => void;
  onSeek: (t: number) => void;
  reduced?: boolean;
  label?: string;
}) {
  return (
    <div className="flex items-center gap-3" data-testid="timeline">
      <FigButton onClick={onToggle} pressed={playing} label={playing ? "Pause" : "Play"}>
        {playing ? "Pause" : "Play"}
      </FigButton>
      <Slider className="flex-1" label={label} value={t} min={0} max={duration} step={duration / 200} onChange={onSeek} digits={1} labelWidth="w-10" />
      <span className="shrink-0 font-mono text-[12px] text-ink-soft tabular-nums">/ {fmt(duration, 1)} s</span>
      {reduced ? <span className="shrink-0 text-[11px] text-ink-faint">reduced motion: Play jumps to the end</span> : null}
    </div>
  );
}
