"use client";

import { ChatMarkdown } from "@/components/ui/chat-markdown";
import type { CompareCandidate } from "@/lib/compare-candidates";
import { compareMetrics, fmtCount, fmtMs, fmtTokS, type SlotRun, type SlotStatus } from "@/modules/playground/lib/compare";

const STATUS_LABEL: Record<SlotStatus, string> = {
  idle: "Ready",
  waiting: "Waiting",
  streaming: "Streaming",
  done: "Done",
  stopped: "Stopped",
  error: "Error",
};

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[11px] text-ink-faint">{label}</dt>
      <dd className="text-[13px] font-medium text-ink" title={value === "—" ? "Not measured for this reply" : undefined}>
        {value}
      </dd>
    </div>
  );
}

/** One model's reply and its four timings. A value that was not measured reads "—", never 0. */
export function CompareColumn({ candidate, run }: { candidate: CompareCandidate; run: SlotRun }) {
  const m = compareMetrics(run);
  return (
    <div
      data-testid="compare-column"
      data-status={run.status}
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-hairline bg-card p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 truncate text-sm font-semibold text-ink" title={candidate.label}>
          {candidate.label}
        </span>
        <span className="rounded bg-surface-2 px-1.5 text-[11px] text-ink-soft">{candidate.engineLabel}</span>
        <span className="ml-auto rounded-full bg-surface-3 px-2 text-[11px] text-ink-soft">{STATUS_LABEL[run.status]}</span>
        {m.sample ? <span className="rounded-full bg-primary-soft px-2 text-[11px] text-primary">Sample</span> : null}
      </div>

      <div className="min-h-32 max-h-[50vh] overflow-y-auto rounded-md bg-surface-2 p-3">
        {run.status === "error" ? (
          <div className="rounded-md border border-danger-border bg-danger-soft px-3 py-2 text-[13px] text-danger">
            {run.error}
          </div>
        ) : run.text ? (
          <ChatMarkdown source={run.text} />
        ) : run.status === "waiting" || run.status === "streaming" ? (
          <span className="text-sm text-ink-soft">…</span>
        ) : null}
      </div>

      {run.server?.finishReason === "length" ? (
        <p className="text-[12px] text-warning">Cut off at the output token limit.</p>
      ) : null}

      <dl className="grid grid-cols-2 gap-2 tabular-nums xl:grid-cols-4">
        <Stat label="First token" value={fmtMs(m.ttftMs)} />
        <Stat label="Total time" value={fmtMs(m.totalMs)} />
        <Stat label="Output tokens" value={fmtCount(m.outputTokens)} />
        <Stat label="Tokens/s" value={fmtTokS(m.tokS)} />
      </dl>
    </div>
  );
}
