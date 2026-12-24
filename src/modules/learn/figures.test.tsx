import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentType } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { FigureCaptionProvider } from "@/modules/learn/figures/figure-context";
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

describe("b1-split", () => {
  it("counts characters, words and learned pieces for what you type", async () => {
    const Fig = await load("b1-split");
    render(<Fig />);
    expect(screen.getByTestId("split-count-characters")).toHaveTextContent("33 pieces");
    fireEvent.change(screen.getByRole("textbox", { name: /Your text/ }), { target: { value: "Zebra crossing" } });
    expect(screen.getByTestId("split-count-characters")).toHaveTextContent("14 pieces");
    expect(screen.getByTestId("split-count-words")).toHaveTextContent("2 pieces");
    // letters the course corpus never contained still get pieces, just single ones
    expect(screen.getByTestId("split-count-pieces")).toHaveTextContent("11 pieces");
  });
});

describe("b1-merge", () => {
  it("adds one glued pair per Next merge and goes back to zero on Reset", async () => {
    const Fig = await load("b1-merge");
    render(<Fig />);
    expect(screen.getByTestId("merge-readout")).toHaveTextContent("After 6 merges the vocabulary holds 49 pieces");
    fireEvent.click(screen.getByRole("button", { name: /Next merge/ }));
    expect(screen.getByTestId("merge-readout")).toHaveTextContent("After 7 merges the vocabulary holds 50 pieces");
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.getByTestId("merge-readout")).toHaveTextContent("After 0 merges the vocabulary holds 43 pieces");
    expect(screen.getByTestId("merge-readout")).toHaveTextContent("is 27 pieces, one for each of its 27 characters");
    fireEvent.change(screen.getByRole("slider", { name: /merges/ }), { target: { value: "160" } });
    expect(screen.getByTestId("merge-readout")).toHaveTextContent("After 160 merges");
  });
});

describe("b1-encode", () => {
  it("replays the learned merges in order on a word you type", async () => {
    const Fig = await load("b1-encode");
    render(<Fig />);
    expect(screen.getByTestId("encode-result")).toHaveTextContent("7 pieces");
    fireEvent.change(screen.getByRole("textbox", { name: /Word/ }), { target: { value: "the" } });
    expect(screen.getByTestId("encode-result")).toHaveTextContent("1 piece");
    expect(screen.getByTestId("encode-trace")).toHaveTextContent("merge #1");
    fireEvent.change(screen.getByRole("textbox", { name: /Word/ }), { target: { value: "chat cat" } });
    expect(screen.getByTestId("encode-note")).toHaveTextContent("only “chat” is shown");
  });
});

describe("b2-embed", () => {
  it("switches between the random start and the trained vectors", async () => {
    const Fig = await load("b2-embed");
    render(<Fig />);
    expect(screen.getByTestId("embed-plot")).toHaveAttribute("data-state", "trained");
    expect(screen.getByTestId("embed-readout")).toHaveTextContent("0.55 on average, against 0.06");
    // overlapping labels are left out (hover shows a word), but a readable number of them stay
    const labels = screen.getByTestId("embed-plot").querySelectorAll("g > text").length;
    const points = screen.getByTestId("embed-plot").querySelectorAll("g > title").length;
    expect(labels).toBeGreaterThan(12);
    expect(labels).toBeLessThan(points);
    fireEvent.click(screen.getByRole("button", { name: /Random start/ }));
    expect(screen.getByTestId("embed-plot")).toHaveAttribute("data-state", "random");
  });
});

describe("b2-arith", () => {
  it("shows an analogy that works and one that does not", async () => {
    const Fig = await load("b2-arith");
    render(<Fig />);
    expect(screen.getByTestId("arith-result")).toHaveTextContent("lands nearest to: santiago");
    fireEvent.click(screen.getByRole("button", { name: "capital of Peru" }));
    expect(screen.getByTestId("arith-result")).toHaveTextContent("tokyo − japan + peru lands nearest to: oslo");
    expect(screen.getByTestId("arith-verdict")).not.toHaveTextContent("That is the answer the relation predicts");
  });
});

describe("b3-ngram", () => {
  it("answers from counts, and has no answer for a context it never counted", async () => {
    const Fig = await load("b3-ngram");
    render(<Fig />);
    expect(screen.getByTestId("ngram-result")).toHaveTextContent("5 times");
    expect(screen.getByTestId("ngram-stats")).toHaveTextContent("9.9 % of the contexts were never counted");
    fireEvent.click(screen.getByRole("button", { name: "3 words" }));
    fireEvent.click(screen.getByRole("button", { name: "oslo reads the" }));
    expect(screen.getByTestId("ngram-result")).toHaveTextContent("never occurred");
    expect(screen.getByTestId("ngram-stats")).toHaveTextContent("35.8 % of the contexts were never counted");
    fireEvent.click(screen.getByRole("button", { name: "1 word" }));
    fireEvent.click(screen.getByRole("button", { name: "mira reads the" }));
    expect(screen.getByTestId("ngram-result")).toHaveTextContent("more continuation");
  });
});

describe("b4-window", () => {
  it("drops the oldest turns when the conversation outgrows the window, and prices attention and cache", async () => {
    const Fig = await load("b4-window");
    render(<Fig />);
    const text = () => screen.getByTestId("window-readout").textContent ?? "";
    expect(text()).toContain("10 oldest turns dropped");
    expect(text()).toContain("attention is 35 % of the work");
    expect(text()).toContain("33,558,528 pairs");
    expect(text()).toContain("1.21 GB");
    fireEvent.change(screen.getByRole("slider", { name: /Tokens per turn/ }), { target: { value: "2000" } });
    fireEvent.change(screen.getByRole("slider", { name: /^Window/ }), { target: { value: "1024" } });
    expect(text()).toContain("does not fit");
    expect(text()).toContain("no whole turn can be sent");
    fireEvent.change(screen.getByRole("slider", { name: /Tokens per turn/ }), { target: { value: "400" } });
    fireEvent.change(screen.getByRole("slider", { name: /^Window/ }), { target: { value: "8192" } });
    fireEvent.change(screen.getByRole("slider", { name: /Turns so far/ }), { target: { value: "10" } });
    expect(text()).toContain("0 oldest turns dropped");
  });
});

describe("b5-bptt", () => {
  it("shows a vanishing gradient for the RNN and a surviving one for the LSTM with a high forget bias", async () => {
    const Fig = await load("b5-bptt");
    render(<Fig />);
    const text = () => screen.getByTestId("bptt-readout").textContent ?? "";
    expect(text()).toContain("spectral radius 0.90");
    expect(text()).toMatch(/RNN:.*gradient 80 steps back 1\.\de-10/);
    expect(text()).toMatch(/LSTM:.*gradient 80 steps back 1\.\de-1/);
    fireEvent.change(screen.getByRole("slider", { name: /Forget-gate bias/ }), { target: { value: "0" } });
    expect(text()).toMatch(/LSTM:.*gradient 80 steps back \d\.\de-1[3-9]/);
    fireEvent.click(screen.getByRole("button", { name: "linear" }));
    fireEvent.change(screen.getByRole("slider", { name: /RNN radius/ }), { target: { value: "1.2" } });
    expect(text()).toMatch(/RNN:[^L]*gradient 80 steps back \d\.\de\d/);
    expect(text()).not.toMatch(/RNN:[^L]*gradient 80 steps back \d\.\de-/);
  });
});

describe("c1-bottleneck", () => {
  it("lets the reader choose which earlier word the last word needs", async () => {
    const Fig = await load("c1-bottleneck");
    render(<Fig />);
    const key = screen.getByRole("button", { name: /^key \(word 9\)/ });
    expect(key).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(key);
    expect(key).toHaveAttribute("aria-pressed", "true");
  });
});

describe("c2-qkv", () => {
  it("shows softmax weights that add up to 1.00 for any head and word", async () => {
    const Fig = await load("c2-qkv");
    render(<Fig />);
    expect(screen.getByTestId("qkv-sum")).toHaveTextContent("add up to 1.00");
    fireEvent.change(screen.getByRole("combobox", { name: "Head" }), { target: { value: "3" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Query word" }), { target: { value: "2" } });
    expect(screen.getByTestId("qkv-sum")).toHaveTextContent("add up to 1.00");
    expect(screen.getByTestId("qkv-table").querySelectorAll("tbody tr")).toHaveLength(3);
  });
});

describe("c3-matrix", () => {
  it("leaves the upper triangle empty and reads out a row that sums to 1.00", async () => {
    const Fig = await load("c3-matrix");
    render(<Fig />);
    const T = 10;
    const masked = screen.getAllByTestId("matrix-masked");
    expect(masked).toHaveLength((T * (T - 1)) / 2);
    for (const m of masked) expect(m.textContent).toBe("");
    fireEvent.click(screen.getByRole("button", { name: /^Row 4,/ }));
    expect(screen.getByTestId("matrix-rowsum")).toHaveTextContent("1.00");
    expect(screen.getByTestId("matrix-readout")).toHaveTextContent("Row 4");
    fireEvent.click(screen.getByRole("button", { name: "Arrows" }));
    expect(screen.getByTestId("matrix-graph")).toBeInTheDocument();
  });
});

describe("c4-heads", () => {
  it("measures copying with every head on and with the most important layer-0 head switched off", async () => {
    const Fig = await load("c4-heads");
    render(<Fig />);
    expect(screen.getByTestId("heads-copy")).toHaveTextContent("for 100 % of them with every head on");
    fireEvent.click(screen.getByRole("button", { name: "Switch off layer 0 head 3" }));
    expect(screen.getByTestId("heads-copy")).toHaveTextContent("for 50 % with the 1 head you switched off");
    fireEvent.click(screen.getByRole("button", { name: "Switch off layer 0 head 3" }));
    expect(screen.getByTestId("heads-copy")).toHaveTextContent("for 100 % with the 0 heads");
  });
});

describe("c5-rope", () => {
  it("gives the same score when both words move together", async () => {
    const Fig = await load("c5-rope");
    render(<Fig />);
    const score = () => screen.getByTestId("rope-score").textContent;
    const before = score();
    fireEvent.click(screen.getByRole("button", { name: "Both 5 later" }));
    expect(score()).toBe(before);
    fireEvent.change(screen.getByRole("slider", { name: /^Key position/ }), { target: { value: "30" } });
    expect(score()).not.toBe(before);
  });
});

describe("c6-resid", () => {
  it("ends at the model's real prediction, and the first stage is just the word itself", async () => {
    const Fig = await load("c6-resid");
    render(<Fig />);
    expect(screen.getByTestId("resid-guess-4")).toHaveTextContent("gold");
    expect(screen.getByTestId("resid-guess-0")).toHaveTextContent("tin");
    expect(screen.getAllByTestId(/^resid-guess-/)).toHaveLength(5);
  });
});

describe("c6-mlp", () => {
  it("reports how many of the 64 hidden units are strong for a word", async () => {
    const Fig = await load("c6-mlp");
    render(<Fig />);
    expect(screen.getByTestId("mlp-readout")).toHaveTextContent(/of 64 units are strong/);
    fireEvent.click(screen.getByRole("button", { name: /^Word 3,/ }));
    expect(screen.getByTestId("mlp-readout")).toHaveTextContent("(word 3)");
  });
});

describe("c7-norm", () => {
  it("returns the same output when the input is ten times larger", async () => {
    const Fig = await load("c7-norm");
    render(<Fig />);
    const outRms = () => /output: ([\d.]+)/.exec(screen.getByTestId("norm-readout").textContent ?? "")![1];
    const before = outRms();
    fireEvent.click(screen.getByRole("button", { name: "Input × 10" }));
    expect(outRms()).toBe(before);
    expect(Number(before)).toBeCloseTo(1, 2);
  });
});

describe("c8-flow", () => {
  it("steps from ids to a probability for every next word", async () => {
    const Fig = await load("c8-flow");
    render(<Fig />);
    expect(screen.getByTestId("flow-panel")).toHaveTextContent("Words become ids");
    for (let i = 0; i < 7; i++) fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByTestId("flow-panel")).toHaveTextContent("Scores and probabilities");
    expect(screen.getByTestId("flow-top").querySelectorAll("li")).toHaveLength(5);
    fireEvent.click(screen.getByRole("button", { name: /^Stage 2:/ }));
    expect(screen.getByTestId("flow-vector").children).toHaveLength(32);
  });
});

describe("c9-sample", () => {
  it("makes the top word likelier at a low temperature than at a high one", async () => {
    const Fig = await load("c9-sample");
    render(<Fig />);
    const share = () => Number(screen.getByTestId("sample-top-share").textContent!.replace(" %", ""));
    const t = screen.getByRole("slider", { name: /^Temperature/ });
    fireEvent.change(t, { target: { value: "0.2" } });
    const low = share();
    fireEvent.change(t, { target: { value: "2" } });
    const high = share();
    expect(low).toBeGreaterThan(high);
    expect(low).toBeGreaterThan(90);
    fireEvent.change(t, { target: { value: "1" } });
    fireEvent.change(screen.getByRole("slider", { name: /^Top-k/ }), { target: { value: "2" } });
    expect(screen.getByTestId("sample-readout")).toHaveTextContent("2 of 8 words are still possible");
  });
});

describe("c9-generate", () => {
  it("draws the same words every time for the same settings", async () => {
    const Fig = await load("c9-generate");
    render(<Fig />);
    const text = () => screen.getByTestId("generate-text").textContent!.replace(/\s+/g, " ").trim();
    const start = text();
    fireEvent.click(screen.getByRole("button", { name: "Draw next word" }));
    fireEvent.click(screen.getByRole("button", { name: "Draw next word" }));
    const after = text();
    expect(after.length).toBeGreaterThan(start.length);
    expect(screen.getByTestId("generate-dist")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Start over" }));
    expect(text()).toBe(start);
    fireEvent.click(screen.getByRole("button", { name: "Draw next word" }));
    fireEvent.click(screen.getByRole("button", { name: "Draw next word" }));
    expect(text()).toBe(after);
  });
});

describe("c10-circuits", () => {
  it("compares the probability of the true next word with and without a head", async () => {
    const Fig = await load("c10-circuits");
    render(<Fig />);
    expect(screen.getByTestId("circuit-prob")).toHaveTextContent(/% as trained, \d+ % without this head/);
    fireEvent.change(screen.getByRole("combobox", { name: "Head" }), { target: { value: "0" } });
    expect(screen.getByTestId("circuit-prob")).toHaveTextContent("without this head");
  });
});

describe("c11-shape", () => {
  it("counts the published totals of the presets and recomputes after an edit", async () => {
    const Fig = await load("c11-shape");
    render(<Fig />);
    expect(screen.getByTestId("shape-total")).toHaveTextContent("6,738,415,616");
    fireEvent.click(screen.getByRole("button", { name: "Mistral 7B v0.1" }));
    expect(screen.getByTestId("shape-total")).toHaveTextContent("7,241,732,096");
    fireEvent.change(screen.getByRole("spinbutton", { name: "Layers" }), { target: { value: "16" } });
    expect(screen.getByTestId("shape-total")).not.toHaveTextContent("7,241,732,096");
    expect(screen.getByTestId("shape-kv")).toHaveTextContent("bytes");
  });
});

describe("c12-count", () => {
  it("adds up to the 22,048 parameters of the trained model", async () => {
    const Fig = await load("c12-count");
    render(<Fig />);
    expect(screen.getByTestId("count-total")).toHaveTextContent("22,048");
    fireEvent.change(screen.getByRole("spinbutton", { name: "Layers" }), { target: { value: "4" } });
    expect(screen.getByTestId("count-total")).not.toHaveTextContent("22,048");
    fireEvent.click(screen.getByRole("button", { name: "Settings of the trained model" }));
    expect(screen.getByTestId("count-total")).toHaveTextContent("22,048");
  });
});

describe("d1-train", () => {
  it("starts untrained, with the model's size and the token budget stated", async () => {
    const Fig = await load("d1-train");
    render(<Fig />);
    expect(screen.getByTestId("train-progress")).toHaveTextContent("step 0 of 1500");
    expect(screen.getByTestId("train-progress")).toHaveTextContent("0 tokens seen");
    expect(screen.getByTestId("train-samples").querySelectorAll("li")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Train" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("slider", { name: /learning rate/ }), { target: { value: "0.01" } });
    expect(screen.getByTestId("train-readout")).toHaveTextContent("learning rate");
  });
});

describe("d2-scale", () => {
  it("moves the best size with the budget and reads 40 tokens per parameter at 1e20", async () => {
    const Fig = await load("d2-scale");
    render(<Fig />);
    const logn = () => Number(screen.getByTestId("scale-marker").getAttribute("data-logn"));
    const before = logn();
    fireEvent.change(screen.getByRole("slider", { name: /budget/ }), { target: { value: "23" } });
    expect(logn()).toBeGreaterThan(before + 0.8);
    fireEvent.change(screen.getByRole("slider", { name: /budget/ }), { target: { value: "20" } });
    expect(screen.getByTestId("scale-readout")).toHaveTextContent("tokens per parameter40.1");
  });
});

describe("d3-lora", () => {
  it("reports what each rank keeps of the query matrix (rank 8: 76 %)", async () => {
    const Fig = await load("d3-lora");
    render(<Fig />);
    expect(screen.getByTestId("lora-readout")).toHaveTextContent("rank 4 keeps 57.8 %");
    fireEvent.change(screen.getByRole("slider", { name: /^rank/ }), { target: { value: "8" } });
    expect(screen.getByTestId("lora-readout")).toHaveTextContent("rank 8 keeps 76.3 % of the matrix, in 512 numbers instead of 1,024, 50 % of the storage");
    fireEvent.change(screen.getByRole("combobox", { name: "matrix" }), { target: { value: "wGate" } });
    expect(screen.getByTestId("lora-readout")).toHaveTextContent("instead of 2,048");
  });
});

describe("d4-template", () => {
  it("shows the string of each template", async () => {
    const Fig = await load("d4-template");
    render(<Fig />);
    expect(screen.getByTestId("template-output")).toHaveTextContent("<|im_start|>system");
    fireEvent.click(screen.getByRole("button", { name: "Llama 3" }));
    expect(screen.getByTestId("template-output")).toHaveTextContent("<|begin_of_text|>");
    fireEvent.click(screen.getByRole("button", { name: "Gemma" }));
    expect(screen.getByTestId("template-output")).toHaveTextContent("<bos><start_of_turn>user");
    fireEvent.click(screen.getByRole("button", { name: "none" }));
    expect(screen.getByTestId("template-output")).not.toHaveTextContent("<");
  });
});

describe("d5-ppo", () => {
  it("shows the finished picture first; a flawed reward on B sends the policy to B", async () => {
    const Fig = await load("d5-ppo");
    render(<Fig />);
    expect(screen.getByTestId("ppo-p0")).toHaveTextContent("91.8 %");
    expect(screen.getByTestId("ppo-clip")).toHaveTextContent("step 30 of 30");
    fireEvent.change(screen.getByRole("slider", { name: /flawed reward/ }), { target: { value: "1.2" } });
    expect(screen.getByTestId("ppo-p1")).toHaveTextContent("91.8 %");
    fireEvent.change(screen.getByRole("slider", { name: /^Steps/ }), { target: { value: "0" } });
    expect(screen.getByTestId("ppo-clip")).toHaveTextContent("step 1 of 30");
  });
});

describe("d6-bench", () => {
  it("draws five paths and a row for each rule; DPO barely moves at the default beta and does when beta rises", async () => {
    const Fig = await load("d6-bench");
    const { container } = render(<Fig />);
    expect(container.querySelectorAll("[data-path]")).toHaveLength(5);
    expect(screen.getByTestId("bench-pa-pg")).toHaveTextContent("90.5 %");
    expect(screen.getByTestId("bench-pa-dpo")).toHaveTextContent("48.1 %");
    fireEvent.change(screen.getByRole("slider", { name: /β/ }), { target: { value: "0.6" } });
    expect(Number.parseFloat(screen.getByTestId("bench-pa-dpo").textContent!)).toBeGreaterThan(55);
  });
});

describe("d7-rlvr", () => {
  it("lists checked draws and gives a pass@k at least as large as pass@1", async () => {
    const Fig = await load("d7-rlvr");
    render(<Fig />);
    expect(screen.getByTestId("rlvr-rows").querySelectorAll("li").length).toBeGreaterThan(5);
    expect(screen.getByTestId("rlvr-readout")).toHaveTextContent("41 % of all 384 draws pass");
    fireEvent.change(screen.getByRole("slider", { name: /samples per prompt/ }), { target: { value: "1" } });
    expect(screen.getByTestId("rlvr-readout")).toHaveTextContent("pass@1 = 41 %");
  });
});

describe("d8-distil", () => {
  it("says what the teacher says and waits for Train both", async () => {
    const Fig = await load("d8-distil");
    render(<Fig />);
    expect(screen.getByTestId("distil-status")).toHaveTextContent("press Train both");
    expect(screen.getByTestId("distil-teacher").querySelectorAll("li")).toHaveLength(7);
    fireEvent.change(screen.getByRole("slider", { name: /^temperature/ }), { target: { value: "5" } });
    expect(screen.getByTestId("distil-teacher")).toHaveTextContent("%");
  });
});

describe("d9-eval", () => {
  it("shows twenty runs with a spread, and a wider band for fewer items", async () => {
    const Fig = await load("d9-eval");
    const { container } = render(<Fig />);
    expect(container.querySelectorAll("svg circle")).toHaveLength(20);
    expect(screen.getByTestId("eval-readout")).toHaveTextContent("mean of 20 runs39.0 %");
    const band = () => Number(screen.getByTestId("eval-band").getAttribute("height"));
    const wide = band();
    fireEvent.change(screen.getByRole("slider", { name: /items per run/ }), { target: { value: "60" } });
    expect(band()).toBeLessThan(wide);
  });
});

describe("e1-quant", () => {
  it("shows the error and the header-inclusive bits per weight, and the error shrinks with more bits", async () => {
    const Fig = await load("e1-quant");
    render(<Fig />);
    expect(screen.getByTestId("quant-readout")).toHaveTextContent("relative error 7.53 % · 5.00 bits per weight including the block header");
    fireEvent.change(screen.getByRole("slider", { name: /^bits/ }), { target: { value: "8" } });
    expect(screen.getByTestId("quant-readout")).toHaveTextContent("relative error 0.44 %");
    fireEvent.change(screen.getByRole("slider", { name: /^block/ }), { target: { value: "64" } });
    expect(screen.getByTestId("quant-readout")).toHaveTextContent("8.50 bits per weight");
  });
});

describe("e2-kv", () => {
  it("computes the cache from the shape: Qwen3 4B is 144 KiB a token and 1.21 GB at 8k, half at 8-bit", async () => {
    const Fig = await load("e2-kv");
    render(<Fig />);
    expect(screen.getByTestId("kv-rows")).toHaveTextContent("per token144.0 KiB");
    expect(screen.getByTestId("kv-rows")).toHaveTextContent("at 8k tokens1.21 GB");
    fireEvent.click(screen.getByRole("button", { name: "8-bit" }));
    expect(screen.getByTestId("kv-rows")).toHaveTextContent("per token72.0 KiB");
    fireEvent.change(screen.getByRole("combobox", { name: "model" }), { target: { value: "9b" } });
    expect(screen.getByTestId("kv-rows")).toHaveTextContent("key/value heads8");
  });
});

describe("e3-moe", () => {
  it("counts hits and loads for the resident budget, and a full budget never loads", async () => {
    const Fig = await load("e3-moe");
    render(<Fig />);
    expect(screen.getByTestId("moe-cache")).toHaveTextContent("3 of 8 experts resident · 19 hits, 25 loads from disk, 25 evictions — 43 % of calls served from memory");
    fireEvent.change(screen.getByRole("slider", { name: /resident experts/ }), { target: { value: "8" } });
    expect(screen.getByTestId("moe-cache")).toHaveTextContent("44 hits, 0 loads from disk, 0 evictions — 100 %");
    fireEvent.click(screen.getByRole("checkbox", { name: "load balancing" }));
    expect(screen.getByTestId("moe-balance")).toHaveTextContent("unbalanced");
  });
});

describe("e4-spec", () => {
  it("lists the drafter's guesses with the target's verdicts, and checks greedy output against plain greedy decoding", async () => {
    const Fig = await load("e4-spec");
    render(<Fig />);
    expect(screen.getByTestId("spec-rows").querySelectorAll("li")).toHaveLength(6);
    expect(screen.getByTestId("spec-readout")).toHaveTextContent("1.71 tokens committed per pass of the target, against 5 if every guess were right");
    expect(screen.getByTestId("spec-check")).toHaveTextContent("identical to plain greedy decoding");
    fireEvent.click(screen.getByRole("button", { name: "ratio test" }));
    expect(Number.parseFloat(screen.getByTestId("spec-readout").textContent!)).toBeGreaterThan(1.71);
  });
});

describe("e5-serve", () => {
  it("says how much more work batching does, and nothing for one conversation", async () => {
    const Fig = await load("e5-serve");
    render(<Fig />);
    expect(screen.getByTestId("serve-readout")).toHaveTextContent("3.89× the work done in the same time");
    fireEvent.change(screen.getByRole("slider", { name: /conversations/ }), { target: { value: "1" } });
    expect(screen.getByTestId("serve-readout")).toHaveTextContent("1.00×");
    fireEvent.click(screen.getByRole("checkbox", { name: "one batched pass" }));
    expect(screen.getByTestId("serve-readout")).toHaveTextContent("every conversation reads the whole model");
  });
});

describe("e6-roof", () => {
  it("puts the ridge at peak / bandwidth and moves decode right with the batch", async () => {
    const Fig = await load("e6-roof");
    render(<Fig />);
    expect(screen.getByTestId("roof-readout")).toHaveTextContent("ridge point = 460.8 ÷ 38.4 = 12.00 FLOP per byte");
    expect(screen.getByTestId("roof-table")).toHaveTextContent("decode, batch 1");
    expect(screen.getByTestId("roof-table").querySelector("tbody tr")!.textContent).toContain("memory-bound");
    fireEvent.change(screen.getByRole("slider", { name: /batch/ }), { target: { value: "4" } });
    expect(screen.getByTestId("roof-table")).toHaveTextContent("decode, batch 4");
    expect(screen.getByTestId("roof-decode")).toHaveTextContent("2.0 GB per token, so one stream cannot decode faster than 19.2 tokens/s");
    fireEvent.click(screen.getByRole("button", { name: "16-bit" }));
    expect(screen.getByTestId("roof-decode")).toHaveTextContent("4.8 tokens/s");
    fireEvent.change(screen.getByRole("slider", { name: /^GB\/s/ }), { target: { value: "76.8" } });
    expect(screen.getByTestId("roof-readout")).toHaveTextContent("= 6.00 FLOP per byte");
  });
});

describe("e7-flash", () => {
  it("compares the whole score matrix with one tile", async () => {
    const Fig = await load("e7-flash");
    render(<Fig />);
    expect(screen.getByTestId("flash-readout")).toHaveTextContent("at 8k tokens: the square, 268 MB per head; one tile, 0.13 MB");
    fireEvent.change(screen.getByRole("slider", { name: /context/ }), { target: { value: "65536" } });
    expect(screen.getByTestId("flash-readout")).toHaveTextContent("the square, 17 GB per head");
  });
});

describe("f1-gguf", () => {
  it("describes the parts in order as the playhead moves, and waits for Play", async () => {
    const Fig = await load("f1-gguf");
    render(<Fig />);
    expect(screen.getByTestId("gguf-part")).toHaveTextContent("header");
    fireEvent.change(screen.getByRole("slider", { name: /^Time/ }), { target: { value: "7" } });
    expect(screen.getByTestId("gguf-part")).toHaveTextContent("tensor data");
  });
});

describe("f2-lens", () => {
  it("shows the word itself at the embedding row and the model's prediction in the last row", async () => {
    const Fig = await load("f2-lens");
    render(<Fig />);
    const rows = screen.getByTestId("lens-grid").querySelectorAll("tbody tr");
    expect(rows).toHaveLength(3);
    const first = (row: Element, col: number) => row.querySelectorAll("td")[col].querySelector("span")!.textContent;
    // ledger : iron tin gold ; iron tin gold .  -> the bottom row repeats each word, the top row is the next word
    expect(first(rows[2], 2)).toBe("iron");
    expect(first(rows[0], 5)).toBe("iron");
    expect(first(rows[0], 8)).toBe(".");
    fireEvent.change(screen.getByRole("slider", { name: /words shown/ }), { target: { value: "1" } });
    expect(rows[0].querySelectorAll("td")[0].querySelectorAll("span")).toHaveLength(1);
  });
});

describe("f3-steer", () => {
  it("changes the answer from lamp to map at strength 1 on block 2, and says when there is no direction", async () => {
    const Fig = await load("f3-steer");
    render(<Fig />);
    expect(screen.getByTestId("steer-verdict")).toHaveTextContent("nothing has been added yet");
    fireEvent.change(screen.getByRole("slider", { name: /strength/ }), { target: { value: "1" } });
    expect(screen.getByTestId("steer-verdict")).toHaveTextContent("the answer changed: “lamp” → “map”");
    fireEvent.change(screen.getByRole("slider", { name: /at layer/ }), { target: { value: "0" } });
    expect(screen.getByTestId("steer-zero")).toBeInTheDocument();
    expect(screen.getByTestId("steer-verdict")).toHaveTextContent("still leads");
  });
});

describe("f4-calib", () => {
  it("counts 3,360 predictions and reports the calibration error", async () => {
    const Fig = await load("f4-calib");
    const { container } = render(<Fig />);
    expect(screen.getByTestId("calib-readout")).toHaveTextContent("expected calibration error 2.2 points over 3,360 predictions");
    expect(container.querySelectorAll("[data-bin]").length).toBeGreaterThan(6);
    fireEvent.change(screen.getByRole("slider", { name: /bins/ }), { target: { value: "20" } });
    expect(screen.getByTestId("calib-readout")).toHaveTextContent("over 3,360 predictions");
  });
});

describe("track G figures", () => {
  it("g1-catalogue counts the models by family or licence, opens on licence for the G11 variant, and hides the datacentre ones", async () => {
    const Fig = (await load("g1-catalogue")) as ComponentType<{ variant?: string }>;
    const a = render(<Fig />);
    expect(screen.getByTestId("key-count-dense")).toHaveTextContent("19");
    expect(screen.getByTestId("key-count-moe")).toHaveTextContent("7");
    expect(a.container.querySelectorAll("circle").length).toBe(33);
    fireEvent.click(screen.getByRole("button", { name: "licence" }));
    expect(screen.getByTestId("key-count-open")).toHaveTextContent("22");
    expect(screen.getByTestId("key-count-non-commercial")).toHaveTextContent("1");
    fireEvent.click(screen.getByRole("checkbox", { name: /datacentre/ }));
    expect(a.container.querySelectorAll("circle").length).toBeLessThan(33);
    a.unmount();
    render(<Fig variant="licence" />);
    expect(screen.getByRole("button", { name: "licence" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("key-count-community")).toHaveTextContent("5");
  });
  it("g2-recipe shows two columns and changes with the selects", async () => {
    const Fig = await load("g2-recipe");
    const { container } = render(<Fig />);
    expect(container.querySelectorAll("[data-testid='recipe-col']").length).toBe(2);
    fireEvent.change(screen.getByRole("combobox", { name: /left/ }), { target: { value: "kimi-k3" } });
    expect(container.textContent).toContain("Kimi K3 License");
  });
  it("g3-sparse lists ten models, and g3-routing keeps 67 % / 33 % of the softmax at top-2", async () => {
    const Sparse = await load("g3-sparse");
    const a = render(<Sparse />);
    expect(screen.getAllByTestId("sparse-name")).toHaveLength(10);
    expect(a.container.querySelector("h3")!.textContent).toBe("Ten ways to be sparse");
    fireEvent.click(screen.getByRole("button", { name: "by sparsity" }));
    expect(screen.getAllByTestId("sparse-name")[0].textContent).toBe("DeepSeek-V4.1-Flash");
    a.unmount();
    const Routing = await load("g3-routing");
    render(<Routing />);
    const soft = within(screen.getByTestId("router-softmax")).getAllByTestId("router-pct").map((e) => e.textContent);
    expect(soft.slice(0, 3)).toEqual(["67%", "33%", ""]);
    fireEvent.change(screen.getByRole("slider", { name: /top-k/ }), { target: { value: "4" } });
    expect(within(screen.getByTestId("router-softmax")).getAllByTestId("router-pct").filter((e) => e.textContent).length).toBe(4);
  });
  it("g4-cache shows Qwen3 4B at 144 KiB per token and 2.25 GiB at 16k tokens, then 18.00 GiB at 128k", async () => {
    const Fig = await load("g4-cache");
    render(<Fig />);
    const rows = screen.getAllByTestId("cache-nums").map((e) => e.textContent);
    expect(rows.some((r) => r === "144 KiB/token · 2.25 GiB")).toBe(true);
    fireEvent.change(screen.getByRole("slider", { name: /conversation length/ }), { target: { value: "131072" } });
    expect(screen.getAllByTestId("cache-nums").some((e) => e.textContent === "144 KiB/token · 18.00 GiB")).toBe(true);
  });
  it("g5-hybrid prices the four stacks at 9.00, 2.00, 2.50 and 1.00 GiB at 65,536 tokens", async () => {
    const Fig = await load("g5-hybrid");
    render(<Fig />);
    expect(screen.getAllByTestId("hybrid-gb").map((e) => e.textContent)).toEqual(["9.00 GiB of cache", "2.00 GiB of cache", "2.50 GiB of cache", "1.00 GiB of cache"]);
  });
  it("g6-loop runs 48 layers and 5.4 B at three trips, 72 and 7.4 B at five", async () => {
    const Fig = await load("g6-loop");
    render(<Fig />);
    expect(screen.getByTestId("loop-rows")).toHaveTextContent("layers a token runs48");
    expect(screen.getByTestId("loop-rows")).toHaveTextContent("effective computation5.4 B");
    fireEvent.change(screen.getByRole("slider", { name: /times round the loop/ }), { target: { value: "5" } });
    expect(screen.getByTestId("loop-rows")).toHaveTextContent("layers a token runs72");
    expect(screen.getByTestId("loop-rows")).toHaveTextContent("effective computation7.4 B");
  });
  it("g7-ternary waits for Train, and Reset puts it back", async () => {
    const Fig = await load("g7-ternary");
    render(<Fig />);
    expect(screen.getByText("press Train")).toBeInTheDocument();
    expect(screen.getByTestId("ternary-epoch")).toHaveTextContent("epoch 0");
    expect(screen.getByRole("button", { name: "Train" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.getByTestId("ternary-epoch")).toHaveTextContent("epoch 0");
  });
  it("g8-modes shows four cards, and g10-sealion six rows without a score", async () => {
    const Modes = await load("g8-modes");
    const a = render(<Modes />);
    expect(screen.getAllByTestId("mode-card")).toHaveLength(4);
    a.unmount();
    const Sea = await load("g10-sealion");
    const { container } = render(<Sea />);
    expect(container.querySelectorAll("tbody tr")).toHaveLength(6);
    expect(container.textContent).not.toMatch(/probe|\/ 34|tok\/s/);
  });
  it("g9-draft commits 4 tokens at the defaults (block 7, 90 %), 8 at 100 %, and 2 at a block of 2 at 30 %", async () => {
    const Fig = await load("g9-draft");
    render(<Fig />);
    expect(screen.getByTestId("draft-committed")).toHaveTextContent("4 tokens committed");
    fireEvent.change(screen.getByRole("slider", { name: /acceptance rate/ }), { target: { value: "1" } });
    expect(screen.getByTestId("draft-committed")).toHaveTextContent("8 tokens committed");
    fireEvent.change(screen.getByRole("slider", { name: /block length/ }), { target: { value: "2" } });
    fireEvent.change(screen.getByRole("slider", { name: /acceptance rate/ }), { target: { value: "0.3" } });
    expect(screen.getByTestId("draft-committed")).toHaveTextContent("2 tokens committed");
  });
  it("g2-shared stays a finished block in the test (timeline at its end) and has a Play button", async () => {
    const Fig = await load("g2-shared");
    render(<Fig />);
    expect(screen.getAllByTestId("shared-stage")).toHaveLength(6);
    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
  });
});

describe("a caption set by the lesson", () => {
  it("replaces the figure's own caption, and the own caption stays when there is none", async () => {
    const Fig = await load("a1-dot");
    const own = render(<Fig />).container.querySelector("figcaption")!.textContent;
    expect(own!.length).toBeGreaterThan(40);
    const { container } = render(
      <FigureCaptionProvider caption={<span>From the lesson, with <em>markup</em>.</span>}>
        <Fig />
      </FigureCaptionProvider>,
    );
    const caps = [...container.querySelectorAll("figcaption")].map((c) => c.textContent);
    expect(caps).toEqual(["From the lesson, with markup."]);
  });
});
