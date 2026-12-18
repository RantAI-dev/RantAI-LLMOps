import { describe, expect, it } from "vitest";

import { parseNumber, usesDecimalComma } from "@/modules/learn/lib/parse-number";

describe("parseNumber", () => {
  it("reads plain decimals", () => {
    expect(parseNumber("0.25")).toBe(0.25);
    expect(parseNumber(".25")).toBe(0.25);
    expect(parseNumber("-0.2")).toBe(-0.2);
    expect(parseNumber("+3")).toBe(3);
    expect(parseNumber("  42  ")).toBe(42);
  });
  it("reads scientific notation, suffixes and thousands separators", () => {
    expect(parseNumber("1.5e9")).toBe(1.5e9);
    expect(parseNumber("1.5b")).toBe(1.5e9);
    expect(parseNumber("2k")).toBe(2000);
    expect(parseNumber("3M")).toBe(3e6);
    expect(parseNumber("6,553,600")).toBe(6553600);
    expect(parseNumber("6 553 600")).toBe(6553600);
  });
  it("reads a percent sign as the number itself, and a typographic minus", () => {
    expect(parseNumber("12%")).toBe(12);
    expect(parseNumber("−0.5")).toBe(-0.5);
  });
  it("treats a single comma as a decimal mark only when it is not a thousands separator", () => {
    expect(usesDecimalComma("0,3775")).toBe(true);
    expect(usesDecimalComma("1,5")).toBe(true);
    expect(usesDecimalComma("0,375")).toBe(true);
    expect(usesDecimalComma("-0,25")).toBe(true);
    expect(usesDecimalComma("1,500")).toBe(false);
    expect(usesDecimalComma("6,553,600")).toBe(false);
    expect(usesDecimalComma("0.25")).toBe(false);
    expect(parseNumber("0,3775")).toBeNull();
    expect(parseNumber("1,500")).toBe(1500);
  });
  it("rejects anything else", () => {
    for (const bad of ["", " ", "abc", "1.2.3", "e5", "--1", "1e", "0x10", "1 2 x", "NaN", "Infinity", "1e999"]) {
      expect(parseNumber(bad), bad).toBeNull();
    }
  });
});
