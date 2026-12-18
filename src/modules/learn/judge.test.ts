import { describe, expect, it } from "vitest";

import { judge } from "@/modules/learn/lib/judge";

describe("judge (numbers)", () => {
  const a = { type: "number", value: 100 } as const;
  it("uses a 2% relative tolerance by default, edges included", () => {
    expect(judge(a, "100")).toBe("correct");
    expect(judge(a, "102")).toBe("correct");
    expect(judge(a, "98")).toBe("correct");
    expect(judge(a, "102.1")).toBe("wrong");
    expect(judge(a, "97.9")).toBe("wrong");
  });
  it("honours tol and abs, whichever is looser", () => {
    const b = { type: "number", value: -0.2, tol: 0.02, abs: 0.005 } as const;
    expect(judge(b, "-0.2049")).toBe("correct"); // 2% of 0.2 is 0.004, abs 0.005 is the looser bound
    expect(judge(b, "-0.1951")).toBe("correct");
    expect(judge(b, "-0.2051")).toBe("wrong");
    const c = { type: "number", value: 6553600, tol: 0.001 } as const;
    expect(judge(c, "6,553,600")).toBe("correct");
    expect(judge(c, "6.5536m")).toBe("correct");
    expect(judge(c, "6.6m")).toBe("wrong");
  });
  it("judges a tiny answer by its own scale, not by a fixed absolute slack", () => {
    const a = { type: "number", value: 1.1529215e-22, tol: 0.043 } as const;
    expect(judge(a, "1.2e-22")).toBe("correct");
    expect(judge(a, "1.1e-22")).toBe("wrong");
    expect(judge(a, "5e-22")).toBe("wrong");
    expect(judge(a, "0")).toBe("wrong");
  });
  it("answers zero with an absolute slack only", () => {
    const z = { type: "number", value: 0, abs: 0.01 } as const;
    expect(judge(z, "0.01")).toBe("correct");
    expect(judge(z, "0.02")).toBe("wrong");
  });
  it("accepts nothing but the count when tol is 0 with a half-unit slack", () => {
    const n = { type: "number", value: 6553600, tol: 0, abs: 0.5 } as const;
    expect(judge(n, "6553600")).toBe("correct");
    expect(judge(n, "6,553,600")).toBe("correct");
    expect(judge(n, "6553599")).toBe("wrong");
    expect(judge(n, "6553601")).toBe("wrong");
  });
  it("asks for a dot when the decimal mark is a comma, without marking the answer wrong", () => {
    const b = { type: "number", value: 0.37754, tol: 0.005 } as const;
    expect(judge(b, "0,3775")).toBe("format");
    expect(judge(b, "0,378")).toBe("format");
    expect(judge(b, "0.378")).toBe("correct");
    expect(judge({ type: "number", value: 1500 }, "1,500")).toBe("correct");
  });
  it("calls unreadable input invalid, not wrong", () => {
    expect(judge(a, "about a hundred")).toBe("invalid");
    expect(judge(a, "")).toBe("invalid");
  });
});

describe("judge (text)", () => {
  const t = { type: "text", accept: ["softmax", "Soft Max"] } as const;
  it("ignores case and spacing", () => {
    expect(judge(t, "  SoftMax ")).toBe("correct");
    expect(judge(t, "soft   max")).toBe("correct");
    expect(judge(t, "sigmoid")).toBe("wrong");
    expect(judge(t, "   ")).toBe("invalid");
  });
});
