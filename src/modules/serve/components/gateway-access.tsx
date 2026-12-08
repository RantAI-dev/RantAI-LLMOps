"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy, KeyRound, Loader2, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/tooltip";
import { copyText } from "@/lib/copy-text";
import { cn } from "@/lib/utils";

type PublicKey = { id: string; name: string; keyMasked: string; createdAt: number };
type ServeModel = { id: string; name: string };

const JSON_HEADERS = { "Content-Type": "application/json" };

function Copyable({ value, className }: { value: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        if (await copyText(value)) {
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        } else {
          toast.error("Couldn't copy — select the text manually and press Ctrl+C");
        }
      }}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[12px] text-ink hover:bg-surface-soft",
        className
      )}
      title="Copy"
    >
      <span className="truncate">{value}</span>
      {copied ? <Check className="size-3.5 shrink-0 text-primary" /> : <Copy className="size-3.5 shrink-0 opacity-60" />}
    </button>
  );
}

/**
 * Tier-2 gateway control on the Deployments page: choose which downloaded models
 * are exposed to external clients (RantAI Agents etc.) through the API-key gateway,
 * and create/revoke those keys. Backed by /api/serve/gateway; the gateway enforces
 * it live (no restart).
 */
export function GatewayAccess() {
  const [models, setModels] = useState<ServeModel[]>([]);
  const [deployed, setDeployed] = useState<string[]>([]);
  const [keys, setKeys] = useState<PublicKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [newKeyName, setNewKeyName] = useState("");
  const [justCreated, setJustCreated] = useState<{ name: string; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [baseUrl, setBaseUrl] = useState("http://<host>:11435/v1");

  const load = useCallback(async () => {
    try {
      // The gateway config (exposed models + keys) and the list of pulled models
      // (to offer as expose toggles) come from two endpoints — fetch in parallel.
      const [d, info] = await Promise.all([
        fetch("/api/serve/gateway", { cache: "no-store" }).then((r) => r.json()),
        fetch("/api/serve/info", { cache: "no-store" }).then((r) => r.json()),
      ]);
      setDeployed(Array.isArray(d.deployedModels) ? d.deployedModels : []);
      setKeys(Array.isArray(d.apiKeys) ? d.apiKeys : []);
      setBaseUrl(
        d.baseUrl ||
          (typeof window !== "undefined" ? `http://${window.location.hostname}:11435/v1` : "http://<host>:11435/v1")
      );
      setModels(Array.isArray(info.models) ? info.models : []);
    } catch {
      /* leave as-is */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot fetch on mount; load() only sets state once the requests resolve
    load();
  }, [load]);

  const toggleModel = async (id: string) => {
    // Compute from the freshest state (functional updater) so rapid toggles
    // don't each POST a stale snapshot (last-write-wins dropping a change).
    let next: string[] = [];
    setDeployed((cur) => {
      next = cur.includes(id) ? cur.filter((m) => m !== id) : [...cur, id];
      return next; // optimistic
    });
    try {
      const res = await fetch("/api/serve/gateway", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ action: "setModels", models: next }),
      });
      // A rejected write (4xx/5xx) resolves normally — check res.ok, otherwise
      // the UI would show a model as un-exposed while the gateway still serves it.
      if (!res.ok) throw new Error(`setModels failed (${res.status})`);
    } catch {
      toast.error("Failed to save model selection");
      load(); // re-sync from the server so the UI matches the real gateway state
    }
  };

  const createKey = async () => {
    setBusy(true);
    try {
      const r = await fetch("/api/serve/gateway", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ action: "createKey", name: newKeyName }),
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok && d?.created?.key) {
        setJustCreated({ name: d.created.name, key: d.created.key });
        setNewKeyName("");
        await load();
      } else {
        toast.error("Failed to create key");
      }
    } catch {
      toast.error("Failed to create key");
    } finally {
      setBusy(false);
    }
  };

  const revokeKey = async (id: string) => {
    try {
      const res = await fetch("/api/serve/gateway", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ action: "revokeKey", id }),
      });
      if (!res.ok) throw new Error(`revokeKey failed (${res.status})`);
      await load();
    } catch {
      toast.error("Failed to delete key");
      load();
    }
  };

  return (
    <section className="rounded-xl border bg-surface p-5">
      <div className="mb-4 flex items-center gap-1.5">
        <ShieldCheck className="size-4 text-primary" />
        <h2 className="text-sm font-semibold text-ink">Gateway access (external clients)</h2>
        <InfoTip label="About gateway access">
          An API-key gateway in front of Ollama. Only the models you expose and holders of a valid key can
          access it. Clients (e.g. RantAI Agents) use the base URL{" "}
          <span className="font-mono">{baseUrl}</span>.
        </InfoTip>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-[13px] text-ink-soft">
          <Loader2 className="size-4 animate-spin" /> Loading…
        </div>
      ) : (
        <div className="space-y-6">
          {/* Base URL */}
          <div>
            <div className="mb-1.5 text-[12px] font-medium text-ink-soft">Base URL for clients</div>
            <Copyable value={baseUrl} className="max-w-full" />
          </div>

          {/* Exposed models */}
          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-[12px] font-medium text-ink-soft">
              Exposed models {deployed.length > 0 ? `(${deployed.length})` : "(none yet)"}
              <InfoTip label="About exposed models">
                Clear all to turn off gateway access — no model will be reachable through the gateway.
              </InfoTip>
            </div>
            {models.length === 0 ? (
              <p className="text-[13px] text-ink-soft">No models downloaded yet. Get one in Models → Get from Hugging Face first.</p>
            ) : (
              <div className="space-y-1.5">
                {models.map((m) => {
                  const on = deployed.includes(m.id);
                  return (
                    <label
                      key={m.id}
                      className={cn(
                        "flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-[13px]",
                        on ? "border-primary/40 bg-primary-soft" : "hover:bg-surface-soft"
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => toggleModel(m.id)}
                        className="size-4 accent-primary"
                      />
                      <span className="truncate font-mono text-ink">{m.id}</span>
                      {on && <span className="ml-auto shrink-0 text-[11px] font-medium text-primary">exposed</span>}
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {/* API keys */}
          <div>
            <div className="mb-1.5 text-[12px] font-medium text-ink-soft">API Keys ({keys.length})</div>

            {justCreated && (
              <div className="mb-3 rounded-lg border border-primary/40 bg-primary-soft p-3">
                <div className="mb-1 flex items-center gap-1.5 text-[12px] font-medium text-primary">
                  <KeyRound className="size-3.5" /> New key “{justCreated.name}” — COPY NOW (shown only once)
                </div>
                <Copyable value={justCreated.key} className="w-full" />
                <button
                  type="button"
                  onClick={() => setJustCreated(null)}
                  className="mt-2 text-[11px] text-ink-soft underline"
                >
                  I’ve copied it, close
                </button>
              </div>
            )}

            <div className="space-y-1.5">
              {keys.map((k) => (
                <div key={k.id} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-[13px]">
                  <KeyRound className="size-3.5 shrink-0 text-ink-soft" />
                  <span className="truncate text-ink">{k.name}</span>
                  <span className="ml-2 truncate font-mono text-[12px] text-ink-soft">{k.keyMasked}</span>
                  <button
                    type="button"
                    onClick={() => revokeKey(k.id)}
                    className="ml-auto shrink-0 rounded p-1 text-ink-soft hover:bg-danger-soft hover:text-danger"
                    title="Delete key"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              ))}
              {keys.length === 0 && <p className="text-[13px] text-ink-soft">No keys yet. Create one below.</p>}
            </div>

            <div className="mt-3 flex items-center gap-2">
              <input
                value={newKeyName}
                onChange={(e) => setNewKeyName(e.target.value)}
                placeholder="Key name (e.g. Production agents)"
                className="min-w-0 flex-1 rounded-lg border px-3 py-2 text-[13px] outline-none focus:border-primary"
                onKeyDown={(e) => e.key === "Enter" && !busy && createKey()}
              />
              <Button onClick={createKey} disabled={busy} size="sm">
                {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
                Create key
              </Button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
