import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentType } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { FIGURE_HEIGHTS, FIGURE_IDS } from "@/modules/learn/figures/ids";
import { FIGURES } from "@/modules/learn/figures/registry";

const modules = import.meta.glob<{ default: ComponentType }>("./figures/*.tsx");

beforeAll(() => {
  // jsdom has no canvas: figures must still mount (they paint only when a 2D context exists).
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});

const load = async (id: string) => (await modules[`./figures/${id}.tsx`]()).default;

describe("figure registry", () => {
  it("lists the same figures in ids.ts, registry.tsx and as files", () => {
    expect(Object.keys(FIGURES).sort()).toEqual([...FIGURE_IDS].sort());
    expect(Object.keys(FIGURE_HEIGHTS).sort()).toEqual([...FIGURE_IDS].sort());
    for (const id of FIGURE_IDS) expect(modules[`./figures/${id}.tsx`], id).toBeDefined();
  });
});

describe.each(FIGURE_IDS)("figure %s", (id) => {
  it("mounts, is framed with a tag and caption, and every control has a name", async () => {
    const Fig = await load(id);
    const { container } = render(<Fig />);
    const fig = container.querySelector(`figure[data-figure="${id}"]`);
    expect(fig).not.toBeNull();
    expect(within(fig as HTMLElement).getByRole("heading", { level: 3 })).toBeInTheDocument();
    expect(fig!.querySelector("figcaption")!.textContent!.length).toBeGreaterThan(40);
    expect(fig!.textContent).toMatch(/Computed live|Precomputed|Schematic/);
    for (const c of container.querySelectorAll("input, select, button")) {
      expect(c, c.outerHTML.slice(0, 80)).toHaveAccessibleName();
    }
    expect(container.querySelector("[data-testid='learn-error']")).toBeNull();
  });
});

describe("a1-dot", () => {
  it("recomputes the sum when a slider moves", async () => {
    const Fig = await load("a1-dot");
    render(<Fig />);
    const sum = () => Number(screen.getByTestId("dot-sum").textContent);
    expect(sum()).toBeCloseTo(3.7, 6);
    fireEvent.change(screen.getByRole("slider", { name: /^x1/ }), { target: { value: "2" } });
    expect(sum()).toBeCloseTo(3.7 + 0.8 * 1.0, 6);
    fireEvent.click(screen.getByRole("button", { name: "Opposite" }));
    expect(sum()).toBeLessThan(0);
  });
});

describe("a1-matmul", () => {
  it("shows one dot product for the row under focus", async () => {
    const Fig = await load("a1-matmul");
    render(<Fig />);
    expect(screen.getByTestId("matmul-readout")).toHaveTextContent("row 1 · x =");
    fireEvent.focus(screen.getByRole("button", { name: "Row 3 of the matrix" }));
    expect(screen.getByTestId("matmul-readout")).toHaveTextContent("row 3 · x =");
  });
});

describe("a1-space", () => {
  it("reports that a singular matrix flattens the plane", async () => {
    const Fig = await load("a1-space");
    render(<Fig />);
    expect(screen.getByTestId("space-readout")).not.toHaveTextContent("flattened");
    fireEvent.click(screen.getByRole("button", { name: "Flatten" }));
    expect(screen.getByTestId("space-readout")).toHaveTextContent("flattened");
  });
});

describe("a2-neuron", () => {
  it("moves the axis crossings with the bias", async () => {
    const Fig = await load("a2-neuron");
    render(<Fig />);
    fireEvent.change(screen.getByRole("slider", { name: /w₁/ }), { target: { value: "2" } });
    fireEvent.change(screen.getByRole("slider", { name: /w₂/ }), { target: { value: "-1" } });
    fireEvent.change(screen.getByRole("slider", { name: /bias/ }), { target: { value: "0.5" } });
    expect(screen.getByTestId("neuron-readout")).toHaveTextContent("crosses the x₁ axis at -0.25");
  });
});

describe("a2-acts", () => {
  it("shows a smaller sigmoid slope far from zero", async () => {
    const Fig = await load("a2-acts");
    render(<Fig />);
    fireEvent.change(screen.getByRole("slider", { name: /input x/ }), { target: { value: "0" } });
    expect(screen.getByTestId("acts-readout")).toHaveTextContent(/sigmoid\s*value 0\.50 · slope 0\.25/);
    fireEvent.change(screen.getByRole("slider", { name: /input x/ }), { target: { value: "4" } });
    expect(screen.getByTestId("acts-readout")).toHaveTextContent(/sigmoid\s*value 0\.98 · slope 0\.02/);
  });
});

describe("a2-layer", () => {
  it("draws one thumbnail per neuron", async () => {
    const Fig = await load("a2-layer");
    render(<Fig />);
    expect(screen.getByTestId("layer-thumbs").children).toHaveLength(4);
    fireEvent.change(screen.getByRole("slider", { name: /neurons/ }), { target: { value: "6" } });
    expect(screen.getByTestId("layer-thumbs").children).toHaveLength(6);
  });
});
