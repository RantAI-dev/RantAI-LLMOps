"use client";

import { Download, FileJson, FileText, X } from "lucide-react";
import { useEffect } from "react";

import { Button } from "@/components/ui/button";
import { textOf } from "@/lib/chat-content";
import { downloadBlob, slug, stamp } from "@/lib/download-blob";
import {
  sessionToJson,
  sessionToMarkdown,
  summarizeSession,
} from "@/modules/playground/lib/session-inspector";
import type { ChatSession } from "@/modules/playground/types";

const fmtMs = (ms: number | null): string =>
  ms === null || ms <= 0 ? "—" : ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms} ms`;

export function SessionInspectorDrawer({
  session,
  onClose,
}: {
  session: ChatSession | null;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!session) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [session, onClose]);

  if (!session) return null;
  const summary = summarizeSession(session);
  const fileBase = `session-${slug(session.title || "chat")}-${stamp(new Date())}`;

  const exportJson = () => {
    downloadBlob(new Blob([sessionToJson(session)], { type: "application/json" }), `${fileBase}.json`);
  };
  const exportMarkdown = () => {
    downloadBlob(new Blob([sessionToMarkdown(session)], { type: "text/markdown;charset=utf-8" }), `${fileBase}.md`);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/40"
      role="dialog"
      aria-modal="true"
      aria-label="Session inspector"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-border bg-background shadow-xl">
        <header className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-primary">
              Session Inspector · {session.title || "New chat"}
            </h2>
            <p className="mt-0.5 break-all font-mono text-[11px] text-ink-soft">
              ID: {session.id} · Updated {new Date(session.updatedAt).toLocaleString("id-ID")}
            </p>
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={onClose} aria-label="Close session inspector">
            <X className="size-4" />
          </Button>
        </header>

        <div className="flex flex-wrap items-center gap-2 border-b border-hairline bg-surface px-5 py-2.5">
          <Button type="button" variant="outline" size="sm" onClick={exportJson}>
            <FileJson className="size-3.5" aria-hidden />
            Export JSON
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={exportMarkdown}>
            <FileText className="size-3.5" aria-hidden />
            Export Markdown
          </Button>
          <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-ink-soft">
            <Download className="size-3" aria-hidden />
            Client-side export · read-only
          </span>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {[
              ["Turns", `${summary.turnCount} (${summary.userTurns}u / ${summary.assistantTurns}a)`],
              ["Total tokens", summary.totalTokens !== null ? summary.totalTokens.toLocaleString("id-ID") : "—"],
              ["Avg speed", summary.avgTokS !== null ? `${summary.avgTokS} tok/s` : "—"],
              ["p95 TTFT", fmtMs(summary.p95TtftMs)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg border border-border bg-surface p-2.5">
                <div className="text-[10px] uppercase tracking-wide text-ink-faint">{k}</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-ink">{v}</div>
              </div>
            ))}
          </section>

          <section className="rounded-lg border border-border bg-surface p-3 text-xs">
            <dl className="grid gap-2 sm:grid-cols-2">
              <div>
                <dt className="text-ink-soft">Models observed</dt>
                <dd className="mt-0.5 break-all font-mono text-ink">
                  {summary.models.length ? summary.models.join(", ") : "—"}
                </dd>
              </div>
              <div>
                <dt className="text-ink-soft">Engines observed</dt>
                <dd className="mt-0.5 font-mono text-ink">
                  {summary.engines.length ? summary.engines.join(", ") : "—"}
                </dd>
              </div>
              <div>
                <dt className="text-ink-soft">Prompt / completion tokens</dt>
                <dd className="mt-0.5 font-mono text-ink">
                  {summary.promptTokens ?? "—"} / {summary.completionTokens ?? "—"}
                </dd>
              </div>
              <div>
                <dt className="text-ink-soft">Avg total duration</dt>
                <dd className="mt-0.5 font-mono text-ink">{fmtMs(summary.avgTotalMs)}</dd>
              </div>
            </dl>
          </section>

          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-soft">
              Transcript &amp; per-turn telemetry ({session.messages.length})
            </h3>
            {session.messages.length === 0 ? (
              <p className="text-xs text-ink-soft">This session has no turns yet.</p>
            ) : (
              session.messages.map((m, i) => (
                <article key={i} className="rounded-lg border border-border bg-surface p-3 text-xs">
                  <div className="mb-1.5 flex flex-wrap items-center gap-2">
                    <span className="rounded bg-primary-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-primary">
                      #{i + 1} {m.role}
                    </span>
                    {m.metrics?.engine && (
                      <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-ink-soft">
                        {m.metrics.engine}
                      </span>
                    )}
                    {m.metrics?.model && (
                      <span className="max-w-60 truncate font-mono text-[10px] text-ink-soft" title={m.metrics.model}>
                        {m.metrics.model}
                      </span>
                    )}
                    {m.metrics?.finishReason && (
                      <span className="ml-auto font-mono text-[10px] text-ink-soft">
                        finish: {m.metrics.finishReason}
                      </span>
                    )}
                  </div>
                  <p className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words font-sans text-xs leading-5 text-ink">
                    {textOf(m.content) || "(empty)"}
                  </p>
                  {m.metrics && (
                    <div className="mt-2 flex flex-wrap gap-3 border-t border-hairline pt-1.5 font-mono text-[11px] text-ink-soft">
                      <span>tokens: {m.metrics.tokens > 0 ? m.metrics.tokens : "—"}</span>
                      <span>tok/s: {m.metrics.tokS > 0 ? m.metrics.tokS : "—"}</span>
                      <span>TTFT: {fmtMs(m.metrics.ttftMs > 0 ? m.metrics.ttftMs : null)}</span>
                      <span>total: {fmtMs(m.metrics.totalMs > 0 ? m.metrics.totalMs : null)}</span>
                    </div>
                  )}
                </article>
              ))
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
