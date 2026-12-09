"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fmtDate, fmtPct, type BenchRow } from "@/modules/serve/lib/edge-view";

type RunSummary = {
  id: string;
  model: string;
  engine?: string;
  status: string;
  createdAt: number;
  report?: { accuracy?: number; refusalAccuracy?: number };
};

type Kind = "classification" | "grounding";

const fieldCls = "h-8 w-full rounded-md border border-border bg-background px-2 text-[12px] text-ink outline-none focus:border-ring";

const scoreOf = (kind: Kind, r: RunSummary) => (kind === "classification" ? r.report?.accuracy : r.report?.refusalAccuracy);

type Props = { open: boolean; onOpenChange: (open: boolean) => void; row: BenchRow | null; onChanged: () => void };

/**
 * Link two eval runs that already exist (the CPU run on Peregrine and a reference run, same questions) to a
 * benchmark. Nothing is run here: evals are started on the Evaluate page.
 */
export function BenchAccuracyDialog({ open, onOpenChange, row, onChanged }: Props) {
  const [kind, setKind] = useState<Kind>("classification");
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [cpuRunId, setCpuRunId] = useState("");
  const [refRunId, setRefRunId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset while the list for the chosen kind loads
    setRuns(null);
    setCpuRunId("");
    setRefRunId("");
    fetch(kind === "classification" ? "/api/evals/classification" : "/api/evals/grounding", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { runs?: RunSummary[] } | null) => alive && setRuns((d?.runs ?? []).filter((r) => r.status === "done" && r.report)))
      .catch(() => alive && setRuns([]));
    return () => {
      alive = false;
    };
  }, [open, kind]);

  if (!row) return null;
  const metric = kind === "classification" ? "accuracy" : "refused correctly";
  const label = (r: RunSummary) => {
    const s = scoreOf(kind, r);
    return `${r.model} · ${r.engine ?? "ollama"} · ${s === undefined ? "—" : fmtPct(s)} ${metric} · ${fmtDate(r.createdAt)}`;
  };
  const cpuRuns = (runs ?? []).filter((r) => r.engine === "peregrine");
  const refRuns = (runs ?? []).filter((r) => r.id !== cpuRunId);

  async function call(method: "PUT" | "DELETE") {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/edge/benchmarks/${encodeURIComponent(row!.id)}/accuracy`, {
        method,
        headers: { "Content-Type": "application/json" },
        ...(method === "PUT" ? { body: JSON.stringify({ kind, cpuRunId, refRunId }) } : {}),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setError(data?.error ?? `Could not ${method === "PUT" ? "link" : "unlink"} the runs (${res.status})`);
        return;
      }
      onChanged();
      onOpenChange(false);
    } catch {
      setError("Network error.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Link accuracy to this benchmark</DialogTitle>
          <DialogDescription>
            Speed alone does not say whether a smaller model is good enough. Pick an eval run made with Peregrine and a reference run (for example on a GPU engine) on the same eval
            set, and the difference is shown next to the speed. Run the evals on the Evaluate page first.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-[12px]">
          <div>
            <label htmlFor="acc-kind" className="mb-1 block text-[11px] font-medium text-ink-soft">
              Eval type
            </label>
            <select id="acc-kind" value={kind} onChange={(e) => setKind(e.target.value as Kind)} className={fieldCls}>
              <option value="classification">Classification (accuracy)</option>
              <option value="grounding">Grounding (refused correctly)</option>
            </select>
          </div>
          {runs === null ? (
            <div className="flex items-center gap-2 text-ink-soft">
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
              Loading eval runs…
            </div>
          ) : cpuRuns.length === 0 ? (
            <p className="rounded-lg border border-border bg-surface-2/60 px-3 py-2 text-ink-soft">
              There is no finished {kind} run made with Peregrine yet. Run that eval on the Evaluate page with the Peregrine engine selected.
            </p>
          ) : (
            <>
              <div>
                <label htmlFor="acc-cpu" className="mb-1 block text-[11px] font-medium text-ink-soft">
                  CPU run (served by Peregrine)
                </label>
                <select id="acc-cpu" value={cpuRunId} onChange={(e) => setCpuRunId(e.target.value)} className={fieldCls}>
                  <option value="">Choose a run…</option>
                  {cpuRuns.map((r) => (
                    <option key={r.id} value={r.id}>
                      {label(r)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="acc-ref" className="mb-1 block text-[11px] font-medium text-ink-soft">
                  Reference run (same eval set, e.g. on a GPU)
                </label>
                <select id="acc-ref" value={refRunId} onChange={(e) => setRefRunId(e.target.value)} className={fieldCls}>
                  <option value="">Choose a run…</option>
                  {refRuns.map((r) => (
                    <option key={r.id} value={r.id}>
                      {label(r)}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}
          {error ? <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-destructive">{error}</div> : null}
        </div>
        <DialogFooter>
          {row.accuracy ? (
            <Button variant="outline" size="sm" disabled={saving} onClick={() => void call("DELETE")}>
              Remove link
            </Button>
          ) : null}
          <Button variant="outline" size="sm" disabled={saving} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button size="sm" disabled={saving || !cpuRunId || !refRunId} onClick={() => void call("PUT")}>
            {saving ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
            Link runs
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
