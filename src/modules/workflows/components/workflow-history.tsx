"use client";

import Link from "next/link";
import { CheckCircle2, CircleAlert, CircleDashed, MessageSquareMore, RotateCcw, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { RunOverall, WorkflowRun } from "@/modules/workflows/lib/history";

const OVERALL: Record<RunOverall, { label: string; cls: string }> = {
  success: { label: "Success", cls: "bg-success-soft text-success" },
  partial: { label: "Partial", cls: "bg-warning-soft text-warning-strong" },
  failed: { label: "Failed", cls: "bg-danger-soft text-danger" },
};

function shortId(id: string): string {
  return id.includes("/") ? id.split("/").pop()! : id;
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function StageDot({ status, label }: { status: string; label: string }) {
  const icon =
    status === "done" ? (
      <CheckCircle2 className="size-3.5 text-success" />
    ) : status === "failed" ? (
      <CircleAlert className="size-3.5 text-danger" />
    ) : (
      <CircleDashed className="size-3.5 text-ink-faint" />
    );
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-[11px]",
        status === "skipped" ? "text-ink-faint line-through" : "text-ink-soft"
      )}
    >
      {icon}
      {label}
    </span>
  );
}

export function WorkflowHistory({
  runs,
  onClear,
  onResume,
  resumeDisabled,
}: {
  runs: WorkflowRun[];
  onClear: () => void;
  onResume?: (run: WorkflowRun) => void;
  resumeDisabled?: boolean;
}) {
  if (runs.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border bg-surface p-4">
        <h2 className="text-sm font-semibold text-primary">History</h2>
        <p className="mt-1 text-[12px] text-ink-soft">
          No runs recorded yet. Every pipeline you run from now on will appear here (stored on the
          server, shared across the team).
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-primary">History</h2>
          <p className="text-[11px] text-ink-soft">
            Stored on the server ({runs.length}).
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            if (window.confirm("Delete all workflow history?")) onClear();
          }}
        >
          <Trash2 className="size-3.5" /> Delete
        </Button>
      </div>

      <ul className="divide-y divide-hairline">
        {runs.map((r) => {
          const badge = OVERALL[r.overall];
          return (
            <li key={r.id} className="flex flex-col gap-1.5 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium",
                      badge.cls
                    )}
                  >
                    {badge.label}
                  </span>
                  <span className="truncate text-sm font-medium text-ink">{r.adaptorName}</span>
                  {r.cached ? (
                    <span
                      className="shrink-0 rounded-full bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-ink-soft"
                      title="Reused a cached adapter (training skipped)"
                    >
                      ♻️ cache
                    </span>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-2 text-[11px] text-ink-soft">
                  {r.score != null ? (
                    <span className="tabular-nums text-primary">{(r.score * 100).toFixed(1)}%</span>
                  ) : null}
                  <span className="tabular-nums">{fmtTime(r.finishedAt)}</span>
                </div>
              </div>

              <p className="truncate text-[12px] text-ink-soft">
                {shortId(r.baseModel)} · {shortId(r.dataset)}
              </p>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {r.stages.map((s) => (
                  <StageDot key={s.key} status={s.status} label={s.label} />
                ))}
                {onResume && r.overall === "partial" && r.trainJobId ? (
                  <button
                    type="button"
                    disabled={resumeDisabled}
                    onClick={() => onResume(r)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline disabled:cursor-not-allowed disabled:opacity-50"
                    title="Re-run the failed stage(s), reusing the trained adapter"
                  >
                    <RotateCcw className="size-3.5" /> Resume
                  </button>
                ) : null}
                {r.ggufReady && r.loadModelId ? (
                  <Link
                    href={`/playground?model=${encodeURIComponent(r.loadModelId)}`}
                    className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                    title={`Chat: ${r.loadModelId}`}
                  >
                    <MessageSquareMore className="size-3.5" /> Chat in Playground
                  </Link>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
