"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { EdgeMachinePublic } from "@/lib/edge-machine-store";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  machines: EdgeMachinePublic[];
  onSaved: () => void;
};

const fieldCls = "h-8 w-full rounded-md border border-border bg-background px-2 text-[12px] text-ink outline-none focus:border-ring";

/** Keep the JSON `peregrine bench --json` printed on another machine (the Install command dialog shows the command). */
export function BenchPasteDialog({ open, onOpenChange, machines, onSaved }: Props) {
  const [json, setJson] = useState("");
  const [machineId, setMachineId] = useState("");
  const [label, setLabel] = useState("");
  const [file, setFile] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/edge/benchmarks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ json, machineId, ...(label.trim() ? { label: label.trim() } : {}), ...(file.trim() ? { file: file.trim() } : {}) }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setError(data?.error ?? `Could not save the result (${res.status})`);
        return;
      }
      setJson("");
      setLabel("");
      setFile("");
      onSaved();
      onOpenChange(false);
    } catch {
      setError("Network error while saving the result.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Paste a result from another machine</DialogTitle>
          <DialogDescription>
            Run <span className="font-mono">peregrine bench -m … --json</span> on that machine (the Install command window prints the exact line) and paste what it printed. Lines
            around the JSON are fine. Memory use is not part of that output, so it stays empty.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-[12px]">
          {machines.length === 0 ? (
            <p className="rounded-lg border border-border bg-surface-2/60 px-3 py-2 text-ink-soft">Add the machine under Edge machines first, then paste its result here.</p>
          ) : (
            <div>
              <label htmlFor="paste-machine" className="mb-1 block text-[11px] font-medium text-ink-soft">
                Measured on
              </label>
              <select id="paste-machine" value={machineId} onChange={(e) => setMachineId(e.target.value)} className={fieldCls}>
                <option value="">Choose a machine…</option>
                {machines.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label htmlFor="paste-json" className="mb-1 block text-[11px] font-medium text-ink-soft">
              Output of peregrine bench --json
            </label>
            <textarea
              id="paste-json"
              value={json}
              onChange={(e) => setJson(e.target.value)}
              rows={8}
              spellCheck={false}
              placeholder={'{\n  "prefill_tok_s": 812.4,\n  "decode_tok_s": 41.2,\n  …\n}'}
              className="w-full rounded-md border border-border bg-background p-2 font-mono text-[11px] text-ink outline-none focus:border-ring"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="paste-file" className="mb-1 block text-[11px] font-medium text-ink-soft" title="Only needed when the output does not name the model file">
                Model file (optional)
              </label>
              <input id="paste-file" value={file} onChange={(e) => setFile(e.target.value)} placeholder="qwen3-1.7b-Q4_K_M.gguf" className={fieldCls} />
            </div>
            <div>
              <label htmlFor="paste-label" className="mb-1 block text-[11px] font-medium text-ink-soft" title="Results with the same name are shown together">
                Model name (optional)
              </label>
              <input id="paste-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Qwen3 1.7B" className={fieldCls} />
            </div>
          </div>
          {error ? <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-destructive">{error}</div> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" disabled={saving} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button size="sm" disabled={saving || !json.trim() || !machineId} onClick={() => void save()}>
            {saving ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
            Save result
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
