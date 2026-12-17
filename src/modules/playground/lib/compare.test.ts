import { describe, expect, it } from "vitest";

import type { CompareCandidate } from "@/lib/compare-candidates";
import {
  buildCompareBody,
  compareMetrics,
  DEFAULT_SETTINGS,
  EMPTY_RUN,
  fmtCount,
  fmtMs,
  fmtTokS,
  type SlotRun,
} from "@/modules/playground/lib/compare";
import type { ChatMetrics } from "@/modules/playground/types";

const server = (over: Partial<ChatMetrics> = {}): ChatMetrics => ({
  tokens: 70,
  promptTokens: 28,
  completionTokens: 42,
  tokS: 38.44,
  ttftMs: 210.4,
  totalMs: 1300,
  finishReason: "stop",
  ...over,
});
const run = (over: Partial<SlotRun>): SlotRun => ({ ...EMPTY_RUN, ...over });
const NONE = { ttftMs: null, totalMs: null, outputTokens: null, tokS: null, sample: false };

describe("compareMetrics", () => {
  it("uses the server-measured numbers", () => {
    const m = compareMetrics(run({ status: "done", server: server() }));
    expect(m).toEqual({ ttftMs: 210, totalMs: 1300, outputTokens: 42, tokS: 38.4, sample: false });
  });

  it("turns server zeros into not measured", () => {
    const m = compareMetrics(run({ status: "done", server: server({ completionTokens: 0, tokS: 0, ttftMs: 0 }) }));
    expect(m).toMatchObject({ ttftMs: null, outputTokens: null, tokS: null, totalMs: 1300 });
  });

  it("falls back to browser timing for a finished reply without a frame", () => {
    const m = compareMetrics(run({ status: "done", startedAt: 100, firstTokenAt: 350, endedAt: 1600 }));
    expect(m).toEqual({ ttftMs: 250, totalMs: 1500, outputTokens: null, tokS: null, sample: false });
  });

  it("has no total for a stopped reply", () => {
    const m = compareMetrics(run({ status: "stopped", startedAt: 100, firstTokenAt: 350, endedAt: 900 }));
    expect(m).toEqual({ ...NONE, ttftMs: 250 });
  });

  it("shows nothing for an error", () => {
    expect(compareMetrics(run({ status: "error", server: server(), startedAt: 1, endedAt: 5 }))).toEqual(NONE);
  });

  it("passes the sample flag through", () => {
    expect(compareMetrics(run({ status: "done", server: server({ sample: true }) })).sample).toBe(true);
  });
});

describe("formatters", () => {
  it("never print 0 for an unknown value", () => {
    expect(fmtMs(null)).toBe("—");
    expect(fmtCount(null)).toBe("—");
    expect(fmtTokS(null)).toBe("—");
  });
  it("format known values", () => {
    expect(fmtMs(850)).toBe("850 ms");
    expect(fmtMs(1234)).toBe("1.2 s");
    expect(fmtCount(12345)).toBe("12,345");
    expect(fmtTokS(38.44)).toBe("38.4");
  });
});

describe("buildCompareBody", () => {
  const c: CompareCandidate = { key: "vllm::ask", engine: "vllm", engineLabel: "vLLM", model: "ask", label: "ask" };

  it("puts the system message first only when it is not blank", () => {
    expect(buildCompareBody(c, { ...DEFAULT_SETTINGS, system: "Be brief." }, "hi").messages).toEqual([
      { role: "system", content: "Be brief." },
      { role: "user", content: "hi" },
    ]);
    expect(buildCompareBody(c, { ...DEFAULT_SETTINGS, system: "   " }, "hi").messages).toEqual([{ role: "user", content: "hi" }]);
  });

  it("sets onlyLoaded and compare, and omits max_tokens when unset", () => {
    const b = buildCompareBody(c, DEFAULT_SETTINGS, "hi");
    expect(b).toMatchObject({ model: "ask", engine: "vllm", temperature: 0.7, onlyLoaded: true, compare: true });
    expect("max_tokens" in b).toBe(false);
    expect(buildCompareBody(c, { ...DEFAULT_SETTINGS, maxTokens: 256 }, "hi")).toMatchObject({ max_tokens: 256 });
  });
});
