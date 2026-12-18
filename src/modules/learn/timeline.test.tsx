import { act, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { advanceTime, Timeline, useTimeline } from "@/modules/learn/figures/controls";

describe("advanceTime", () => {
  it("moves the playhead forward", () => {
    expect(advanceTime(1, 0.5, 10, false)).toEqual({ t: 1.5, done: false });
  });
  it("stops at the end, or wraps when it loops", () => {
    expect(advanceTime(9.8, 0.5, 10, false)).toEqual({ t: 10, done: true });
    const wrapped = advanceTime(9.8, 0.5, 10, true);
    expect(wrapped.done).toBe(false);
    expect(wrapped.t).toBeCloseTo(0.3, 9);
  });
});

function Harness({ duration = 8, loop = false }: { duration?: number; loop?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const tl = useTimeline(duration, ref, loop);
  return (
    <div ref={ref}>
      <Timeline t={tl.t} duration={duration} playing={tl.playing} onToggle={tl.toggle} onSeek={tl.seek} reduced={tl.reduced} />
      <output data-testid="t">{tl.t}</output>
    </div>
  );
}

function mockMotion(reduce: boolean) {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: reduce && q.includes("reduce"), media: q, addEventListener: () => {}, removeEventListener: () => {} }));
}

afterEach(() => vi.unstubAllGlobals());

describe("Timeline", () => {
  it("does not start by itself, plays and pauses on the button, and the scrubber seeks", () => {
    mockMotion(false);
    render(<Harness />);
    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
    expect(screen.getByTestId("t")).toHaveTextContent("0");
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
    act(() => {
      fireEvent.change(screen.getByRole("slider", { name: /time/i }), { target: { value: "4" } });
    });
    expect(screen.getByTestId("t")).toHaveTextContent("4");
  });
  it("with reduced motion, Play jumps to the end instead of animating", () => {
    mockMotion(true);
    render(<Harness duration={8} />);
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(screen.getByTestId("t")).toHaveTextContent("8");
    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
    expect(screen.getByText(/reduced motion/)).toBeInTheDocument();
  });
});
