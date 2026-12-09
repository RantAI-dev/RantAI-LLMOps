"use client";

import { useState } from "react";
import { Loader2, MonitorSmartphone, Pencil, Plus, RefreshCw, Terminal, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { InfoTip } from "@/components/ui/tooltip";
import type { EdgeMachinePublic } from "@/lib/edge-machine-store";
import { cn } from "@/lib/utils";
import { EdgeInstallDialog } from "@/modules/serve/components/edge-install-dialog";
import { fmtAgo } from "@/modules/serve/lib/edge-view";

type Props = {
  machines: EdgeMachinePublic[];
  loading: boolean;
  error: string | null;
  probing: ReadonlySet<string>;
  peregrineImage: string | null;
  onProbe: (id: string) => void;
  onChanged: (probe?: boolean) => void;
};

const fieldCls = "h-8 w-full rounded-md border border-border bg-background px-2 text-[12px] text-ink outline-none focus:border-ring";

function statusOf(m: EdgeMachinePublic, probing: boolean): { label: string; cls: string } {
  if (!m.lastProbe) return { label: probing ? "Checking…" : "Unknown", cls: "bg-surface-2 text-ink-soft" };
  return m.lastProbe.ok ? { label: "Online", cls: "bg-success-soft text-success" } : { label: "Offline", cls: "bg-danger-soft text-danger" };
}

/** Add or edit a machine. The token is write-only: an existing one is never shown, only replaced or removed. */
function MachineDialog({ open, onOpenChange, machine, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; machine: EdgeMachinePublic | null; onSaved: () => void }) {
  const [name, setName] = useState(machine?.name ?? "");
  const [url, setUrl] = useState(machine?.url ?? "");
  const [notes, setNotes] = useState(machine?.notes ?? "");
  const [token, setToken] = useState("");
  const [clearToken, setClearToken] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    const body: Record<string, unknown> = { name, url, notes };
    if (token) body.token = token;
    else if (clearToken) body.token = null;
    try {
      const res = await fetch(machine ? `/api/edge/machines/${encodeURIComponent(machine.id)}` : "/api/edge/machines", {
        method: machine ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setError(data?.error ?? `Could not save the machine (${res.status})`);
        return;
      }
      onSaved();
      onOpenChange(false);
    } catch {
      setError("Network error while saving the machine.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{machine ? "Edit machine" : "Add a machine"}</DialogTitle>
          <DialogDescription>
            A machine that runs Peregrine somewhere else. LLMOps only asks it whether it is up and which model it serves; it does not control it.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-[12px]">
          <div>
            <label htmlFor="m-name" className="mb-1 block text-[11px] font-medium text-ink-soft">
              Name
            </label>
            <input id="m-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Raspberry Pi, lab" maxLength={80} className={fieldCls} />
          </div>
          <div>
            <label htmlFor="m-url" className="mb-1 block text-[11px] font-medium text-ink-soft">
              Address of Peregrine
            </label>
            <input id="m-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://192.168.1.20:8201" className={cn(fieldCls, "font-mono")} />
            <p className="mt-1 text-[11px] text-ink-faint">Another machine on your network. This server&apos;s own address and internal services are refused.</p>
          </div>
          <div>
            <label htmlFor="m-notes" className="mb-1 block text-[11px] font-medium text-ink-soft">
              Notes (optional)
            </label>
            <input id="m-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Where it is, who owns it" maxLength={500} className={fieldCls} />
          </div>
          <div>
            <label htmlFor="m-token" className="mb-1 block text-[11px] font-medium text-ink-soft">
              Access token (optional)
            </label>
            <input
              id="m-token"
              type="password"
              autoComplete="off"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={machine?.hasToken ? "A token is saved — type to replace it" : "Only if a reverse proxy in front asks for a Bearer token"}
              className={fieldCls}
            />
            <p className="mt-1 text-[11px] text-ink-faint">Kept on the server and sent only to this machine; it is never shown again.</p>
            {machine?.hasToken ? (
              <label className="mt-1 flex items-center gap-1.5 text-[11px] text-ink-soft">
                <input type="checkbox" checked={clearToken} onChange={(e) => setClearToken(e.target.checked)} />
                Remove the saved token
              </label>
            ) : null}
          </div>
          {error ? <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-destructive">{error}</div> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" disabled={saving} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button size="sm" disabled={saving || !name.trim() || !url.trim()} onClick={() => void save()}>
            {saving ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
            {machine ? "Save" : "Add machine"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Edge machines: where Peregrine runs outside this server, whether it is up, what it serves, and how to install a model there. */
export function EdgeMachinesSection({ machines, loading, error, probing, peregrineImage, onProbe, onChanged }: Props) {
  const [editing, setEditing] = useState<EdgeMachinePublic | "new" | null>(null);
  const [installFor, setInstallFor] = useState<EdgeMachinePublic | null>(null);
  const [removeFor, setRemoveFor] = useState<EdgeMachinePublic | null>(null);
  const [removing, setRemoving] = useState(false);

  async function remove() {
    if (!removeFor) return;
    setRemoving(true);
    try {
      await fetch(`/api/edge/machines/${encodeURIComponent(removeFor.id)}`, { method: "DELETE" });
      onChanged();
      setRemoveFor(null);
    } finally {
      setRemoving(false);
    }
  }

  return (
    <section aria-labelledby="edge-machines-title" className="space-y-3 rounded-xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <MonitorSmartphone className="size-4 text-primary" aria-hidden />
          <h2 id="edge-machines-title" className="text-sm font-semibold text-ink">
            Edge machines
          </h2>
          <InfoTip label="About edge machines">
            Machines that run Peregrine outside this server, such as a laptop or a small board. LLMOps checks whether each one answers and which model it serves, and prints the commands to put a model on it. Peregrine has no
            remote control, so installing is done on that machine.
          </InfoTip>
        </div>
        <Button size="sm" onClick={() => setEditing("new")}>
          <Plus className="size-3.5" aria-hidden />
          Add machine
        </Button>
      </div>

      {error ? <p className="text-[12px] text-destructive">{error}</p> : null}

      {loading ? (
        <p className="text-[12px] text-ink-soft">Loading machines…</p>
      ) : machines.length === 0 ? (
        <EmptyState
          icon={MonitorSmartphone}
          title="No machines yet"
          description="Add a machine that runs Peregrine to see whether it is up and which model it serves, and to get the install command for a model."
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {machines.map((m) => {
            const isProbing = probing.has(m.id);
            const st = statusOf(m, isProbing);
            return (
              <article key={m.id} aria-label={m.name} className="space-y-2 rounded-lg border border-border bg-background p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="truncate text-[13px] font-semibold text-ink">{m.name}</h3>
                    <p className="truncate font-mono text-[11px] text-ink-soft">{m.url}</p>
                  </div>
                  <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium", st.cls)}>
                    {isProbing ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}
                    {st.label}
                  </span>
                </div>
                {m.notes ? <p className="text-[12px] text-ink-soft">{m.notes}</p> : null}
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[12px]">
                  <dt className="text-ink-faint">Serving</dt>
                  <dd className="min-w-0 truncate font-mono text-ink">{m.lastProbe?.ok ? (m.lastProbe.models.length ? m.lastProbe.models.join(", ") : "no model reported") : "—"}</dd>
                  <dt className="text-ink-faint">Answer time</dt>
                  <dd className="tabular-nums text-ink">{m.lastProbe?.ok && m.lastProbe.latencyMs !== null ? `${m.lastProbe.latencyMs} ms` : "—"}</dd>
                  <dt className="text-ink-faint">Last seen</dt>
                  <dd className="text-ink">{fmtAgo(m.lastSeenAt)}</dd>
                </dl>
                {m.lastProbe && !m.lastProbe.ok && m.lastProbe.error ? <p className="rounded-md bg-danger-soft px-2 py-1 text-[11px] text-danger">{m.lastProbe.error}</p> : null}
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  <Button variant="outline" size="sm" disabled={isProbing} onClick={() => onProbe(m.id)}>
                    <RefreshCw className={cn("size-3.5", isProbing && "animate-spin")} aria-hidden />
                    Check now
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setInstallFor(m)}>
                    <Terminal className="size-3.5" aria-hidden />
                    Install command
                  </Button>
                  <Button variant="ghost" size="sm" aria-label={`Edit ${m.name}`} onClick={() => setEditing(m)}>
                    <Pencil className="size-3.5" aria-hidden />
                    Edit
                  </Button>
                  <Button variant="ghost" size="sm" aria-label={`Remove ${m.name}`} onClick={() => setRemoveFor(m)}>
                    <Trash2 className="size-3.5" aria-hidden />
                    Remove
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {editing !== null ? (
        <MachineDialog
          key={editing === "new" ? "new" : editing.id}
          open
          onOpenChange={(o) => !o && setEditing(null)}
          machine={editing === "new" ? null : editing}
          onSaved={() => onChanged(true)}
        />
      ) : null}

      {installFor ? <EdgeInstallDialog open onOpenChange={(o) => !o && setInstallFor(null)} machine={installFor} peregrineImage={peregrineImage} /> : null}

      <Dialog open={removeFor !== null} onOpenChange={(o) => !o && !removing && setRemoveFor(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Remove {removeFor?.name}?</DialogTitle>
            <DialogDescription>
              It is only taken off this list; nothing changes on the machine. Benchmarks measured on it stay in the history.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" disabled={removing} onClick={() => setRemoveFor(null)}>
              Cancel
            </Button>
            <Button variant="destructive" size="sm" disabled={removing} onClick={() => void remove()}>
              {removing ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
              Remove
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
