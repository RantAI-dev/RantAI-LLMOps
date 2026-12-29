import { textOf } from "@/lib/chat-content";
import type { ChatSession } from "@/modules/playground/types";

export type SessionSummary = {
  turnCount: number;
  userTurns: number;
  assistantTurns: number;
  totalTokens: number | null;
  promptTokens: number | null;
  completionTokens: number | null;
  avgTokS: number | null;
  p95TtftMs: number | null;
  avgTotalMs: number | null;
  models: string[];
  engines: string[];
};

function p95(nums: number[]): number | null {
  if (!nums.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)];
}

export function summarizeSession(session: ChatSession): SessionSummary {
  const userTurns = session.messages.filter((m) => m.role === "user").length;
  const assistant = session.messages.filter((m) => m.role === "assistant");
  const withMetrics = assistant.filter((m) => m.metrics);

  const tokenVals = withMetrics.map((m) => m.metrics!.tokens).filter((n) => n > 0);
  const promptVals = withMetrics.map((m) => m.metrics!.promptTokens).filter((n) => n > 0);
  const compVals = withMetrics.map((m) => m.metrics!.completionTokens).filter((n) => n > 0);
  const tokSVals = withMetrics.map((m) => m.metrics!.tokS).filter((n) => n > 0);
  const ttftVals = withMetrics.map((m) => m.metrics!.ttftMs).filter((n) => n > 0);
  const totalVals = withMetrics.map((m) => m.metrics!.totalMs).filter((n) => n > 0);

  const models = [
    ...new Set([
      ...(session.model ? [session.model] : []),
      ...withMetrics.map((m) => m.metrics?.model).filter((v): v is string => Boolean(v)),
    ]),
  ];
  const engines = [
    ...new Set(withMetrics.map((m) => m.metrics?.engine).filter((v): v is string => Boolean(v))),
  ];

  return {
    turnCount: session.messages.length,
    userTurns,
    assistantTurns: assistant.length,
    totalTokens: tokenVals.length ? tokenVals.reduce((a, b) => a + b, 0) : null,
    promptTokens: promptVals.length ? promptVals.reduce((a, b) => a + b, 0) : null,
    completionTokens: compVals.length ? compVals.reduce((a, b) => a + b, 0) : null,
    avgTokS: tokSVals.length ? Math.round((tokSVals.reduce((a, b) => a + b, 0) / tokSVals.length) * 10) / 10 : null,
    p95TtftMs: p95(ttftVals),
    avgTotalMs: totalVals.length ? Math.round(totalVals.reduce((a, b) => a + b, 0) / totalVals.length) : null,
    models,
    engines,
  };
}

export function filterSessions(sessions: ChatSession[], query: string): ChatSession[] {
  const q = query.trim().toLowerCase();
  if (!q) return sessions;
  return sessions.filter((s) => {
    if ((s.title || "").toLowerCase().includes(q)) return true;
    if ((s.model || "").toLowerCase().includes(q)) return true;
    return s.messages.some(
      (m) =>
        textOf(m.content).toLowerCase().includes(q) ||
        (m.metrics?.model || "").toLowerCase().includes(q) ||
        (m.metrics?.engine || "").toLowerCase().includes(q)
    );
  });
}

export function sessionToMarkdown(session: ChatSession): string {
  const sum = summarizeSession(session);
  const lines = [
    `# ${session.title || "Chat session"}`,
    "",
    `- Session ID: \`${session.id}\``,
    `- Updated: ${session.updatedAt}`,
    `- Turns: ${sum.turnCount} (${sum.userTurns} user / ${sum.assistantTurns} assistant)`,
    `- Models: ${sum.models.length ? sum.models.join(", ") : "—"}`,
    `- Engines: ${sum.engines.length ? sum.engines.join(", ") : "—"}`,
    `- Total tokens: ${sum.totalTokens ?? "—"} · Avg tok/s: ${sum.avgTokS ?? "—"} · p95 TTFT: ${sum.p95TtftMs !== null ? `${sum.p95TtftMs} ms` : "—"}`,
    "",
    "---",
    "",
  ];
  session.messages.forEach((m, idx) => {
    lines.push(`## Turn ${idx + 1} — ${m.role.toUpperCase()}`);
    if (m.metrics) {
      const parts = [
        m.metrics.engine ? `engine=${m.metrics.engine}` : null,
        m.metrics.model ? `model=${m.metrics.model}` : null,
        `tokens=${m.metrics.tokens > 0 ? m.metrics.tokens : "—"}`,
        `tok/s=${m.metrics.tokS > 0 ? m.metrics.tokS : "—"}`,
        `ttft=${m.metrics.ttftMs > 0 ? `${m.metrics.ttftMs}ms` : "—"}`,
        `total=${m.metrics.totalMs > 0 ? `${m.metrics.totalMs}ms` : "—"}`,
        m.metrics.finishReason ? `finish=${m.metrics.finishReason}` : null,
      ].filter(Boolean);
      lines.push(`_${parts.join(" · ")}_`, "");
    }
    lines.push(textOf(m.content) || "(empty)", "");
  });
  return lines.join("\n");
}

export function sessionToJson(session: ChatSession): string {
  return JSON.stringify(
    {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      summary: summarizeSession(session),
      session,
    },
    null,
    2
  );
}
