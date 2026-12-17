import { buildCompareCandidates, type CompareCandidate } from "@/lib/compare-candidates";
import { demoEngines } from "@/lib/demo/stores";
import type { ChatMetrics } from "@/modules/playground/types";

const OLLAMA_IN_MEMORY = "rantai-sealion-v3-ask:latest";

/** The demo's serving models: vLLM's base and adapters, plus the one Ollama model treated as in memory. */
export function demoCompareCandidates(): CompareCandidate[] {
  return buildCompareCandidates(demoEngines(), [OLLAMA_IN_MEMORY]);
}

/** Sample timing profiles (plausible, not claims about any machine). */
const PROFILES: Record<string, { ttftMs: number; tokS: number }> = {
  base: { ttftMs: 190, tokS: 41.8 },
  ask: { ttftMs: 220, tokS: 39.5 },
  learn: { ttftMs: 240, tokS: 38.9 },
  practice: { ttftMs: 235, tokS: 39.1 },
  [OLLAMA_IN_MEMORY]: { ttftMs: 410, tokS: 23.6 },
};
const FALLBACK_PROFILE = { ttftMs: 300, tokS: 30.0 };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function variant(index: number): string {
  if (index === 0) {
    return [
      "LoRA trains small adapter matrices next to the frozen base weights, so a fine-tune stays small and cheap.",
      "",
      "| Part | What happens |",
      "|------|--------------|",
      "| Base model | Stays frozen |",
      "| Adapter | Learns your data |",
      "| Serving | Loaded next to the base |",
    ].join("\n");
  }
  if (index === 1) {
    return [
      "To try it yourself:",
      "",
      "1. Prepare a dataset.",
      "2. Fine-tune with LoRA.",
      "3. Compare the result with the base model.",
      "",
      "```bash",
      "curl -s \"$LLMOPS_BASE_URL/v1/models\" -H \"Authorization: Bearer $LLMOPS_API_KEY\"",
      "```",
    ].join("\n");
  }
  return [
    "LoRA is a way to teach a model your own material without retraining all of it.",
    "",
    "The adapter is a small file that sits next to the base model, so you can keep several and switch between them.",
    "",
    "- Smaller than a full fine-tune",
    "- Quick to train and to swap",
    "- Checked against the base in Evaluate",
  ].join("\n");
}

/** A canned Markdown reply and sample metrics for one model, for the demo's Compare tab. */
export function demoCompareReply(
  model: string,
  prompt: string,
): { text: string; delayMs: number; metrics: ChatMetrics } {
  const profile = PROFILES[model] ?? FALLBACK_PROFILE;
  const keys = Object.keys(PROFILES);
  const idx = keys.indexOf(model);
  const quoted = prompt.slice(0, 120).replace(/\s+/g, " ").trim();
  const text = [
    `_Sample reply from \`${model || "demo"}\`, demo mode._`,
    ...(quoted ? ["", `> ${quoted}`] : []),
    "",
    variant(idx < 0 ? 2 : idx % 3),
  ].join("\n");

  const pieces = text.match(/\S+\s*/g)?.length ?? 0;
  const completionTokens = Math.max(1, Math.round(pieces * 1.3));
  const promptTokens = 24 + Math.ceil(prompt.length / 4);
  const genMs = Math.round((completionTokens / profile.tokS) * 1000);
  const metrics: ChatMetrics = {
    tokens: promptTokens + completionTokens,
    promptTokens,
    completionTokens,
    tokS: profile.tokS,
    ttftMs: profile.ttftMs,
    totalMs: profile.ttftMs + genMs,
    finishReason: "stop",
    sample: true,
  };
  const delayMs = clamp(Math.round(genMs / Math.max(1, pieces)), 8, 60);
  return { text, delayMs, metrics };
}
