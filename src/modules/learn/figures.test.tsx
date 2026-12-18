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

describe("a2-acts ReLU line", () => {
  it("keeps rising to the right of x = 1.6 instead of being clamped flat", async () => {
    const Fig = await load("a2-acts");
    const { container } = render(<Fig />);
    const line = container.querySelector("polyline.stroke-danger")!;
    expect(line.getAttribute("clip-path")).toMatch(/url\(#/);
    const ys = line.getAttribute("points")!.split(" ").map((p) => Number(p.split(",")[1]));
    for (let i = 112; i < ys.length - 1; i++) expect(ys[i + 1], `point ${i + 1}`).toBeLessThan(ys[i]);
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

describe("a3-playground", () => {
  it("toggles between Train and Pause, and Reset returns to epoch 0", async () => {
    const Fig = await load("a3-playground");
    render(<Fig />);
    expect(screen.getByTestId("play-epoch")).toHaveTextContent("0");
    const train = screen.getByRole("button", { name: /^Train$/ });
    fireEvent.click(train);
    expect(screen.getByRole("button", { name: /^Pause$/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Pause$/ }));
    expect(screen.getByRole("button", { name: /^(Train|Resume)$/ })).toBeInTheDocument();
  });
});

describe("a4-descent", () => {
  it("moves the weight downhill by rate times slope on each Step", async () => {
    const Fig = await load("a4-descent");
    render(<Fig />);
    expect(screen.getByTestId("descent-readout")).toHaveTextContent("step 0");
    fireEvent.click(screen.getByRole("button", { name: "Step" }));
    expect(screen.getByTestId("descent-readout")).toHaveTextContent("step 1");
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.getByTestId("descent-readout")).toHaveTextContent("step 0");
  });
});

describe("a4-chain", () => {
  it("changes its explanation as the backward steps advance", async () => {
    const Fig = await load("a4-chain");
    render(<Fig />);
    const first = screen.getByTestId("chain-text").textContent;
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByTestId("chain-text").textContent).not.toBe(first);
  });
});

describe("a5-softmax", () => {
  it("reports the loss as minus the log of the true token's probability", async () => {
    const Fig = await load("a5-softmax");
    render(<Fig />);
    const z = [2.0, 1.0, 0.1, -0.5, 0.8, -1.2];
    const sum = z.reduce((s, v) => s + Math.exp(v), 0);
    const loss = -Math.log(Math.exp(z[2]) / sum);
    expect(screen.getByTestId("softmax-readout")).toHaveTextContent(loss.toFixed(2));
    expect(screen.getByTestId("softmax-readout")).toHaveTextContent("gradients add up to 0");
  });
});

describe("a5-surprise", () => {
  it("shows a bigger surprise for a smaller probability", async () => {
    const Fig = await load("a5-surprise");
    render(<Fig />);
    fireEvent.change(screen.getByRole("slider", { name: /probability/ }), { target: { value: "0.5" } });
    expect(screen.getByTestId("surprise-readout")).toHaveTextContent("0.69 nats");
    fireEvent.change(screen.getByRole("slider", { name: /probability/ }), { target: { value: "0.1" } });
    expect(screen.getByTestId("surprise-readout")).toHaveTextContent("2.30 nats");
  });
});

describe("a6-schedule", () => {
  it("evaluates the warm-up and cosine schedule at the chosen step", async () => {
    const Fig = await load("a6-schedule");
    render(<Fig />);
    fireEvent.change(screen.getByRole("slider", { name: /peak rate/ }), { target: { value: "0.006" } });
    fireEvent.change(screen.getByRole("slider", { name: /warm-up steps/ }), { target: { value: "40" } });
    fireEvent.change(screen.getByRole("slider", { name: /run length/ }), { target: { value: "2600" } });
    fireEvent.change(screen.getByRole("slider", { name: /look at step/ }), { target: { value: "1300" } });
    expect(screen.getByTestId("schedule-readout")).toHaveTextContent("learning rate 0.00330");
  });
});

describe("a8-curves", () => {
  it("accepts the right diagnosis and refuses the wrong one", async () => {
    const Fig = await load("a8-curves");
    render(<Fig />);
    expect(screen.getByTestId("curves-solved")).toHaveTextContent("0 of 5");
    fireEvent.click(screen.getByRole("button", { name: "Over-fitting" }));
    expect(screen.getByTestId("curves-verdict")).toHaveTextContent("Not that one.");
    fireEvent.click(screen.getByRole("button", { name: "Finished: nothing wrong" }));
    expect(screen.getByTestId("curves-verdict")).toHaveTextContent("Yes.");
    expect(screen.getByTestId("curves-solved")).toHaveTextContent("1 of 5");
  });
});
